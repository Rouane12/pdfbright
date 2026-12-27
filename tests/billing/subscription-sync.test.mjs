import assert from "node:assert/strict";
import test from "node:test";
import { syncSubscriptionWithClient } from "../../src/lib/billing/subscription-sync-core.ts";

function createDatabaseHarness() {
  const subscriptions = new Map();
  const profiles = new Map();
  let failProfileUpdate = false;
  let replaceBeforeNextUpdate = false;

  const client = {
    from(table) {
      if (table === "subscriptions") {
        return {
          select() {
            let userId;
            return {
              eq(column, value) {
                assert.equal(column, "user_id");
                userId = value;
                return this;
              },
              async maybeSingle() {
                const row = subscriptions.get(userId);
                return {
                  data: row ? {
                    provider: row.provider,
                    provider_subscription_id: row.provider_subscription_id ?? null,
                    current_period_end: row.current_period_end ?? null,
                    scheduled_change_action: row.scheduled_change_action ?? null,
                    scheduled_change_at: row.scheduled_change_at ?? null,
                  } : null,
                  error: null,
                };
              },
            };
          },
          update(values) {
            let userId;
            const filters = {};
            return {
              eq(column, value) {
                if (column === "user_id") userId = value;
                else filters[column] = value;
                return this;
              },
              select() {
                return {
                  async maybeSingle() {
                    const row = subscriptions.get(userId);
                    if (!row) return { data: null, error: null };
                    if (replaceBeforeNextUpdate) {
                      replaceBeforeNextUpdate = false;
                      row.provider = "creem";
                      row.provider_subscription_id = "sub_concurrent_new";
                      row.status = "active";
                    }
                    if (Object.entries(filters).some(([key, value]) => row[key] !== value)) {
                      return { data: null, error: null };
                    }
                    Object.assign(row, values);
                    return { data: { user_id: userId }, error: null };
                  },
                };
              },
            };
          },
          async insert(values) {
            if (subscriptions.has(values.user_id)) {
              return { error: new Error("duplicate user subscription") };
            }
            subscriptions.set(values.user_id, { ...values });
            return { error: null };
          },
        };
      }

      assert.equal(table, "profiles");
      return {
        update(values) {
          let userId;
          return {
            async then(resolve) {
              if (failProfileUpdate) {
                failProfileUpdate = false;
                return resolve({ error: new Error("profile write unavailable") });
              }
              profiles.set(userId, { ...(profiles.get(userId) ?? {}), ...values });
              return resolve({ error: null });
            },
            eq(column, value) {
              assert.equal(column, "user_id");
              userId = value;
              return this;
            },
          };
        },
      };
    },
  };

  return {
    client,
    subscriptions,
    profiles,
    failNextProfileUpdate() { failProfileUpdate = true; },
    replaceBeforeNextUpdate() { replaceBeforeNextUpdate = true; },
  };
}

const activeInput = {
  userId: "user_test_001",
  provider: "creem",
  customerId: "cus_test_001",
  subscriptionId: "sub_test_001",
  status: "active",
  currentPeriodEnd: "2027-01-22T00:00:00.000Z",
  scheduledChangeAction: null,
  scheduledChangeAt: null,
};

test("repeated synchronization is idempotent and keeps subscription and profile state aligned", async () => {
  const db = createDatabaseHarness();

  assert.deepEqual(await syncSubscriptionWithClient(db.client, activeInput), {
    status: "active",
    plan: "pro",
  });
  assert.deepEqual(await syncSubscriptionWithClient(db.client, activeInput), {
    status: "active",
    plan: "pro",
  });

  assert.equal(db.subscriptions.size, 1);
  assert.equal(db.subscriptions.get(activeInput.userId).provider_subscription_id, "sub_test_001");
  assert.equal(db.subscriptions.get(activeInput.userId).status, "active");
  assert.equal(db.profiles.get(activeInput.userId).plan, "pro");
});

test("a failed profile write is surfaced and a webhook retry repairs the partial sync", async () => {
  const db = createDatabaseHarness();
  db.failNextProfileUpdate();

  await assert.rejects(
    syncSubscriptionWithClient(db.client, activeInput),
    /profile write unavailable/,
  );
  assert.equal(db.subscriptions.get(activeInput.userId).status, "active");
  assert.equal(db.profiles.has(activeInput.userId), false);

  await syncSubscriptionWithClient(db.client, activeInput);
  assert.equal(db.subscriptions.size, 1);
  assert.equal(db.profiles.get(activeInput.userId).plan, "pro");
});

test("reclaiming a legacy provider row clears its period and scheduled-change metadata", async () => {
  const db = createDatabaseHarness();
  db.subscriptions.set(activeInput.userId, {
    user_id: activeInput.userId,
    provider: "legacy_provider",
    current_period_end: "2028-01-01T00:00:00.000Z",
    scheduled_change_action: "cancel",
    scheduled_change_at: "2028-01-01T00:00:00.000Z",
  });

  await syncSubscriptionWithClient(db.client, {
    ...activeInput,
    currentPeriodEnd: undefined,
    scheduledChangeAction: undefined,
    scheduledChangeAt: undefined,
  });

  const row = db.subscriptions.get(activeInput.userId);
  assert.equal(row.provider, "creem");
  assert.equal(row.current_period_end, null);
  assert.equal(row.scheduled_change_action, null);
  assert.equal(row.scheduled_change_at, null);
});

test("canceled subscriptions retain Pro only until their canonical paid-through date", async () => {
  const db = createDatabaseHarness();

  await syncSubscriptionWithClient(db.client, {
    ...activeInput,
    status: "canceled",
    currentPeriodEnd: "2099-01-01T00:00:00.000Z",
  });
  assert.equal(db.profiles.get(activeInput.userId).plan, "pro");

  await syncSubscriptionWithClient(db.client, {
    ...activeInput,
    status: "canceled",
    currentPeriodEnd: "2000-01-01T00:00:00.000Z",
  });
  assert.equal(db.profiles.get(activeInput.userId).plan, "free");
});


test("a delayed event from a replaced Creem subscription cannot overwrite the current subscription or profile", async () => {
  const db = createDatabaseHarness();
  db.subscriptions.set(activeInput.userId, {
    user_id: activeInput.userId,
    provider: "creem",
    provider_customer_id: "cus_new",
    provider_subscription_id: "sub_new",
    status: "active",
    current_period_end: "2027-05-01T00:00:00.000Z",
  });
  db.profiles.set(activeInput.userId, { plan: "pro" });

  const result = await syncSubscriptionWithClient(db.client, {
    ...activeInput,
    subscriptionId: "sub_old",
    customerId: "cus_old",
    status: "canceled",
    currentPeriodEnd: "2026-01-01T00:00:00.000Z",
  });

  assert.deepEqual(result, { ignored: true, reason: "stale_subscription" });
  assert.equal(db.subscriptions.get(activeInput.userId).provider_subscription_id, "sub_new");
  assert.equal(db.subscriptions.get(activeInput.userId).status, "active");
  assert.equal(db.profiles.get(activeInput.userId).plan, "pro");
});

test("a completed checkout may intentionally replace the user's existing Creem subscription", async () => {
  const db = createDatabaseHarness();
  db.subscriptions.set(activeInput.userId, {
    user_id: activeInput.userId,
    provider: "creem",
    provider_subscription_id: "sub_old",
    status: "canceled",
    current_period_end: null,
  });

  const result = await syncSubscriptionWithClient(db.client, {
    ...activeInput,
    subscriptionId: "sub_new",
    allowReplacement: true,
  });

  assert.deepEqual(result, { status: "active", plan: "pro" });
  assert.equal(db.subscriptions.get(activeInput.userId).provider_subscription_id, "sub_new");
  assert.equal(db.profiles.get(activeInput.userId).plan, "pro");
});


test("compare-and-swap prevents an in-flight old webhook from overwriting a concurrent replacement", async () => {
  const db = createDatabaseHarness();
  db.subscriptions.set(activeInput.userId, {
    user_id: activeInput.userId,
    provider: "creem",
    provider_subscription_id: "sub_old",
    status: "active",
    current_period_end: null,
  });
  db.profiles.set(activeInput.userId, { plan: "pro" });
  db.replaceBeforeNextUpdate();

  await assert.rejects(
    syncSubscriptionWithClient(db.client, {
      ...activeInput,
      subscriptionId: "sub_old",
      status: "canceled",
    }),
    /row disappeared during Creem synchronization/,
  );

  const retry = await syncSubscriptionWithClient(db.client, {
    ...activeInput,
    subscriptionId: "sub_old",
    status: "canceled",
  });
  assert.deepEqual(retry, { ignored: true, reason: "stale_subscription" });
  assert.equal(db.subscriptions.get(activeInput.userId).provider_subscription_id, "sub_concurrent_new");
  assert.equal(db.subscriptions.get(activeInput.userId).status, "active");
  assert.equal(db.profiles.get(activeInput.userId).plan, "pro");
});


test("missing provider period dates preserve the stored paid-through date and access state", async () => {
  const db = createDatabaseHarness();
  db.subscriptions.set(activeInput.userId, {
    user_id: activeInput.userId,
    provider: "creem",
    provider_subscription_id: activeInput.subscriptionId,
    status: "active",
    current_period_end: "2099-01-01T00:00:00.000Z",
    scheduled_change_action: "cancel",
    scheduled_change_at: "2099-01-01T00:00:00.000Z",
  });

  await syncSubscriptionWithClient(db.client, {
    ...activeInput,
    status: "canceled",
    currentPeriodEnd: undefined,
    scheduledChangeAction: null,
    scheduledChangeAt: null,
  });

  const row = db.subscriptions.get(activeInput.userId);
  assert.equal(row.current_period_end, "2099-01-01T00:00:00.000Z");
  assert.equal(row.status, "canceled");
  assert.equal(db.profiles.get(activeInput.userId).plan, "pro");
});
