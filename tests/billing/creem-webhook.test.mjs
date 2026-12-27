import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { dispatchCreemEvent } from "../../src/lib/billing/creem-webhook.ts";

import {
  creemPlanForProductId,
  getCreemSubscription,
  normalizeCreemStatus,
  verifyCreemWebhookSignature,
} from "../../src/lib/billing/creem.ts";

const originalEnv = { ...process.env };

test.afterEach(() => {
  for (const key of [
    "CREEM_ENVIRONMENT",
    "CREEM_API_KEY",
    "CREEM_WEBHOOK_SECRET",
    "CREEM_MONTHLY_PRODUCT_ID",
    "CREEM_YEARLY_PRODUCT_ID",
  ]) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
  globalThis.fetch = originalFetch;
});

const originalFetch = globalThis.fetch;

test("maps configured Creem products to the correct PDFBright plans", () => {
  process.env.CREEM_MONTHLY_PRODUCT_ID = "monthly_test_product";
  process.env.CREEM_YEARLY_PRODUCT_ID = "yearly_test_product";

  assert.equal(creemPlanForProductId("monthly_test_product"), "monthly");
  assert.equal(creemPlanForProductId("yearly_test_product"), "yearly");
  assert.equal(creemPlanForProductId("unrecognized_product"), null);
  assert.equal(creemPlanForProductId(null), null);
});

test("normalizes provider statuses and lifecycle event fallbacks", () => {
  const cases = [
    ["active", "subscription.active", "active"],
    ["trialing", "subscription.trialing", "trialing"],
    ["past_due", "subscription.past_due", "past_due"],
    ["canceled", "subscription.canceled", "canceled"],
    ["paused", "subscription.paused", "paused"],
    ["inactive", "subscription.unpaid", "inactive"],
    ["scheduled_cancel", "subscription.scheduled_cancel", "active"],
    ["unpaid", "subscription.unpaid", "inactive"],
    [undefined, "subscription.paid", "active"],
    [undefined, "subscription.expired", "past_due"],
    [undefined, "unknown.event", "unknown"],
  ];

  for (const [status, eventType, expected] of cases) {
    assert.equal(normalizeCreemStatus(status, eventType), expected, `${status} / ${eventType}`);
  }
  assert.equal(normalizeCreemStatus(" ACTIVE ", "unknown.event"), "active");
});

test("verifies valid Creem HMAC signatures and rejects invalid or missing signatures", () => {
  const rawBody = JSON.stringify({ id: "evt_test_123", eventType: "subscription.active" });
  const secret = "local-test-webhook-secret";
  process.env.CREEM_WEBHOOK_SECRET = secret;
  const signature = createHmac("sha256", secret).update(rawBody).digest("hex");

  assert.equal(verifyCreemWebhookSignature(rawBody, signature), true);
  assert.equal(verifyCreemWebhookSignature(rawBody, signature.toUpperCase()), true);
  assert.equal(verifyCreemWebhookSignature(rawBody, null), false);
  assert.equal(verifyCreemWebhookSignature(rawBody, "not-a-signature"), false);
  assert.equal(verifyCreemWebhookSignature(rawBody + " ", signature), false);
});

test("fetches canonical subscription state from the Creem Test API using a mocked fetch", async () => {
  process.env.CREEM_ENVIRONMENT = "test";
  process.env.CREEM_API_KEY = "local-test-api-key";

  let requestedUrl = "";
  let requestHeaders;
  globalThis.fetch = async (input, init) => {
    requestedUrl = String(input);
    requestHeaders = new Headers(init?.headers);
    return new Response(JSON.stringify({
      id: "sub_mock_123",
      status: "active",
      customer: "cus_mock_123",
      product: "monthly_test_product",
    }), { status: 200, headers: { "content-type": "application/json" } });
  };

  const snapshot = await getCreemSubscription("sub_mock_123");

  assert.equal(requestedUrl, "https://test-api.creem.io/v1/subscriptions?subscription_id=sub_mock_123");
  assert.equal(requestHeaders.get("x-api-key"), "local-test-api-key");
  assert.equal(snapshot.id, "sub_mock_123");
  assert.equal(snapshot.status, "active");
});

test("rejects malformed canonical subscription responses", async () => {
  process.env.CREEM_API_KEY = "local-test-api-key";
  globalThis.fetch = async () => new Response(JSON.stringify({ status: "active" }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

  await assert.rejects(
    getCreemSubscription("sub_missing_id"),
    /without an identifier/,
  );
});

test("keeps the live webhook route fail-closed in Preview and idempotent", async () => {
  const route = await readFile(new URL("../../src/app/api/webhooks/creem/route.ts", import.meta.url), "utf8");
  const signatureCheck = route.indexOf("if (!verifyCreemWebhookSignature");
  const previewGuard = route.indexOf('if (process.env.VERCEL_ENV === "preview")');
  const payloadParse = route.indexOf("event = JSON.parse(rawBody)");
  const eventClaim = route.indexOf("await claimWebhookEvent");
  const duplicateResponse = route.indexOf("duplicate: true");

  assert.ok(signatureCheck >= 0 && signatureCheck < previewGuard, "signature validation must run before the Preview guard");
  assert.ok(previewGuard < payloadParse, "Preview must reject before parsing or dispatching webhook events");
  assert.ok(previewGuard < eventClaim, "Preview must reject before any webhook-ledger claim");
  assert.ok(duplicateResponse > eventClaim, "duplicate events must be acknowledged without reprocessing");
  assert.match(route, /provider:\s*"creem"/);
});

test("uses Creem canonical state before writing subscription changes", async () => {
  const route = await readFile(new URL("../../src/app/api/webhooks/creem/route.ts", import.meta.url), "utf8");
  const canonicalFetch = route.indexOf("await getCreemSubscription(input.subscriptionId)");
  const subscriptionWrite = route.indexOf("await syncSubscription({");

  assert.ok(canonicalFetch >= 0, "webhook must fetch provider's canonical subscription");
  assert.ok(subscriptionWrite > canonicalFetch, "local subscription sync must follow canonical provider lookup");
  assert.match(route, /scheduledChangeAction:\s*scheduledCancellation\s*\?\s*"cancel"/);
});


function createDispatchHarness(canonicalSubscription) {
  const writes = [];
  const analytics = [];
  const lookups = [];
  const deps = {
    getSubscription: async (id) => {
      lookups.push(id);
      return { ...canonicalSubscription };
    },
    planForProductId: (id) => id === "monthly_test_product" ? "monthly" : id === "yearly_test_product" ? "yearly" : null,
    normalizeStatus: (status, eventType) => normalizeCreemStatus(status, eventType),
    resolveUserId: async () => "user_mock_123",
    syncSubscription: async (input) => { writes.push(input); },
    captureAnalytics: async (name, userId, properties) => { analytics.push({ name, userId, properties }); },
    testMode: true,
  };
  return { deps, writes, analytics, lookups };
}

test("dispatches a completed checkout using canonical active subscription state", async () => {
  const harness = createDispatchHarness({
    id: "sub_activation_123",
    status: "active",
    customer: { id: "cus_mock_123" },
    product: { id: "monthly_test_product" },
    metadata: { user_id: "user_mock_123" },
    current_period_end_date: "2027-01-19T00:00:00.000Z",
  });
  const result = await dispatchCreemEvent({
    eventType: "checkout.completed",
    object: {
      id: "checkout_123",
      subscription: { id: "sub_activation_123", status: "incomplete" },
      metadata: { user_id: "user_mock_123" },
    },
  }, harness.deps);

  assert.deepEqual(result, { ignored: false });
  assert.deepEqual(harness.lookups, ["sub_activation_123"]);
  assert.equal(harness.writes.length, 1);
  assert.equal(harness.writes[0].status, "active");
  assert.equal(harness.writes[0].provider, "creem");
  assert.equal(harness.writes[0].userId, "user_mock_123");
  assert.equal(harness.analytics[0].name, "purchase_completed");
});

test("dispatches successful renewals and records renewal analytics", async () => {
  const harness = createDispatchHarness({
    id: "sub_renewal_123",
    status: "active",
    customer: "cus_mock_123",
    product: "yearly_test_product",
    metadata: { user_id: "user_mock_123" },
  });
  await dispatchCreemEvent({
    eventType: "subscription.paid",
    object: { id: "sub_renewal_123", status: "past_due" },
  }, harness.deps);

  assert.equal(harness.writes.length, 1);
  assert.equal(harness.writes[0].status, "active");
  assert.equal(harness.analytics[0].name, "subscription_renewed");
  assert.equal(harness.analytics[0].properties.plan, "yearly");
});

test("dispatches cancellations and removes Pro status in the canonical sync", async () => {
  const harness = createDispatchHarness({
    id: "sub_cancel_123",
    status: "canceled",
    customer: "cus_mock_123",
    product: "monthly_test_product",
    metadata: { user_id: "user_mock_123" },
  });
  await dispatchCreemEvent({
    eventType: "subscription.canceled",
    object: { id: "sub_cancel_123", status: "active" },
  }, harness.deps);

  assert.equal(harness.writes[0].status, "canceled");
  assert.equal(harness.analytics[0].name, "subscription_cancelled");
});

test("dispatches failed-payment state from canonical past-due subscription", async () => {
  const harness = createDispatchHarness({
    id: "sub_past_due_123",
    status: "past_due",
    customer: "cus_mock_123",
    product: "monthly_test_product",
    metadata: { user_id: "user_mock_123" },
  });
  await dispatchCreemEvent({
    eventType: "subscription.past_due",
    object: { id: "sub_past_due_123", status: "active" },
  }, harness.deps);

  assert.equal(harness.writes[0].status, "past_due");
  assert.equal(harness.analytics.length, 0);
});

test("preserves active access while recording a scheduled cancellation", async () => {
  const harness = createDispatchHarness({
    id: "sub_scheduled_cancel_123",
    status: "scheduled_cancel",
    customer: "cus_mock_123",
    product: "monthly_test_product",
    metadata: { user_id: "user_mock_123" },
    current_period_end_date: "2027-01-19T00:00:00.000Z",
  });
  await dispatchCreemEvent({
    eventType: "subscription.scheduled_cancel",
    object: { id: "sub_scheduled_cancel_123" },
  }, harness.deps);

  assert.equal(harness.writes[0].status, "active");
  assert.equal(harness.writes[0].scheduledChangeAction, "cancel");
  assert.equal(harness.writes[0].scheduledChangeAt, "2027-01-19T00:00:00.000Z");
});

test("does not write when a canonical subscription cannot be mapped to a PDFBright plan", async () => {
  const harness = createDispatchHarness({
    id: "sub_unmapped_123",
    status: "active",
    customer: "cus_mock_123",
    product: "unrecognized_product",
    metadata: { user_id: "user_mock_123" },
  });
  const result = await dispatchCreemEvent({
    eventType: "subscription.active",
    object: { id: "sub_unmapped_123" },
  }, harness.deps);

  assert.deepEqual(result, { ignored: true });
  assert.equal(harness.writes.length, 0);
});


test("subscription sync treats Creem as the sole supported provider and reclaims legacy rows", async () => {
  const source = await readFile(new URL("../../src/lib/billing/subscription-sync-core.ts", import.meta.url), "utf8");

  assert.match(source, /export type SubscriptionProvider = "creem"/);
  assert.match(source, /const replacingLegacyProvider = Boolean\(existing && existing\.provider !== "creem"\)/);
  assert.match(source, /provider: "creem"/);
  assert.match(source, /\.eq\("user_id", input\.userId\)/);
  assert.match(source, /\.eq\("provider_subscription_id", existing\.provider_subscription_id\)/);
  assert.doesNotMatch(source, /A deliberate provider migration is required/);
  assert.doesNotMatch(source, /\.eq\("provider", input\.provider\)/);
  assert.doesNotMatch(source, /\.upsert\([\s\S]*?onConflict:\s*"user_id"/);
});

test("reclaiming a legacy subscription clears its old billing period and scheduled-change metadata", async () => {
  const source = await readFile(new URL("../../src/lib/billing/subscription-sync-core.ts", import.meta.url), "utf8");

  assert.match(source, /replacingLegacyProvider\s*\?\s*null\s*:\s*existing\?\.current_period_end/);
  assert.match(source, /replacingLegacyProvider\s*\?\s*null\s*:\s*existing\?\.scheduled_change_action/);
  assert.match(source, /replacingLegacyProvider\s*\?\s*null\s*:\s*existing\?\.scheduled_change_at/);
  assert.match(source, /if \(!subscriptionError && !updatedRow\)/);
  assert.match(source, /if \(subscriptionError\) throw subscriptionError/);
});

test("Paddle webhook endpoint is retired and acknowledges events without processing them", async () => {
  const route = await readFile(new URL("../../src/app/api/webhooks/paddle/route.ts", import.meta.url), "utf8");

  assert.match(route, /Paddle billing is no longer supported/);
  assert.match(route, /ignored:\s*true/);
  assert.doesNotMatch(route, /syncSubscription|claimWebhookEvent|captureServerAnalyticsEvent/);
});


test("reactivation restores Pro when canonical Creem state becomes active after cancellation", async () => {
  let canonicalStatus = "canceled";
  const writes = [];
  const analytics = [];
  const deps = {
    getSubscription: async () => ({
      id: "sub_reactivated_123",
      status: canonicalStatus,
      customer: "cus_mock_123",
      product: "monthly_test_product",
      metadata: { user_id: "user_mock_123" },
      current_period_end_date: "2027-02-19T00:00:00.000Z",
    }),
    planForProductId: () => "monthly",
    normalizeStatus: (status, eventType) => normalizeCreemStatus(status, eventType),
    resolveUserId: async () => "user_mock_123",
    syncSubscription: async (input) => { writes.push(input); },
    captureAnalytics: async (name) => { analytics.push(name); },
    testMode: true,
  };

  // First notification: cancellation is genuinely the provider's current state.
  await dispatchCreemEvent({
    eventType: "subscription.canceled",
    object: { id: "sub_reactivated_123", status: "canceled" },
  }, deps);
  assert.equal(writes.at(-1).status, "canceled");

  // The provider later reactivates the same subscription. Even if the
  // notification payload is stale, canonical provider state wins.
  canonicalStatus = "active";
  await dispatchCreemEvent({
    eventType: "subscription.canceled",
    object: { id: "sub_reactivated_123", status: "canceled" },
  }, deps);

  assert.equal(writes.length, 2);
  assert.equal(writes.at(-1).status, "active");
  assert.equal(writes.at(-1).subscriptionId, "sub_reactivated_123");
  assert.deepEqual(analytics, ["subscription_cancelled"]);
});

test("a delayed renewal notification cannot reactivate a subscription still canceled at Creem", async () => {
  const harness = createDispatchHarness({
    id: "sub_stale_renewal_123",
    status: "canceled",
    customer: "cus_mock_123",
    product: "monthly_test_product",
    metadata: { user_id: "user_mock_123" },
  });

  await dispatchCreemEvent({
    eventType: "subscription.paid",
    object: { id: "sub_stale_renewal_123", status: "active" },
  }, harness.deps);

  assert.equal(harness.writes[0].status, "canceled");
  assert.equal(harness.analytics.length, 0);
});


test("a delayed scheduled-cancellation notification cannot schedule cancellation after canonical reactivation", async () => {
  const harness = createDispatchHarness({
    id: "sub_stale_scheduled_cancel_123",
    status: "active",
    customer: "cus_mock_123",
    product: "monthly_test_product",
    metadata: { user_id: "user_mock_123" },
    current_period_end_date: "2027-03-19T00:00:00.000Z",
  });

  await dispatchCreemEvent({
    eventType: "subscription.scheduled_cancel",
    object: { id: "sub_stale_scheduled_cancel_123", status: "scheduled_cancel" },
  }, harness.deps);

  assert.equal(harness.writes[0].status, "active");
  assert.equal(harness.writes[0].scheduledChangeAction, null);
  assert.equal(harness.writes[0].scheduledChangeAt, null);
});
