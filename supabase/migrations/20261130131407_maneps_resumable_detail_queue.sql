-- Durable MANePS detail-fetch queue.
-- Additive only: this migration does not enqueue or process existing notices.
begin;

-- The queue requires the MANePS source identity even before the legacy
-- Phase 2B backfill is run. Keep the registry definition aligned with the
-- existing discovery adapter; never overwrite an existing registry row.
insert into public.procurement_sources (source_key, name, base_url, adapter_key, status)
values ('maneps', 'MANePS procurement notices', 'https://maneps.mw/procurement-notice', 'maneps', 'active')
on conflict (source_key) do nothing;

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
  on public.procurement_source_jobs (source_id, next_attempt_at, created_at)
  where status = 'pending';

create index procurement_source_jobs_expired_lease_idx
  on public.procurement_source_jobs (source_id, locked_until)
  where status = 'processing';

alter table public.procurement_source_jobs enable row level security;
revoke all on table public.procurement_source_jobs from public, anon, authenticated;
grant select, insert, update on table public.procurement_source_jobs to service_role;



create table public.procurement_source_scan_leases (
  source_id uuid primary key references public.procurement_sources(id) on delete restrict,
  lease_token uuid not null,
  locked_until timestamptz not null,
  updated_at timestamptz not null default now()
);

alter table public.procurement_source_scan_leases enable row level security;
revoke all on table public.procurement_source_scan_leases from public, anon, authenticated;
grant select, insert, update on table public.procurement_source_scan_leases to service_role;

create or replace function public.acquire_procurement_source_scan_lease(
  p_source_key text,
  p_lease_seconds integer default 1800
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $queue$
declare source_uuid uuid;
declare acquired_token uuid;
begin
  if p_source_key is null or length(btrim(p_source_key)) = 0 then
    raise exception 'A source key is required';
  end if;
  if p_lease_seconds is null or p_lease_seconds < 60 or p_lease_seconds > 3600 then
    raise exception 'Scan lease duration must be between 60 and 3600 seconds';
  end if;

  select id into source_uuid
  from public.procurement_sources
  where source_key = p_source_key and status = 'active';

  if source_uuid is null then
    raise exception 'Active procurement source not found';
  end if;

  insert into public.procurement_source_scan_leases as existing_lease (
    source_id, lease_token, locked_until, updated_at
  )
  values (source_uuid, gen_random_uuid(), now() + make_interval(secs => p_lease_seconds), now())
  on conflict (source_id) do update
  set lease_token = gen_random_uuid(),
      locked_until = now() + make_interval(secs => p_lease_seconds),
      updated_at = now()
  where existing_lease.locked_until <= now()
  returning lease_token into acquired_token;

  return acquired_token;
end;
$queue$;

create or replace function public.release_procurement_source_scan_lease(
  p_source_key text,
  p_lease_token uuid
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $queue$
declare affected integer;
begin
  update public.procurement_source_scan_leases l
  set locked_until = now(), updated_at = now()
  from public.procurement_sources s
  where s.id = l.source_id
    and s.source_key = p_source_key
    and l.lease_token = p_lease_token;

  get diagnostics affected = row_count;
  return affected = 1;
end;
$queue$;

create or replace function public.enqueue_procurement_source_jobs(
  p_source_key text,
  p_items jsonb
)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $queue$
declare source_uuid uuid;
declare affected integer;
begin
  if p_source_key is null or length(btrim(p_source_key)) = 0 then
    raise exception 'A source key is required';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'Items must be a JSON array';
  end if;
  if jsonb_array_length(p_items) > 5000 then
    raise exception 'A single enqueue batch cannot exceed 5000 items';
  end if;

  select id into source_uuid
  from public.procurement_sources
  where source_key = p_source_key and status = 'active';

  if source_uuid is null then
    raise exception 'Active procurement source not found';
  end if;

  insert into public.procurement_source_jobs as existing_job (
    source_id, external_id, index_payload, index_hash
  )
  select source_uuid,
         btrim(item->>'external_id'),
         item->'index_payload',
         btrim(item->>'index_hash')
  from jsonb_array_elements(p_items) as entries(item)
  where jsonb_typeof(item) = 'object'
    and nullif(btrim(item->>'external_id'), '') is not null
    and nullif(btrim(item->>'index_hash'), '') is not null
    and jsonb_typeof(item->'index_payload') = 'object'
  on conflict (source_id, external_id) do update
  set index_payload = excluded.index_payload,
      index_hash = excluded.index_hash,
      status = case when existing_job.index_hash <> excluded.index_hash
                    then 'pending' else existing_job.status end,
      attempts = case when existing_job.index_hash <> excluded.index_hash
                      then 0 else existing_job.attempts end,
      next_attempt_at = case when existing_job.index_hash <> excluded.index_hash
                             then now() else existing_job.next_attempt_at end,
      lease_token = case when existing_job.index_hash <> excluded.index_hash
                         then null else existing_job.lease_token end,
      locked_until = case when existing_job.index_hash <> excluded.index_hash
                          then null else existing_job.locked_until end,
      detail_payload = case when existing_job.index_hash <> excluded.index_hash
                            then null else existing_job.detail_payload end,
      last_error = case when existing_job.index_hash <> excluded.index_hash
                        then null else existing_job.last_error end,
      fetched_at = case when existing_job.index_hash <> excluded.index_hash
                        then null else existing_job.fetched_at end,
      updated_at = case when existing_job.index_hash <> excluded.index_hash
                        then now() else existing_job.updated_at end;

  get diagnostics affected = row_count;
  return affected;
end;
$queue$;

create or replace function public.claim_procurement_source_jobs(
  p_source_key text,
  p_limit integer default 25,
  p_lease_seconds integer default 180
)
returns setof public.procurement_source_jobs
language plpgsql
security definer
set search_path = pg_catalog, public
as $queue$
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

  update public.procurement_source_jobs j
  set status = 'dead', lease_token = null, locked_until = null,
      last_error = coalesce(j.last_error, 'Worker lease expired after maximum attempts'), updated_at = now()
  from public.procurement_sources s
  where s.id = j.source_id
    and s.source_key = p_source_key
    and j.status = 'processing'
    and j.locked_until <= now()
    and j.attempts >= j.max_attempts;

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
$queue$;

create or replace function public.complete_procurement_source_job(
  p_job_id uuid,
  p_lease_token uuid,
  p_detail_payload jsonb
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $queue$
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
$queue$;

create or replace function public.fail_procurement_source_job(
  p_job_id uuid,
  p_lease_token uuid,
  p_safe_error text
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $queue$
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
$queue$;

revoke all on function public.acquire_procurement_source_scan_lease(text, integer) from public, anon, authenticated;
revoke all on function public.release_procurement_source_scan_lease(text, uuid) from public, anon, authenticated;
revoke all on function public.enqueue_procurement_source_jobs(text, jsonb) from public, anon, authenticated;
revoke all on function public.claim_procurement_source_jobs(text, integer, integer) from public, anon, authenticated;
revoke all on function public.complete_procurement_source_job(uuid, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.fail_procurement_source_job(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.acquire_procurement_source_scan_lease(text, integer) to service_role;
grant execute on function public.release_procurement_source_scan_lease(text, uuid) to service_role;
grant execute on function public.enqueue_procurement_source_jobs(text, jsonb) to service_role;
grant execute on function public.claim_procurement_source_jobs(text, integer, integer) to service_role;
grant execute on function public.complete_procurement_source_job(uuid, uuid, jsonb) to service_role;
grant execute on function public.fail_procurement_source_job(uuid, uuid, text) to service_role;

commit;
