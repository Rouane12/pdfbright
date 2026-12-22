export type BillingWebhookProvider = "creem";
export type BillingWebhookOutcome = "processed" | "ignored" | "failed";
export type BillingWebhookClaim =
  | { claimed: true }
  | { claimed: false; reason: "already_handled" | "in_progress" };

type LedgerRow = { processing_status?: string } | null;
type LedgerResult<T> = { data: T; error: unknown | null };

export type WebhookLedgerClient = {
  rpc(name: string, args: Record<string, unknown>): Promise<LedgerResult<unknown>>;
  from(table: string): {
    select(columns: string): {
      eq(column: string, value: string): {
        eq(column: string, value: string): {
          maybeSingle(): Promise<LedgerResult<LedgerRow>>;
        };
      };
    };
    update(values: Record<string, unknown>): {
      eq(column: string, value: string): {
        eq(column: string, value: string): PromiseLike<{ error: unknown | null }>;
      };
    };
  };
};

export async function claimWebhookEventWithClient(
  admin: WebhookLedgerClient,
  input: {
    provider: BillingWebhookProvider;
    eventId: string;
    eventType: string;
    occurredAt?: string | null;
  },
): Promise<BillingWebhookClaim> {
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

export async function finishWebhookEventWithClient(
  admin: WebhookLedgerClient,
  input: {
    provider: BillingWebhookProvider;
    eventId: string;
    outcome: BillingWebhookOutcome;
    errorMessage?: string | null;
  },
) {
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

export async function failWebhookEventWithClient(
  admin: WebhookLedgerClient,
  input: {
    provider: BillingWebhookProvider;
    eventId: string;
    error: unknown;
  },
) {
  const message =
    input.error instanceof Error ? input.error.message : "Unknown webhook processing error.";
  await finishWebhookEventWithClient(admin, {
    provider: input.provider,
    eventId: input.eventId,
    outcome: "failed",
    errorMessage: message,
  });
}
