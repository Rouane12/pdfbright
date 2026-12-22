import { getSupabaseAdminClient } from "@/lib/server/supabase";
import {
  syncSubscriptionWithClient,
  type SubscriptionAdminClient,
  type SubscriptionSyncInput,
} from "@/lib/billing/subscription-sync-core";

export {
  normalizeSubscriptionStatus,
  hasProAccess,
  hasSubscriptionProAccess,
} from "@/lib/billing/subscription-sync-core";
export type {
  SubscriptionProvider,
  SubscriptionStatus,
  SubscriptionSyncInput,
} from "@/lib/billing/subscription-sync-core";

/**
 * Synchronizes provider state through the privileged server client.
 * Subscription and profile writes remain separate; webhook retries repair a
 * partial sync because both writes are idempotent assignments of current state.
 */
export async function syncSubscription(input: SubscriptionSyncInput) {
  const admin = getSupabaseAdminClient() as unknown as SubscriptionAdminClient;
  return syncSubscriptionWithClient(admin, input);
}
