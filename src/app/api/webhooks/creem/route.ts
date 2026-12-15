import { NextResponse } from "next/server";
import { captureServerAnalyticsEvent, captureServerException } from "@/lib/analytics/server";
import { creemPlanForProductId, verifyCreemWebhookSignature } from "@/lib/billing/creem";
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

async function dispatchCreemEvent(event: CreemEvent) {
  const type = event.eventType ?? "";
  const data = event.object;
  if (!data) return { ignored: true };

  if (type === "checkout.completed") {
    const checkout = data as CreemCheckout;
    const subscription = typeof checkout.subscription === "object" ? checkout.subscription : null;
    const customerId = objectId(checkout.customer);
    const subscriptionId = objectId(checkout.subscription);
    const productId = objectId(checkout.product);
    const plan = creemPlanForProductId(productId);
    const userId = metadataUserId(checkout.metadata) ?? metadataUserId(subscription?.metadata);
    if (!subscriptionId || !customerId || !plan || !userId) {
      console.warn("Ignoring Creem checkout without a complete PDFBright mapping", {
        checkoutId: checkout.id, subscriptionId, customerId, productId,
      });
      return { ignored: true };
    }
    await syncSubscription({
      userId,
      provider: "creem",
      customerId,
      subscriptionId,
      status: subscription?.status ?? "active",
      currentPeriodEnd: subscription?.current_period_end_date ?? null,
    });
    await captureServerAnalyticsEvent("purchase_completed", userId, {
      billing_provider: "creem",
      checkout_id: checkout.id ?? null,
      subscription_id: subscriptionId,
      plan,
      test_mode: process.env.CREEM_ENVIRONMENT !== "prod",
    });
    return { ignored: false };
  }

  const subscription = data as CreemSubscription;
  const subscriptionId = subscription.id;
  const customerId = objectId(subscription.customer);
  const productId = objectId(subscription.product);
  const plan = creemPlanForProductId(productId);
  if (!subscriptionId || !customerId || !plan) return { ignored: true };

  const userId = await resolveUserId(subscriptionId, subscription.metadata);
  if (!userId) {
    console.warn("Ignoring Creem subscription without a PDFBright user mapping", {
      eventType: type, subscriptionId,
    });
    return { ignored: true };
  }

  const eventStatus: Record<string, string> = {
    "subscription.active": "active",
    "subscription.paid": "active",
    "subscription.trialing": "trialing",
    "subscription.past_due": "past_due",
    "subscription.unpaid": "inactive",
    "subscription.canceled": "canceled",
    // Creem documents that expired can still be in its retry window; trust its object status.
    "subscription.expired": subscription.status ?? "past_due",
    "subscription.paused": "paused",
    "subscription.scheduled_cancel": "active",
    "subscription.update": subscription.status ?? "unknown",
  };
  const status = eventStatus[type];
  if (!status) return { ignored: true };

  const periodEnd = subscription.current_period_end_date ?? null;
  await syncSubscription({
    userId,
    provider: "creem",
    customerId,
    subscriptionId,
    status,
    currentPeriodEnd: periodEnd,
    scheduledChangeAction: type === "subscription.scheduled_cancel" ? "cancel" : null,
    scheduledChangeAt: type === "subscription.scheduled_cancel" ? periodEnd : null,
  });

  if (type === "subscription.canceled") {
    await captureServerAnalyticsEvent("subscription_cancelled", userId, {
      billing_provider: "creem",
      plan,
      test_mode: process.env.CREEM_ENVIRONMENT !== "prod",
    });
  }
  if (type === "subscription.paid") {
    await captureServerAnalyticsEvent("subscription_renewed", userId, {
      billing_provider: "creem",
      plan,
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
