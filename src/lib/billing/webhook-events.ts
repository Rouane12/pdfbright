import { getSupabaseAdminClient } from "@/lib/server/supabase";

export type BillingWebhookProvider = "paddle" | "creem";
export type BillingWebhookOutcome = "processed" | "ignored" | "failed";
export type BillingWebhookClaim =
  | { claimed: true }
  | { claimed: false; reason: "already_handled" | "in_progress" };

export async function claimWebhookEvent(input: {
  provider: BillingWebhookProvider;
  eventId: string;
  eventType: string;
  occurredAt?: string | null;
}): Promise<BillingWebhookClaim> {
  const admin = getSupabaseAdminClient();
  const { data: claimed, error: claimError } = await admin.rpc(
    "claim_billing_webhook_event",
    {
      p_provider: input.provider,
      p_event_id: input.eventId,
      p_event_type: input.eventType,
      p_occurred_at: input.occurredAt ?? null,
    },
  );

  if (claimError) throw claimError;
  if (claimed === true) return { claimed: true };

  const { data: existing, error: lookupError } = await admin
    .from("billing_webhook_events")
    .select("processing_status")
    .eq("provider", input.provider)
    .eq("event_id", input.eventId)
    .maybeSingle();

  if (lookupError) throw lookupError;

  if (
    existing?.processing_status === "processed" ||
    existing?.processing_status === "ignored"
  ) {
    return { claimed: false, reason: "already_handled" };
  }

  return { claimed: false, reason: "in_progress" };
}

export async function finishWebhookEvent(input: {
  provider: BillingWebhookProvider;
  eventId: string;
  outcome: BillingWebhookOutcome;
  errorMessage?: string | null;
}) {
  const admin = getSupabaseAdminClient();
  const succeeded = input.outcome === "processed" || input.outcome === "ignored";
  const { error } = await admin
    .from("billing_webhook_events")
    .update({
      processing_status: input.outcome,
      processed_at: succeeded ? new Date().toISOString() : null,
      error_message: input.errorMessage?.slice(0, 1000) ?? null,
    })
    .eq("provider", input.provider)
    .eq("event_id", input.eventId);

  if (error) throw error;
}

export async function failWebhookEvent(input: {
  provider: BillingWebhookProvider;
  eventId: string;
  error: unknown;
}) {
  const message =
    input.error instanceof Error ? input.error.message : "Unknown webhook processing error.";
  await finishWebhookEvent({
    provider: input.provider,
    eventId: input.eventId,
    outcome: "failed",
    errorMessage: message,
  });
}
