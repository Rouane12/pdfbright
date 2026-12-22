import assert from "node:assert/strict";
import test from "node:test";
import {
  claimWebhookEventWithClient,
  failWebhookEventWithClient,
  finishWebhookEventWithClient,
} from "../../src/lib/billing/webhook-events-core.ts";

function createLedgerHarness() {
  const rows = new Map();
  let rpcError = null;
  let lookupError = null;
  let updateError = null;

  const keyFor = (provider, eventId) => `${provider}:${eventId}`;
  const client = {
    async rpc(name, args) {
      assert.equal(name, "claim_billing_webhook_event");
      if (rpcError) return { data: null, error: rpcError };

      const key = keyFor(args.p_provider, args.p_event_id);
      const existing = rows.get(key);
      const stale = existing && Date.now() - Date.parse(existing.received_at) > 5 * 60 * 1000;
      const canClaim = !existing ||
        existing.processing_status === "failed" ||
        (["received", "processing"].includes(existing.processing_status) && stale);

      if (!canClaim) return { data: false, error: null };

      rows.set(key, {
        provider: args.p_provider,
        event_id: args.p_event_id,
        event_type: args.p_event_type,
        occurred_at: args.p_occurred_at,
        received_at: new Date().toISOString(),
        processing_status: "processing",
        processed_at: null,
        error_message: null,
      });
      return { data: true, error: null };
    },
    from(table) {
      assert.equal(table, "billing_webhook_events");
      return {
        select() {
          let provider;
          let eventId;
          return {
            eq(column, value) {
              if (column === "provider") provider = value;
              if (column === "event_id") eventId = value;
              return this;
            },
            async maybeSingle() {
              if (lookupError) return { data: null, error: lookupError };
              const row = rows.get(keyFor(provider, eventId));
              return { data: row ? { processing_status: row.processing_status } : null, error: null };
            },
          };
        },
        update(values) {
          let provider;
          let eventId;
          return {
            eq(column, value) {
              if (column === "provider") provider = value;
              if (column === "event_id") eventId = value;
              return this;
            },
            async then(resolve, reject) {
              if (updateError) return Promise.reject(updateError).then(resolve, reject);
              const row = rows.get(keyFor(provider, eventId));
              if (row) Object.assign(row, values);
              return resolve({ error: null });
            },
          };
        },
      };
    },
  };

  return {
    client,
    rows,
    setErrors: (errors) => {
      rpcError = errors.rpc ?? null;
      lookupError = errors.lookup ?? null;
      updateError = errors.update ?? null;
    },
    seed: (row) => rows.set(keyFor(row.provider, row.event_id), { ...row }),
    get: (provider, eventId) => rows.get(keyFor(provider, eventId)),
  };
}

const event = {
  provider: "creem",
  eventId: "evt_idempotency_001",
  eventType: "subscription.paid",
  occurredAt: "2026-12-22T12:00:00.000Z",
};

test("claims a new webhook event exactly once and classifies the repeat as already handled", async () => {
  const harness = createLedgerHarness();

  assert.deepEqual(await claimWebhookEventWithClient(harness.client, event), { claimed: true });
  await finishWebhookEventWithClient(harness.client, {
    provider: "creem",
    eventId: event.eventId,
    outcome: "processed",
  });

  assert.deepEqual(await claimWebhookEventWithClient(harness.client, event), {
    claimed: false,
    reason: "already_handled",
  });
  assert.equal(harness.get("creem", event.eventId).processing_status, "processed");
});

test("does not allow a second worker to claim an event while its lease is fresh", async () => {
  const harness = createLedgerHarness();

  assert.deepEqual(await claimWebhookEventWithClient(harness.client, event), { claimed: true });
  assert.deepEqual(await claimWebhookEventWithClient(harness.client, event), {
    claimed: false,
    reason: "in_progress",
  });
});

test("allows a failed webhook event to be retried", async () => {
  const harness = createLedgerHarness();

  await claimWebhookEventWithClient(harness.client, event);
  await failWebhookEventWithClient(harness.client, {
    provider: "creem",
    eventId: event.eventId,
    error: new Error("temporary provider timeout"),
  });

  assert.equal(harness.get("creem", event.eventId).processing_status, "failed");
  assert.deepEqual(await claimWebhookEventWithClient(harness.client, event), { claimed: true });
  assert.equal(harness.get("creem", event.eventId).processing_status, "processing");
  assert.equal(harness.get("creem", event.eventId).error_message, null);
});

test("reclaims a processing event only after its five-minute lease expires", async () => {
  const harness = createLedgerHarness();
  harness.seed({
    provider: "creem",
    event_id: event.eventId,
    event_type: event.eventType,
    received_at: new Date(Date.now() - 6 * 60 * 1000).toISOString(),
    processing_status: "processing",
  });

  assert.deepEqual(await claimWebhookEventWithClient(harness.client, event), { claimed: true });
  assert.equal(harness.get("creem", event.eventId).processing_status, "processing");
});

test("records ignored outcomes as terminal so provider retries are acknowledged", async () => {
  const harness = createLedgerHarness();
  await claimWebhookEventWithClient(harness.client, event);
  await finishWebhookEventWithClient(harness.client, {
    provider: "creem",
    eventId: event.eventId,
    outcome: "ignored",
  });

  assert.deepEqual(await claimWebhookEventWithClient(harness.client, event), {
    claimed: false,
    reason: "already_handled",
  });
  assert.ok(harness.get("creem", event.eventId).processed_at);
});

test("truncates stored error details and propagates ledger failures", async () => {
  const harness = createLedgerHarness();
  await claimWebhookEventWithClient(harness.client, event);
  await failWebhookEventWithClient(harness.client, {
    provider: "creem",
    eventId: event.eventId,
    error: new Error("x".repeat(1200)),
  });
  assert.equal(harness.get("creem", event.eventId).error_message.length, 1000);

  harness.setErrors({ rpc: new Error("database unavailable") });
  await assert.rejects(claimWebhookEventWithClient(harness.client, event), /database unavailable/);
});
