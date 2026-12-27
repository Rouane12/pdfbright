import type { BillingPlan } from "@/lib/billing/creem";

type Customer = { id?: string; email?: string };
type Subscription = {
  id?: string;
  status?: string;
  customer?: string | Customer;
  product?: string | { id?: string };
  metadata?: Record<string, unknown> | null;
  current_period_end_date?: string | null;
};
type Checkout = {
  id?: string;
  customer?: string | Customer;
  product?: string | { id?: string };
  subscription?: string | Subscription | null;
  metadata?: Record<string, unknown> | null;
};
export type CreemWebhookEvent = {
  id?: string;
  eventType?: string;
  created_at?: number;
  object?: Subscription | Checkout;
};

export type CreemWebhookDependencies = {
  getSubscription: (id: string) => Promise<Subscription>;
  planForProductId: (id: string | null) => BillingPlan | null;
  normalizeStatus: (status: string | null | undefined, eventType: string) => string;
  resolveUserId: (subscriptionId: string, metadata?: Record<string, unknown> | null) => Promise<string | null>;
  syncSubscription: (input: {
    userId: string;
    provider: "creem";
    customerId: string;
    subscriptionId: string;
    status: string;
    currentPeriodEnd?: string;
    scheduledChangeAction: "cancel" | null;
    scheduledChangeAt: string | null;
    allowReplacement?: boolean;
  }) => Promise<unknown>;
  captureAnalytics: (name: string, userId: string, properties: Record<string, unknown>) => Promise<unknown>;
  testMode: boolean;
};

function objectId(value: string | { id?: string } | null | undefined) {
  return typeof value === "string" ? value : value?.id ?? null;
}

function metadataUserId(metadata: Record<string, unknown> | null | undefined) {
  const value = metadata?.user_id ?? metadata?.userId ?? metadata?.internal_customer_id;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

async function syncCanonicalSubscription(
  input: {
    subscriptionId: string;
    eventType: string;
    fallbackUserId?: string | null;
    fallbackMetadata?: Record<string, unknown> | null;
  },
  deps: CreemWebhookDependencies,
) {
  const subscription = await deps.getSubscription(input.subscriptionId);
  const customerId = objectId(subscription.customer);
  const productId = objectId(subscription.product);
  const plan = deps.planForProductId(productId);

  if (!customerId || !plan || !subscription.id) return { ignored: true as const };

  const userId =
    input.fallbackUserId ??
    metadataUserId(subscription.metadata) ??
    metadataUserId(input.fallbackMetadata) ??
    await deps.resolveUserId(subscription.id, subscription.metadata);

  if (!userId) return { ignored: true as const };

  const rawStatus = subscription.status?.trim().toLowerCase();
  const status = deps.normalizeStatus(rawStatus, input.eventType);
  if (status === "unknown") {
    throw new Error(`Creem returned an unsupported subscription status: ${rawStatus || "missing"}.`);
  }

  const periodEnd = subscription.current_period_end_date ?? undefined;
  // The fetched provider snapshot is authoritative; the notification type may be stale.
  const scheduledCancellation = rawStatus === "scheduled_cancel";

  const syncResult = await deps.syncSubscription({
    userId,
    provider: "creem",
    customerId,
    subscriptionId: subscription.id,
    status,
    currentPeriodEnd: periodEnd,
    scheduledChangeAction: scheduledCancellation ? "cancel" : null,
    scheduledChangeAt: scheduledCancellation ? periodEnd ?? null : null,
    allowReplacement: input.eventType === "checkout.completed",
  });

  if (
    syncResult &&
    typeof syncResult === "object" &&
    "ignored" in syncResult &&
    syncResult.ignored === true
  ) {
    return { ignored: true as const };
  }

  return { ignored: false as const, userId, plan, status };
}

/** Dispatch a verified Creem event using injected dependencies for isolated lifecycle tests. */
export async function dispatchCreemEvent(
  event: CreemWebhookEvent,
  deps: CreemWebhookDependencies,
) {
  const type = event.eventType ?? "";
  const data = event.object;
  if (!data) return { ignored: true };

  if (type === "checkout.completed") {
    const checkout = data as Checkout;
    const subscriptionId = objectId(checkout.subscription);
    if (!subscriptionId) return { ignored: true };

    const result = await syncCanonicalSubscription({
      subscriptionId,
      eventType: type,
      fallbackUserId: metadataUserId(checkout.metadata),
      fallbackMetadata: checkout.metadata,
    }, deps);
    if (result.ignored) return result;

    await deps.captureAnalytics("purchase_completed", result.userId, {
      billing_provider: "creem",
      checkout_id: checkout.id ?? null,
      subscription_id: subscriptionId,
      plan: result.plan,
      test_mode: deps.testMode,
    });
    return { ignored: false };
  }

  const subscription = data as Subscription;
  if (!subscription.id) return { ignored: true };

  const result = await syncCanonicalSubscription({
    subscriptionId: subscription.id,
    eventType: type,
    fallbackMetadata: subscription.metadata,
  }, deps);
  if (result.ignored) return result;

  if (type === "subscription.canceled" && result.status === "canceled") {
    await deps.captureAnalytics("subscription_cancelled", result.userId, {
      billing_provider: "creem",
      plan: result.plan,
      test_mode: deps.testMode,
    });
  }
  if (type === "subscription.paid" && result.status === "active") {
    await deps.captureAnalytics("subscription_renewed", result.userId, {
      billing_provider: "creem",
      plan: result.plan,
      test_mode: deps.testMode,
    });
  }
  return { ignored: false };
}
