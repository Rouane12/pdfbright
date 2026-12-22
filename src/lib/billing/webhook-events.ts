import { getSupabaseAdminClient } from "@/lib/server/supabase";
import {
  claimWebhookEventWithClient,
  failWebhookEventWithClient,
  finishWebhookEventWithClient,
  type BillingWebhookOutcome,
  type BillingWebhookProvider,
  type WebhookLedgerClient,
} from "@/lib/billing/webhook-events-core";

export type {
  BillingWebhookOutcome,
  BillingWebhookProvider,
  BillingWebhookClaim,
} from "@/lib/billing/webhook-events-core";

function getLedgerClient() {
  return getSupabaseAdminClient() as unknown as WebhookLedgerClient;
}

export async function claimWebhookEvent(input: {
  provider: BillingWebhookProvider;
  eventId: string;
  eventType: string;
  occurredAt?: string | null;
}) {
  return claimWebhookEventWithClient(getLedgerClient(), input);
}

export async function finishWebhookEvent(input: {
  provider: BillingWebhookProvider;
  eventId: string;
  outcome: BillingWebhookOutcome;
  errorMessage?: string | null;
}) {
  return finishWebhookEventWithClient(getLedgerClient(), input);
}

export async function failWebhookEvent(input: {
  provider: BillingWebhookProvider;
  eventId: string;
  error: unknown;
}) {
  return failWebhookEventWithClient(getLedgerClient(), input);
}
