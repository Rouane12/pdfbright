import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";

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
