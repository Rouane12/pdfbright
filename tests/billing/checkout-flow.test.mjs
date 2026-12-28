import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("checkout API is Creem-only and remains server-gated", async () => {
  const source = await read("../../src/app/api/billing/checkout/route.ts");
  assert.match(source, /createCreemCheckout/);
  assert.match(source, /getCreemEnvironment/);
  assert.match(source, /BILLING_ENABLED !== "true"/);
  assert.match(source, /\.eq\("provider", "creem"\)/);
  assert.match(source, /billing_provider:\s*"creem"/);
  assert.match(source, /successUrl:\s*`\$\{appUrl\}\/account\?checkout=success`/);
  assert.doesNotMatch(source, /Paddle|paddle/i);
});

test("billing portal API is Creem-only and requires a linked Creem customer", async () => {
  const source = await read("../../src/app/api/billing/portal/route.ts");
  assert.match(source, /createCreemPortalSession/);
  assert.match(source, /subscription\?\.provider !== "creem"/);
  assert.match(source, /subscription\.provider_customer_id/);
  assert.match(source, /BILLING_ENABLED !== "true"/);
  assert.doesNotMatch(source, /Paddle|paddle/i);
});

test("checkout UI labels analytics as Creem and imports the Creem plan type", async () => {
  const source = await read("../../src/components/pro-checkout-buttons.tsx");
  assert.match(source, /from "@\/lib\/billing\/creem"/);
  assert.match(source, /billing_provider:\s*"creem"/);
  assert.doesNotMatch(source, /paddle/i);
});

test("account billing visibility is passed from server configuration, not a missing public env var", async () => {
  const page = await read("../../src/app/account/page.tsx");
  const panel = await read("../../src/components/account-panel.tsx");
  assert.match(page, /billingEnabled=\{process\.env\.BILLING_ENABLED === "true"\}/);
  assert.match(panel, /billingEnabled:\s*boolean/);
  assert.doesNotMatch(panel, /NEXT_PUBLIC_BILLING_ENABLED/);
});
