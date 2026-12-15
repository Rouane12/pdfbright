-- Add an atomic claim operation for provider webhook events.
-- A duplicate can be reclaimed only after a failed attempt or a stale in-flight claim.

alter table public.billing_webhook_events
  drop constraint if exists billing_webhook_events_processing_status_check;

alter table public.billing_webhook_events
  add constraint billing_webhook_events_processing_status_check
  check (processing_status in ('received', 'processing', 'processed', 'failed', 'ignored'));

create or replace function public.claim_billing_webhook_event(
  p_provider text,
  p_event_id text,
  p_event_type text,
  p_occurred_at timestamptz default null
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  claimed_id uuid;
begin
  insert into public.billing_webhook_events (
    provider, event_id, event_type, occurred_at, processing_status
  )
  values (
    p_provider, p_event_id, p_event_type, p_occurred_at, 'processing'
  )
  on conflict (provider, event_id) do update
    set event_type = excluded.event_type,
        occurred_at = coalesce(excluded.occurred_at, public.billing_webhook_events.occurred_at),
        received_at = now(),
        processing_status = 'processing',
        error_message = null
    where public.billing_webhook_events.processing_status = 'failed'
       or (
         public.billing_webhook_events.processing_status in ('received', 'processing')
         and public.billing_webhook_events.received_at < now() - interval '5 minutes'
       )
  returning id into claimed_id;

  return claimed_id is not null;
end;
$$;

revoke all on function public.claim_billing_webhook_event(text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.claim_billing_webhook_event(text, text, text, timestamptz) to service_role;
