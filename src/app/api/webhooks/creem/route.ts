import { NextResponse } from "next/server";
import { captureServerAnalyticsEvent, captureServerException } from "@/lib/analytics/server";
import {
  creemPlanForProductId,
  getCreemSubscription,
  verifyCreemWebhookSignature,
} from "@/lib/billing/creem";
import { syncSubscription } from "@/lib/billing/subscription";
import { claimWebhookEvent, failWebhookEvent, finishWebhookEvent } from "@/lib/billing/webhook-events";
import { getSupabaseAdminClient } from "@/lib/server/supabase";

export const runtime = "nodejs";

type CreemCustomer = { id?: string; email?: string };
type CreemSubscription = {
  id?: string;
  status?: string;
  customer?: string | CreemCustomer;
  product?: string | { id?: string };
  metadata?: Record<string, unknown> | null;
  current_period_end_date?: string | null;
  canceled_at?: string | null;
  updated_at?: string | null;
};
type CreemCheckout = {
  id?: string;
  status?: string;
  customer?: string | CreemCustomer;
  product?: string | { id?: string };
  subscription?: string | CreemSubscription | null;
  metadata?: Record<string, unknown> | null;
};
type CreemEvent = {
  id?: string;
  eventType?: string;
  created_at?: number;
  object?: CreemSubscription | CreemCheckout;
};

function objectId(value: string | { id?: string } | null | undefined) {
  return typeof value === "string" ? value : value?.id ?? null;
}

function metadataUserId(metadata: Record<string, unknown> | null | undefined) {
  const value = metadata?.user_id ?? metadata?.userId ?? metadata?.internal_customer_id;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

async function resolveUserId(subscriptionId: string, metadata?: Record<string, unknown> | null) {
  const fromMetadata = metadataUserId(metadata);
  if (fromMetadata) return fromMetadata;

  const admin = getSupabaseAdminClient();
  const { data, error } = await admin
    .from("subscriptions")
    .select("user_id")
    .eq("provider", "creem")
    .eq("provider_subscription_id", subscriptionId)
    .maybeSingle();
  if (error) throw error;
  return data?.user_id ?? null;
}

function normalizeCreemStatus(status: string | null | undefined, eventType: string) {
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

/**
 * Webhook payloads are notifications, not necessarily the latest state. Fetch
 * the canonical subscription before writing so delayed events and dashboard
 * resends cannot roll the local subscription back to an older state.
 */
async function syncCanonicalSubscription(input: {
  subscriptionId: string;
  eventType: string;
  fallbackUserId?: string | null;
  fallbackMetadata?: Record<string, unknown> | null;
  checkoutId?: string | null;
}) {
  const subscription = await getCreemSubscription(input.subscriptionId);
  const customerId = objectId(subscription.customer);
  const productId = objectId(subscription.product);
  const plan = creemPlanForProductId(productId);

  if (!customerId || !plan) {
    console.warn("Ignoring Creem subscription without a complete PDFBright mapping", {
      eventType: input.eventType,
      subscriptionId: input.subscriptionId,
      customerId,
      productId,
    });
    return { ignored: true as const };
  }

  const userId =
    input.fallbackUserId ??
    metadataUserId(subscription.metadata) ??
    metadataUserId(input.fallbackMetadata) ??
    await resolveUserId(subscription.id, subscription.metadata);

  if (!userId) {
    console.warn("Ignoring Creem subscription without a PDFBright user mapping", {
      eventType: input.eventType,
      subscriptionId: subscription.id,
    });
    return { ignored: true as const };
  }

  const rawStatus = subscription.status?.trim().toLowerCase();
  const status = normalizeCreemStatus(rawStatus, input.eventType);
  if (status === "unknown") {
    throw new Error(`Creem returned an unsupported subscription status: ${rawStatus || "missing"}.`);
  }

  const periodEnd = subscription.current_period_end_date ?? undefined;
  const scheduledCancellation =
    rawStatus === "scheduled_cancel" || input.eventType === "subscription.scheduled_cancel";

  await syncSubscription({
    userId,
    provider: "creem",
    customerId,
    subscriptionId: subscription.id,
    status,
    currentPeriodEnd: periodEnd,
    scheduledChangeAction: scheduledCancellation ? "cancel" : null,
    scheduledChangeAt: scheduledCancellation ? periodEnd : null,
  });

  return { ignored: false as const, userId, plan };
}

async function dispatchCreemEvent(event: CreemEvent) {
  const type = event.eventType ?? "";
  const data = event.object;
  if (!data) return { ignored: true };

  if (type === "checkout.completed") {
    const checkout = data as CreemCheckout;
    const subscriptionId = objectId(checkout.subscription);
    if (!subscriptionId) {
      console.warn("Ignoring completed Creem checkout without a subscription", {
        checkoutId: checkout.id,
      });
      return { ignored: true };
    }

    const userId = metadataUserId(checkout.metadata);
    const result = await syncCanonicalSubscription({
      subscriptionId,
      eventType: type,
      fallbackUserId: userId,
      fallbackMetadata: checkout.metadata,
      checkoutId: checkout.id,
    });
    if (result.ignored) return result;

    await captureServerAnalyticsEvent("purchase_completed", result.userId, {
      billing_provider: "creem",
      checkout_id: checkout.id ?? null,
      subscription_id: subscriptionId,
      plan: result.plan,
      test_mode: process.env.CREEM_ENVIRONMENT !== "prod",
    });
    return { ignored: false };
  }

  const subscription = data as CreemSubscription;
  if (!subscription.id) return { ignored: true };

  const result = await syncCanonicalSubscription({
    subscriptionId: subscription.id,
    eventType: type,
    fallbackMetadata: subscription.metadata,
  });
  if (result.ignored) return result;

  if (type === "subscription.canceled") {
    await captureServerAnalyticsEvent("subscription_cancelled", result.userId, {
      billing_provider: "creem",
      plan: result.plan,
      test_mode: process.env.CREEM_ENVIRONMENT !== "prod",
    });
  }
  if (type === "subscription.paid") {
    await captureServerAnalyticsEvent("subscription_renewed", result.userId, {
      billing_provider: "creem",
      plan: result.plan,
      test_mode: process.env.CREEM_ENVIRONMENT !== "prod",
    });
  }
  return { ignored: false };
}

export async function POST(request: Request) {
  const rawBody = await request.text();
  if (!verifyCreemWebhookSignature(rawBody, request.headers.get("creem-signature"))) {
    return NextResponse.json({ error: "Invalid webhook signature." }, { status: 401 });
  }

  // Preview currently shares the Production Supabase project. Fail closed here
  // so Creem test events cannot write subscription or webhook-ledger records
  // into the live database. Exercise lifecycle handling with mocked/local tests
  // until Preview has an isolated database.
  if (process.env.VERCEL_ENV === "preview") {
    return NextResponse.json(
      { error: "Webhook processing is disabled in Preview while it shares the Production database." },
      { status: 503 },
    );
  }

  let event: CreemEvent;
  try {
    event = JSON.parse(rawBody) as CreemEvent;
  } catch {
    return NextResponse.json({ error: "Invalid webhook payload." }, { status: 400 });
  }

  const eventId = event.id?.trim();
  const eventType = event.eventType?.trim();
  if (!eventId || !eventType) {
    return NextResponse.json({ error: "Webhook id and eventType are required." }, { status: 400 });
  }

  let claimed = false;
  try {
    const occurredAt =
      typeof event.created_at === "number" && Number.isFinite(event.created_at)
        ? new Date(event.created_at).toISOString()
        : null;
    const claim = await claimWebhookEvent({
      provider: "creem", eventId, eventType, occurredAt,
    });
    if (!claim.claimed) {
      if (claim.reason === "already_handled") {
        return NextResponse.json({ received: true, duplicate: true });
      }
      return NextResponse.json({ error: "Webhook event is already being processed." }, { status: 503 });
    }

    claimed = true;
    const result = await dispatchCreemEvent(event);
    await finishWebhookEvent({
      provider: "creem",
      eventId,
      outcome: result.ignored ? "ignored" : "processed",
    });
    return NextResponse.json({ received: true, ignored: result.ignored });
  } catch (error) {
    console.error("PDFBright Creem webhook processing failed", { eventId, eventType, error });
    if (claimed) {
      try {
        await failWebhookEvent({ provider: "creem", eventId, error });
      } catch (ledgerError) {
        console.error("PDFBright Creem webhook failure could not be recorded", ledgerError);
      }
    }
    await captureServerException("webhook_subscription_sync", error, null, { step: `creem:${eventType}` });
    return NextResponse.json({ error: "Webhook processing failed." }, { status: 500 });
  }
}
