-- Durable MANePS detail-fetch queue.
-- Additive only: this migration does not enqueue or process existing notices.
begin;

create table public.procurement_source_jobs (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.procurement_sources(id) on delete restrict,
  external_id text not null,
  index_payload jsonb not null default '{}'::jsonb,
  index_hash text not null,
  status text not null default 'pending',
  attempts integer not null default 0,
  max_attempts integer not null default 8,
  next_attempt_at timestamptz not null default now(),
  lease_token uuid,
  locked_until timestamptz,
  detail_payload jsonb,
  last_error text,
  fetched_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint procurement_source_jobs_external_id_nonempty check (length(btrim(external_id)) > 0),
  constraint procurement_source_jobs_hash_nonempty check (length(btrim(index_hash)) > 0),
  constraint procurement_source_jobs_index_object check (jsonb_typeof(index_payload) = 'object'),
  constraint procurement_source_jobs_detail_object check (detail_payload is null or jsonb_typeof(detail_payload) = 'object'),
  constraint procurement_source_jobs_status_check check (status in ('pending', 'processing', 'completed', 'dead')),
  constraint procurement_source_jobs_attempts_check check (attempts >= 0 and max_attempts between 1 and 20 and attempts <= max_attempts),
  constraint procurement_source_jobs_lease_check check (
    (status = 'processing' and lease_token is not null and locked_until is not null)
    or (status <> 'processing' and lease_token is null and locked_until is null)
  ),
  constraint procurement_source_jobs_source_external_unique unique (source_id, external_id)
);

create index procurement_source_jobs_pending_idx
  on public.procurement_source_jobs (next_attempt_at, created_at)
  where status = 'pending';

create index procurement_source_jobs_expired_lease_idx
  on public.procurement_source_jobs (locked_until)
  where status = 'processing';

alter table public.procurement_source_jobs enable row level security;
revoke all on table public.procurement_source_jobs from public, anon, authenticated;
grant select, insert, update on table public.procurement_source_jobs to service_role;

create or replace function public.claim_procurement_source_jobs(
  p_source_key text,
  p_limit integer default 25,
  p_lease_seconds integer default 180
)
returns setof public.procurement_source_jobs
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if p_source_key is null or length(btrim(p_source_key)) = 0 then
    raise exception 'A source key is required';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'Claim limit must be between 1 and 100';
  end if;
  if p_lease_seconds is null or p_lease_seconds < 30 or p_lease_seconds > 900 then
    raise exception 'Lease duration must be between 30 and 900 seconds';
  end if;

  return query
  with candidates as (
    select j.id
    from public.procurement_source_jobs j
    join public.procurement_sources s on s.id = j.source_id
    where s.source_key = p_source_key
      and j.attempts < j.max_attempts
      and (
        (j.status = 'pending' and j.next_attempt_at <= now())
        or (j.status = 'processing' and j.locked_until <= now())
      )
    order by j.next_attempt_at, j.created_at, j.id
    for update of j skip locked
    limit p_limit
  )
  update public.procurement_source_jobs j
  set status = 'processing',
      attempts = j.attempts + 1,
      lease_token = gen_random_uuid(),
      locked_until = now() + make_interval(secs => p_lease_seconds),
      updated_at = now()
  from candidates c
  where j.id = c.id
  returning j.*;
end;
$$;

create or replace function public.complete_procurement_source_job(
  p_job_id uuid,
  p_lease_token uuid,
  p_detail_payload jsonb
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare affected integer;
begin
  if p_detail_payload is null or jsonb_typeof(p_detail_payload) <> 'object' then
    raise exception 'Detail payload must be a JSON object';
  end if;

  update public.procurement_source_jobs
  set status = 'completed',
      detail_payload = p_detail_payload,
      fetched_at = now(),
      lease_token = null,
      locked_until = null,
      last_error = null,
      updated_at = now()
  where id = p_job_id
    and status = 'processing'
    and lease_token = p_lease_token;

  get diagnostics affected = row_count;
  return affected = 1;
end;
$$;

create or replace function public.fail_procurement_source_job(
  p_job_id uuid,
  p_lease_token uuid,
  p_safe_error text
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare affected integer;
begin
  update public.procurement_source_jobs
  set status = case when attempts >= max_attempts then 'dead' else 'pending' end,
      next_attempt_at = case
        when attempts >= max_attempts then next_attempt_at
        else now() + make_interval(secs => least(21600, 60 * power(2, least(attempts, 8))::integer))
      end,
      lease_token = null,
      locked_until = null,
      last_error = left(coalesce(nullif(btrim(p_safe_error), ''), 'Detail fetch failed'), 1000),
      updated_at = now()
  where id = p_job_id
    and status = 'processing'
    and lease_token = p_lease_token;

  get diagnostics affected = row_count;
  return affected = 1;
end;
$$;

revoke all on function public.claim_procurement_source_jobs(text, integer, integer) from public, anon, authenticated;
revoke all on function public.complete_procurement_source_job(uuid, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.fail_procurement_source_job(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.claim_procurement_source_jobs(text, integer, integer) to service_role;
grant execute on function public.complete_procurement_source_job(uuid, uuid, jsonb) to service_role;
grant execute on function public.fail_procurement_source_job(uuid, uuid, text) to service_role;

commit;
