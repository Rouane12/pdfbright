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
  /** Only a completed checkout may replace an existing Creem subscription. */
  allowReplacement?: boolean;
};

type QueryResult<T> = { data: T | null; error: unknown | null };
type ExistingSubscription = {
  provider: string;
  provider_subscription_id: string | null;
  current_period_end: string | null;
  scheduled_change_action: string | null;
  scheduled_change_at: string | null;
};

type SubscriptionUpdateQuery = {
  eq(column: string, value: string): SubscriptionUpdateQuery;
  select(columns: string): {
    maybeSingle(): Promise<QueryResult<{ user_id: string }>>;
  };
};

type SubscriptionTable = {
  select(columns: string): {
    eq(column: string, value: string): {
      maybeSingle(): Promise<QueryResult<ExistingSubscription>>;
    };
  };
  update(values: Record<string, unknown>): SubscriptionUpdateQuery;
  insert(values: Record<string, unknown>): PromiseLike<{ error: unknown | null }>;
};

type ProfileTable = {
  update(values: Record<string, unknown>): {
    eq(column: string, value: string): PromiseLike<{ error: unknown | null }>;
  };
};

export type SubscriptionAdminClient = {
  from(table: "subscriptions"): SubscriptionTable;
  from(table: "profiles"): ProfileTable;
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

/** Synchronizes Creem subscription state and the cached profile plan. */
export async function syncSubscriptionWithClient(
  admin: SubscriptionAdminClient,
  input: SubscriptionSyncInput,
) {
  if (!input.userId.trim() || !input.customerId.trim() || !input.subscriptionId.trim()) {
    throw new Error("Subscription sync requires user, customer, and subscription identifiers.");
  }

  const now = new Date().toISOString();
  const status = normalizeSubscriptionStatus(input.status);
  const storedStatus = status === "unknown" ? input.status.trim().toLowerCase() : status;

  const { data: existing, error: existingError } = await admin
    .from("subscriptions")
    .select("provider, provider_subscription_id, current_period_end, scheduled_change_action, scheduled_change_at")
    .eq("user_id", input.userId)
    .maybeSingle();

  if (existingError) throw existingError;

  if (
    existing?.provider === "creem" &&
    existing.provider_subscription_id &&
    existing.provider_subscription_id !== input.subscriptionId &&
    input.allowReplacement !== true
  ) {
    return { ignored: true, reason: "stale_subscription" } as const;
  }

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
    let updateQuery = admin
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
      .eq("user_id", input.userId);

    // Compare-and-swap the row we inspected. If another webhook replaced it
    // after our read, this update affects no row and the retry re-evaluates state.
    updateQuery = existing.provider_subscription_id
      ? updateQuery.eq("provider_subscription_id", existing.provider_subscription_id)
      : updateQuery.eq("provider", existing.provider);

    const { data: updatedRow, error } = await updateQuery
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
