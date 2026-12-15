import { NextResponse } from "next/server";
import {
  captureServerAnalyticsEvent,
  captureServerException,
} from "@/lib/analytics/server";
import {
  billingPlanForPriceId,
  verifyPaddleWebhookSignature,
} from "@/lib/billing/paddle";
import { getSupabaseAdminClient } from "@/lib/server/supabase";
import { syncSubscription } from "@/lib/billing/subscription";

export const runtime = "nodejs";

const subscriptionEvents = new Set([
  "subscription.created",
  "subscription.updated",
  "subscription.activated",
  "subscription.trialing",
  "subscription.past_due",
  "subscription.paused",
  "subscription.resumed",
  "subscription.canceled",
]);

const transactionEvents = new Set(["transaction.completed"]);

type PaddleCustomData = {
  user_id?: string;
  plan?: string;
};

type PaddlePriceRef = {
  id?: string;
};

type PaddleSubscriptionData = {
  id?: string;
  status?: string;
  customer_id?: string;
  next_billed_at?: string | null;
  scheduled_change?: {
    action?: string | null;
    effective_at?: string | null;
  } | null;
  custom_data?: PaddleCustomData | null;
  items?: Array<{
    price?: PaddlePriceRef | null;
  }>;
};

type PaddleTransactionData = {
  id?: string;
  status?: string;
  origin?: string;
  customer_id?: string | null;
  subscription_id?: string | null;
  currency_code?: string | null;
  custom_data?: PaddleCustomData | null;
  details?: {
    totals?: {
      total?: string | null;
    } | null;
  } | null;
};

type PaddleWebhookPayload = {
  event_id?: string;
  event_type?: string;
  occurred_at?: string;
  data?: PaddleSubscriptionData | PaddleTransactionData;
};

function customUserId(data: { custom_data?: PaddleCustomData | null }) {
  const value = data.custom_data?.user_id;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function subscriptionPriceId(data: PaddleSubscriptionData) {
  for (const item of data.items ?? []) {
    const priceId = item.price?.id;
    if (typeof priceId === "string" && priceId.trim()) return priceId.trim();
  }
  return null;
}

async function resolveSubscriptionUserId(data: PaddleSubscriptionData) {
  const fromCustomData = customUserId(data);
  if (fromCustomData) return fromCustomData;

  if (!data.id) return null;

  const admin = getSupabaseAdminClient();
  const { data: existing, error } = await admin
    .from("subscriptions")
    .select("user_id")
    .eq("provider", "paddle")
    .eq("provider_subscription_id", data.id)
    .maybeSingle();

  if (error) throw error;
  return existing?.user_id?.trim() || null;
}

async function resolveTransactionUserId(data: PaddleTransactionData) {
  const fromCustomData = customUserId(data);
  if (fromCustomData) return fromCustomData;

  if (!data.subscription_id) return null;

  const admin = getSupabaseAdminClient();
  const { data: existing, error } = await admin
    .from("subscriptions")
    .select("user_id")
    .eq("provider", "paddle")
    .eq("provider_subscription_id", data.subscription_id)
    .maybeSingle();

  if (error) throw error;
  return existing?.user_id?.trim() || null;
}

async function handleTransactionCompleted(payload: PaddleWebhookPayload) {
  const data = payload.data as PaddleTransactionData | undefined;
  if (!data?.id || data.status !== "completed") {
    return NextResponse.json({ received: true, ignored: true });
  }

  let analyticsUserId: string | null = null;

  try {
    const userId = await resolveTransactionUserId(data);
    if (!userId) {
      console.warn("Ignoring Paddle transaction without a PDFBright user mapping", {
        transactionId: data.id,
        subscriptionId: data.subscription_id,
      });
      return NextResponse.json({ received: true, ignored: true });
    }

    analyticsUserId = userId;
    const analyticsProperties = {
      billing_provider: "paddle",
      transaction_id: data.id,
      subscription_id: data.subscription_id ?? null,
      amount: data.details?.totals?.total ?? null,
      currency: data.currency_code ?? null,
      test_mode: process.env.PADDLE_ENVIRONMENT !== "live",
    };

    if (data.origin === "subscription_recurring") {
      await captureServerAnalyticsEvent("subscription_renewed", userId, analyticsProperties);
    } else {
      await captureServerAnalyticsEvent("purchase_completed", userId, analyticsProperties);
    }

    return NextResponse.json({ received: true });
  } catch (error) {
    console.error("PDFBright Paddle transaction analytics failed", {
      transactionId: data.id,
      error,
    });
    await captureServerException("webhook_payment", error, analyticsUserId, {
      step: "transaction.completed",
    });
    return NextResponse.json({ error: "Payment webhook processing failed." }, { status: 500 });
  }
}

async function handleSubscriptionEvent(payload: PaddleWebhookPayload) {
  const eventType = payload.event_type;
  const data = payload.data as PaddleSubscriptionData | undefined;

  if (!eventType || !data?.id || !data.customer_id || !data.status) {
    return NextResponse.json({ error: "Subscription webhook data is incomplete." }, { status: 400 });
  }

  const priceId = subscriptionPriceId(data);
  const pricePlan = billingPlanForPriceId(priceId);
  const customPlan = data.custom_data?.plan;
  const plan = pricePlan ?? (customPlan === "monthly" || customPlan === "yearly" ? customPlan : null);

  if (!pricePlan) {
    console.warn("Ignoring Paddle subscription for an unknown PDFBright price", {
      eventType,
      subscriptionId: data.id,
      priceId,
    });
    return NextResponse.json({ received: true, ignored: true });
  }

  let userId: string | null = null;

  try {
    userId = await resolveSubscriptionUserId(data);
    if (!userId) {
      console.warn("Ignoring Paddle subscription without PDFBright user_id", {
        eventType,
        subscriptionId: data.id,
      });
      return NextResponse.json({ received: true, ignored: true });
    }

    const scheduledChangeAction = data.scheduled_change?.action?.trim() || null;
    const scheduledChangeAt = data.scheduled_change?.effective_at ?? null;
    const periodEnd = data.next_billed_at ?? scheduledChangeAt ?? null;

    await syncSubscription({
      userId,
      provider: "paddle",
      customerId: data.customer_id,
      subscriptionId: data.id,
      status: data.status,
      currentPeriodEnd: periodEnd,
      scheduledChangeAction,
      scheduledChangeAt,
    });

    if (eventType === "subscription.canceled") {
      await captureServerAnalyticsEvent("subscription_cancelled", userId, {
        billing_provider: "paddle",
        plan,
        test_mode: process.env.PADDLE_ENVIRONMENT !== "live",
      });
    }

    return NextResponse.json({ received: true });
  } catch (error) {
    console.error("PDFBright Paddle subscription sync failed", {
      eventType,
      subscriptionId: data.id,
      error,
    });
    await captureServerException("webhook_subscription_sync", error, userId, {
      step: eventType,
    });
    return NextResponse.json({ error: "Webhook sync failed." }, { status: 500 });
  }
}

async function dispatchPaddleEvent(payload: PaddleWebhookPayload) {
  const eventType = payload.event_type;

  if (eventType && transactionEvents.has(eventType)) {
    return handleTransactionCompleted(payload);
  }

  if (eventType && subscriptionEvents.has(eventType)) {
    return handleSubscriptionEvent(payload);
  }

  return NextResponse.json({ received: true, ignored: true });
}

export async function POST(request: Request) {
  const rawBody = await request.text();
  const signature = request.headers.get("paddle-signature");

  if (!verifyPaddleWebhookSignature(rawBody, signature)) {
    return NextResponse.json({ error: "Invalid webhook signature." }, { status: 401 });
  }

  let payload: PaddleWebhookPayload;
  try {
    payload = JSON.parse(rawBody) as PaddleWebhookPayload;
  } catch {
    return NextResponse.json({ error: "Invalid webhook payload." }, { status: 400 });
  }

  const eventId = payload.event_id?.trim();
  const eventType = payload.event_type?.trim();
  if (!eventId || !eventType) {
    return NextResponse.json(
      { error: "Webhook event_id and event_type are required." },
      { status: 400 },
    );
  }

  try {
    const admin = getSupabaseAdminClient();
    const occurredAt =
      payload.occurred_at && Number.isFinite(Date.parse(payload.occurred_at))
        ? payload.occurred_at
        : null;

    const { data: claimed, error: claimError } = await admin.rpc(
      "claim_billing_webhook_event",
      {
        p_provider: "paddle",
        p_event_id: eventId,
        p_event_type: eventType,
        p_occurred_at: occurredAt,
      },
    );

    if (claimError) throw claimError;

    if (!claimed) {
      const { data: existing, error: lookupError } = await admin
        .from("billing_webhook_events")
        .select("processing_status")
        .eq("provider", "paddle")
        .eq("event_id", eventId)
        .maybeSingle();

      if (lookupError) throw lookupError;

      if (existing?.processing_status === "processed" || existing?.processing_status === "ignored") {
        return NextResponse.json({ received: true, duplicate: true });
      }

      // An earlier delivery is still processing. A non-2xx response asks
      // Paddle to retry rather than acknowledging work that may have stalled.
      return NextResponse.json(
        { error: "This webhook event is already being processed." },
        { status: 503 },
      );
    }

    const response = await dispatchPaddleEvent(payload);
    const responseBody = await response.clone().json().catch(() => null);
    const ignored = response.ok && responseBody?.ignored === true;
    const processingStatus = !response.ok ? "failed" : ignored ? "ignored" : "processed";
    const errorMessage = !response.ok
      ? `Webhook handler returned HTTP ${response.status}.`
      : null;

    const { error: updateError } = await admin
      .from("billing_webhook_events")
      .update({
        processing_status: processingStatus,
        processed_at: response.ok ? new Date().toISOString() : null,
        error_message: errorMessage,
      })
      .eq("provider", "paddle")
      .eq("event_id", eventId);

    if (updateError) {
      console.error("PDFBright webhook event ledger update failed", { eventId, updateError });
      return NextResponse.json(
        { error: "Webhook result could not be recorded." },
        { status: 500 },
      );
    }

    return response;
  } catch (error) {
    console.error("PDFBright Paddle webhook event claim failed", { eventId, error });
    try {
      const admin = getSupabaseAdminClient();
      await admin
        .from("billing_webhook_events")
        .update({
          processing_status: "failed",
          error_message: error instanceof Error ? error.message.slice(0, 1000) : "Unknown webhook error.",
        })
        .eq("provider", "paddle")
        .eq("event_id", eventId);
    } catch (ledgerError) {
      console.error("PDFBright webhook failure could not be recorded", ledgerError);
    }
    return NextResponse.json({ error: "Webhook processing failed." }, { status: 500 });
  }
}
