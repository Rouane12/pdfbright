-- Normalize provider identity and add a provider-scoped webhook event ledger.
--
-- This migration deliberately preserves the existing one-subscription-per-user
-- model, subscription status fields, scheduled-change fields, and RLS policies.
-- It stores webhook metadata only; raw webhook payloads are not persisted.

-- Every billing write must name its provider explicitly. This removes the
-- stale Lemon Squeezy default without changing existing rows.
alter table public.subscriptions
  alter column provider drop default;

-- Provider identifiers are unique within a provider, not across all providers.
alter table public.subscriptions
  drop constraint if exists subscriptions_provider_customer_id_key,
  drop constraint if exists subscriptions_provider_subscription_id_key;

create unique index if not exists subscriptions_provider_customer_unique
  on public.subscriptions (provider, provider_customer_id)
  where provider_customer_id is not null;

create unique index if not exists subscriptions_provider_subscription_unique
  on public.subscriptions (provider, provider_subscription_id)
  where provider_subscription_id is not null;

-- Durable webhook receipt ledger. A unique (provider, event_id) pair allows
-- handlers to safely recognize provider retries and concurrent deliveries.
create table if not exists public.billing_webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  event_id text not null,
  event_type text not null,
  occurred_at timestamptz,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  processing_status text not null default 'received'
    check (processing_status in ('received', 'processed', 'failed', 'ignored')),
  error_message text,
  constraint billing_webhook_events_provider_event_key unique (provider, event_id)
);

create index if not exists billing_webhook_events_received_at_idx
  on public.billing_webhook_events (received_at desc);

create index if not exists billing_webhook_events_status_idx
  on public.billing_webhook_events (processing_status, received_at desc);

comment on table public.billing_webhook_events is
  'Provider-scoped webhook receipt ledger for idempotent billing event processing. Raw payloads are intentionally not stored.';
comment on column public.billing_webhook_events.processing_status is
  'Webhook handling state: received, processed, failed, or ignored.';

-- Webhook records are server-only. RLS remains enabled with no end-user
-- policies; service_role is the only application role granted table access.
alter table public.billing_webhook_events enable row level security;

revoke all on table public.billing_webhook_events from anon, authenticated;
grant select, insert, update, delete on table public.billing_webhook_events to service_role;
grant usage on schema public to service_role;
