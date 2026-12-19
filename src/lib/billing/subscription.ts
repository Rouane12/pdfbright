import { getSupabaseAdminClient } from "@/lib/server/supabase";

export type SubscriptionProvider = "creem";
export type SubscriptionStatus =
  | "active"
  | "trialing"
  | "past_due"
  | "canceled"
  | "paused"
  | "inactive"
  | "unknown";

export type SubscriptionSyncInput = {
  userId: string;
  provider: SubscriptionProvider;
  customerId: string;
  subscriptionId: string;
  status: string;
  currentPeriodEnd?: string | null;
  scheduledChangeAction?: string | null;
  scheduledChangeAt?: string | null;
};

export function normalizeSubscriptionStatus(status: string | null | undefined): SubscriptionStatus {
  const normalized = status?.trim().toLowerCase();
  switch (normalized) {
    case "active":
    case "trialing":
    case "past_due":
    case "canceled":
    case "paused":
    case "inactive":
      return normalized;
    default:
      return "unknown";
  }
}

export function hasProAccess(status: string | null | undefined) {
  const normalized = normalizeSubscriptionStatus(status);
  return normalized === "active" || normalized === "trialing" || normalized === "past_due";
}

export function hasSubscriptionProAccess(
  provider: SubscriptionProvider | null | undefined,
  status: string | null | undefined,
  currentPeriodEnd: string | null | undefined,
  now = Date.now(),
) {
  if (hasProAccess(status)) return true;
  if (provider !== "creem" || normalizeSubscriptionStatus(status) !== "canceled") return false;
  if (!currentPeriodEnd) return false;

  const endTime = Date.parse(currentPeriodEnd);
  return Number.isFinite(endTime) && endTime > now;
}

/**
 * Synchronizes Creem subscription state and the cached profile plan.
 * A legacy provider row is reclaimed by Creem on the next verified Creem
 * webhook. Legacy period and scheduled-change fields are deliberately not
 * carried into the new Creem subscription.
 *
 * The subscription and profile writes are separate PostgREST writes, not a
 * database transaction. Webhook handlers must return a failure if either
 * write fails so the provider retries.
 */
export async function syncSubscription(input: SubscriptionSyncInput) {
  if (!input.userId.trim() || !input.customerId.trim() || !input.subscriptionId.trim()) {
    throw new Error("Subscription sync requires user, customer, and subscription identifiers.");
  }

  const admin = getSupabaseAdminClient();
  const now = new Date().toISOString();
  const status = normalizeSubscriptionStatus(input.status);
  const storedStatus = status === "unknown" ? input.status.trim().toLowerCase() : status;

  // Creem is the sole supported billing provider. The unique user_id row may
  // still belong to an abandoned provider from an earlier billing experiment.
  // Reclaim that row instead of allowing stale provider metadata to block a
  // valid Creem subscription.
  const { data: existing, error: existingError } = await admin
    .from("subscriptions")
    .select("provider, current_period_end, scheduled_change_action, scheduled_change_at")
    .eq("user_id", input.userId)
    .maybeSingle();

  if (existingError) throw existingError;

  const replacingLegacyProvider = Boolean(existing && existing.provider !== "creem");
  const currentPeriodEnd =
    input.currentPeriodEnd === undefined
      ? replacingLegacyProvider ? null : existing?.current_period_end ?? null
      : input.currentPeriodEnd;
  const scheduledChangeAction =
    input.scheduledChangeAction === undefined
      ? replacingLegacyProvider ? null : existing?.scheduled_change_action ?? null
      : input.scheduledChangeAction;
  const scheduledChangeAt =
    input.scheduledChangeAt === undefined
      ? replacingLegacyProvider ? null : existing?.scheduled_change_at ?? null
      : input.scheduledChangeAt;
  const hasAccess = hasSubscriptionProAccess(
    input.provider,
    storedStatus,
    currentPeriodEnd,
  );

  let subscriptionError: unknown = null;
  if (existing) {
    const { data: updatedRow, error } = await admin
      .from("subscriptions")
      .update({
        provider: "creem",
        provider_customer_id: input.customerId,
        provider_subscription_id: input.subscriptionId,
        status: storedStatus,
        current_period_end: currentPeriodEnd,
        scheduled_change_action: scheduledChangeAction,
        scheduled_change_at: scheduledChangeAt,
        updated_at: now,
      })
      .eq("user_id", input.userId)
      .select("user_id")
      .maybeSingle();
    subscriptionError = error;
    if (!subscriptionError && !updatedRow) {
      throw new Error("Subscription row disappeared during Creem synchronization; refusing to update the profile.");
    }
  } else {
    const { error } = await admin.from("subscriptions").insert({
      user_id: input.userId,
      provider: "creem",
      provider_customer_id: input.customerId,
      provider_subscription_id: input.subscriptionId,
      status: storedStatus,
      current_period_end: currentPeriodEnd,
      scheduled_change_action: scheduledChangeAction,
      scheduled_change_at: scheduledChangeAt,
      updated_at: now,
    });
    subscriptionError = error;
  }
  if (subscriptionError) throw subscriptionError;

  const { error: profileError } = await admin
    .from("profiles")
    .update({
      plan: hasAccess ? "pro" : "free",
      updated_at: now,
    })
    .eq("user_id", input.userId);

  if (profileError) throw profileError;

  return { status: storedStatus, plan: hasAccess ? "pro" : "free" } as const;
}
