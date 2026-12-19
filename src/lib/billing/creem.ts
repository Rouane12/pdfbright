import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

export type BillingPlan = "monthly" | "yearly";
export type CreemEnvironment = "test" | "prod";

export type CreemSubscriptionSnapshot = {
  id: string;
  status?: string;
  customer?: string | { id?: string; email?: string };
  product?: string | { id?: string };
  metadata?: Record<string, unknown> | null;
  current_period_end_date?: string | null;
  canceled_at?: string | null;
  updated_at?: string | null;
};

function requireEnv(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not configured.`);
  return value;
}

export function getCreemEnvironment(): CreemEnvironment {
  return process.env.CREEM_ENVIRONMENT?.trim() === "prod" ? "prod" : "test";
}

function getCreemApiBase() {
  return getCreemEnvironment() === "prod"
    ? "https://api.creem.io"
    : "https://test-api.creem.io";
}

export function getCreemProductId(plan: BillingPlan) {
  return plan === "monthly"
    ? requireEnv("CREEM_MONTHLY_PRODUCT_ID")
    : requireEnv("CREEM_YEARLY_PRODUCT_ID");
}

export function creemPlanForProductId(productId: string | null | undefined): BillingPlan | null {
  if (!productId) return null;
  if (productId === process.env.CREEM_MONTHLY_PRODUCT_ID?.trim()) return "monthly";
  if (productId === process.env.CREEM_YEARLY_PRODUCT_ID?.trim()) return "yearly";
  return null;
}

/** Normalize Creem's provider statuses and event-name fallbacks for local QA. */
export function normalizeCreemStatus(status: string | null | undefined, eventType: string) {
  const normalized = status?.trim().toLowerCase();
  if (normalized === "scheduled_cancel") return "active";
  if (normalized === "unpaid") return "inactive";
  if (normalized && ["active", "trialing", "past_due", "canceled", "paused", "inactive"].includes(normalized)) {
    return normalized;
  }

  const eventFallback: Record<string, string> = {
    "subscription.active": "active",
    "subscription.paid": "active",
    "subscription.trialing": "trialing",
    "subscription.past_due": "past_due",
    "subscription.unpaid": "inactive",
    "subscription.canceled": "canceled",
    "subscription.expired": "past_due",
    "subscription.paused": "paused",
    "subscription.scheduled_cancel": "active",
  };
  return eventFallback[eventType] ?? "unknown";
}

type CreemErrorPayload = {
  message?: string;
  error?: string | { message?: string };
};

async function creemJson<T>(path: string, init: RequestInit): Promise<T> {
  const response = await fetch(`${getCreemApiBase()}${path}`, {
    ...init,
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "x-api-key": requireEnv("CREEM_API_KEY"),
      ...init.headers,
    },
    cache: "no-store",
  });
  const payload = (await response.json().catch(() => ({}))) as T & CreemErrorPayload;
  if (!response.ok) {
    const detail =
      typeof payload.error === "string"
        ? payload.error
        : payload.error?.message ?? payload.message;
    throw new Error(detail || `Creem API request failed with status ${response.status}.`);
  }
  return payload;
}

export async function getCreemSubscription(subscriptionId: string) {
  const payload = await creemJson<CreemSubscriptionSnapshot>(
    `/v1/subscriptions?subscription_id=${encodeURIComponent(subscriptionId)}`,
    { method: "GET" },
  );
  if (!payload.id) throw new Error("Creem returned a subscription without an identifier.");
  return payload;
}

export async function createCreemCheckout(input: {
  plan: BillingPlan;
  userId: string;
  email: string;
  successUrl: string;
}) {
  const payload = await creemJson<{
    id?: string;
    checkout_url?: string;
  }>("/v1/checkouts", {
    method: "POST",
    body: JSON.stringify({
      product_id: getCreemProductId(input.plan),
      request_id: `pdfbright_${input.userId}_${input.plan}_${randomUUID()}`,
      customer: { email: input.email },
      success_url: input.successUrl,
      metadata: { user_id: input.userId, plan: input.plan, app: "pdfbright" },
    }),
  });

  if (!payload.checkout_url) throw new Error("Creem did not return a checkout URL.");
  return { checkoutId: payload.id ?? null, checkoutUrl: payload.checkout_url };
}

export async function createCreemPortalSession(customerId: string) {
  const payload = await creemJson<{ customer_portal_link?: string }>(
    "/v1/customers/billing",
    {
      method: "POST",
      body: JSON.stringify({ customer_id: customerId }),
    },
  );
  if (!payload.customer_portal_link) {
    throw new Error("Creem did not return a customer portal URL.");
  }
  return payload.customer_portal_link;
}

export function verifyCreemWebhookSignature(
  rawBody: string,
  signature: string | null,
) {
  const secret = process.env.CREEM_WEBHOOK_SECRET?.trim();
  if (!secret || !signature || !/^[a-f0-9]{64}$/i.test(signature)) return false;

  const expected = createHmac("sha256", secret).update(rawBody).digest();
  const received = Buffer.from(signature, "hex");
  return received.length === expected.length && timingSafeEqual(expected, received);
}
