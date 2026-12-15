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

/**
 * Synchronizes provider subscription state and the cached profile plan.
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

  const { error: subscriptionError } = await admin.from("subscriptions").upsert(
    {
      user_id: input.userId,
      provider: input.provider,
      provider_customer_id: input.customerId,
      provider_subscription_id: input.subscriptionId,
      status: storedStatus,
      current_period_end: input.currentPeriodEnd ?? null,
      scheduled_change_action: input.scheduledChangeAction ?? null,
      scheduled_change_at: input.scheduledChangeAt ?? null,
      updated_at: now,
    },
    { onConflict: "user_id" },
  );

  if (subscriptionError) throw subscriptionError;

  const { error: profileError } = await admin
    .from("profiles")
    .update({
      plan: hasProAccess(storedStatus) ? "pro" : "free",
      updated_at: now,
    })
    .eq("user_id", input.userId);

  if (profileError) throw profileError;

  return { status: storedStatus, plan: hasProAccess(storedStatus) ? "pro" : "free" } as const;
}
