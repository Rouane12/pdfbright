import { getSupabaseAdminClient } from "@/lib/server/supabase";

export type SubscriptionProvider = "paddle" | "creem";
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
 * Synchronizes provider subscription state and the cached profile plan.
 * Missing period/scheduled-change fields preserve their last known values.
 * These are separate PostgREST writes, not a database transaction. Webhook
 * handlers must return a failure if either write fails so the provider retries.
 */
export async function syncSubscription(input: SubscriptionSyncInput) {
  if (!input.userId.trim() || !input.customerId.trim() || !input.subscriptionId.trim()) {
    throw new Error("Subscription sync requires user, customer, and subscription identifiers.");
  }

  const admin = getSupabaseAdminClient();
  const now = new Date().toISOString();
  const status = normalizeSubscriptionStatus(input.status);
  const storedStatus = status === "unknown" ? input.status.trim().toLowerCase() : status;

  // A user can have only one subscription row in the current schema.
  // Never let a webhook from a different provider take ownership of that row.
  // This also makes a concurrent first-write safe: inserts race on the unique
  // user_id constraint, and the losing provider receives an error instead of
  // overwriting the winner.
  const { data: existing, error: existingError } = await admin
    .from("subscriptions")
    .select("provider, current_period_end, scheduled_change_action, scheduled_change_at")
    .eq("user_id", input.userId)
    .maybeSingle();

  if (existingError) throw existingError;
  if (existing && existing.provider !== input.provider) {
    throw new Error(
      `Subscription provider conflict for user ${input.userId}: existing provider is ${existing.provider}; refusing to overwrite it with ${input.provider}. A deliberate provider migration is required.`,
    );
  }

  const currentPeriodEnd =
    input.currentPeriodEnd === undefined
      ? existing?.current_period_end ?? null
      : input.currentPeriodEnd;
  const scheduledChangeAction =
    input.scheduledChangeAction === undefined
      ? existing?.scheduled_change_action ?? null
      : input.scheduledChangeAction;
  const scheduledChangeAt =
    input.scheduledChangeAt === undefined
      ? existing?.scheduled_change_at ?? null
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
        provider_customer_id: input.customerId,
        provider_subscription_id: input.subscriptionId,
        status: storedStatus,
        current_period_end: currentPeriodEnd,
        scheduled_change_action: scheduledChangeAction,
        scheduled_change_at: scheduledChangeAt,
        updated_at: now,
      })
      .eq("user_id", input.userId)
      .eq("provider", input.provider)
      .select("user_id")
      .maybeSingle();
    subscriptionError = error;
    if (!subscriptionError && !updatedRow) {
      throw new Error("Subscription provider changed during synchronization; refusing to overwrite it.");
    }
  } else {
    const { error } = await admin.from("subscriptions").insert({
      user_id: input.userId,
      provider: input.provider,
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
