-- Phase 2C: tenant-owned opportunity lifecycle and immutable audit trail.
-- Additive and backend-only. Apply to local Supabase for integration testing first.

begin;

alter table public.organisation_opportunities
  add constraint organisation_opportunities_org_id_unique unique (organisation_id, id);

create table public.organisation_opportunity_events (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id) on delete restrict,
  organisation_opportunity_id uuid not null,
  event_type text not null,
  actor_user_id uuid not null,
  from_state text,
  to_state text,
  reason text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint organisation_opportunity_events_type_check check (
    event_type in ('created', 'classification_updated', 'state_changed', 'dismissed', 'restored', 'converted')
  ),
  constraint organisation_opportunity_events_from_state_check check (
    from_state is null or from_state in ('new', 'watching', 'qualifying', 'pursuing', 'dismissed', 'converted')
  ),
  constraint organisation_opportunity_events_to_state_check check (
    to_state is null or to_state in ('new', 'watching', 'qualifying', 'pursuing', 'dismissed', 'converted')
  ),
  constraint organisation_opportunity_events_details_object check (jsonb_typeof(details) = 'object'),
  constraint organisation_opportunity_events_reason_length check (reason is null or length(reason) <= 500),
  constraint organisation_opportunity_events_parent_fk
    foreign key (organisation_id, organisation_opportunity_id)
    references public.organisation_opportunities (organisation_id, id)
    on delete restrict
);

create index organisation_opportunity_events_tenant_parent_created_idx
  on public.organisation_opportunity_events (organisation_id, organisation_opportunity_id, created_at desc, id desc);

alter table public.organisation_opportunity_events enable row level security;
revoke all on table public.organisation_opportunity_events from public, anon, authenticated, service_role;
grant select, insert on table public.organisation_opportunity_events to service_role;

create or replace function public.reject_organisation_opportunity_event_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'organisation opportunity events are append-only';
end;
$$;

revoke all on function public.reject_organisation_opportunity_event_mutation() from public, anon, authenticated, service_role;

create trigger organisation_opportunity_events_append_only
before update or delete on public.organisation_opportunity_events
for each row execute function public.reject_organisation_opportunity_event_mutation();

create or replace function public.manage_organisation_opportunity(
  p_action text,
  p_organisation_id uuid,
  p_actor_user_id uuid,
  p_canonical_opportunity_id uuid,
  p_organisation_opportunity_id uuid default null,
  p_to_state text default null,
  p_tender_id uuid default null,
  p_classification jsonb default '{}'::jsonb,
  p_reason text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_row public.organisation_opportunities%rowtype;
  v_existing public.organisation_opportunities%rowtype;
  v_event_type text;
  v_rows integer;
  v_reason text := nullif(left(btrim(coalesce(p_reason, '')), 500), '');
  v_fit text;
  v_score numeric(5,2);
  v_version text;
  v_categories jsonb;
  v_terms jsonb;
  v_classification_reason text;
begin
  if p_action is null or p_action not in ('create', 'update_classification', 'transition') then
    raise exception 'unsupported lifecycle action' using errcode = '22023';
  end if;
  if p_organisation_id is null or p_actor_user_id is null then
    raise exception 'verified organisation and actor are required' using errcode = '22023';
  end if;
  if p_classification is null or jsonb_typeof(p_classification) <> 'object' then
    raise exception 'classification must be a JSON object' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.organisation_members m
    where m.organisation_id = p_organisation_id
      and m.user_id = p_actor_user_id
      and m.status = 'active'
  ) then
    raise exception 'active organisation membership required' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.organisations o
    where o.id = p_organisation_id and o.status = 'active'
  ) then
    raise exception 'active organisation required' using errcode = '42501';
  end if;

  if p_action = 'create' then
    if p_canonical_opportunity_id is null then
      raise exception 'canonical opportunity is required' using errcode = '22023';
    end if;
    v_fit := nullif(p_classification ->> 'fit_level', '');
    v_score := nullif(p_classification ->> 'relevance_score', '')::numeric;
    v_version := left(nullif(p_classification ->> 'classification_version', ''), 120);
    v_categories := coalesce(p_classification -> 'matched_categories', '[]'::jsonb);
    v_terms := coalesce(p_classification -> 'matched_terms', '[]'::jsonb);
    v_classification_reason := left(nullif(p_classification ->> 'classification_reason', ''), 1000);
    if v_fit is not null and v_fit not in ('direct', 'partner', 'peripheral') then
      raise exception 'invalid fit level' using errcode = '22023';
    end if;
    if v_score is not null and (v_score < 0 or v_score > 100) then
      raise exception 'invalid relevance score' using errcode = '22023';
    end if;
    if jsonb_typeof(v_categories) <> 'array' or jsonb_typeof(v_terms) <> 'array' then
      raise exception 'classification categories and terms must be arrays' using errcode = '22023';
    end if;
    insert into public.organisation_opportunities (
      organisation_id, canonical_opportunity_id, fit_level, relevance_score,
      classification_version, matched_categories, matched_terms, classification_reason
    ) values (
      p_organisation_id, p_canonical_opportunity_id, v_fit, v_score,
      v_version, v_categories, v_terms, v_classification_reason
    ) on conflict (organisation_id, canonical_opportunity_id) do nothing;
    get diagnostics v_rows = row_count;
    select * into strict v_row
    from public.organisation_opportunities
    where organisation_id = p_organisation_id
      and canonical_opportunity_id = p_canonical_opportunity_id;
    if v_rows = 1 then
      insert into public.organisation_opportunity_events (
        organisation_id, organisation_opportunity_id, event_type, actor_user_id,
        to_state, reason, details
      ) values (
        p_organisation_id, v_row.id, 'created', p_actor_user_id,
        v_row.state, v_reason, jsonb_build_object('canonical_opportunity_id', p_canonical_opportunity_id)
      );
    end if;
    return to_jsonb(v_row);
  end if;

  if p_organisation_opportunity_id is null then
    raise exception 'tenant opportunity ID is required' using errcode = '22023';
  end if;
  select * into v_existing
  from public.organisation_opportunities
  where id = p_organisation_opportunity_id
    and organisation_id = p_organisation_id
  for update;
  if not found then
    raise exception 'opportunity not found in active organisation' using errcode = 'P0002';
  end if;

  if p_action = 'update_classification' then
    v_fit := nullif(p_classification ->> 'fit_level', '');
    v_score := nullif(p_classification ->> 'relevance_score', '')::numeric;
    v_version := left(nullif(p_classification ->> 'classification_version', ''), 120);
    v_categories := coalesce(p_classification -> 'matched_categories', '[]'::jsonb);
    v_terms := coalesce(p_classification -> 'matched_terms', '[]'::jsonb);
    v_classification_reason := left(nullif(p_classification ->> 'classification_reason', ''), 1000);
    if v_fit is not null and v_fit not in ('direct', 'partner', 'peripheral') then
      raise exception 'invalid fit level' using errcode = '22023';
    end if;
    if v_score is not null and (v_score < 0 or v_score > 100) then
      raise exception 'invalid relevance score' using errcode = '22023';
    end if;
    if jsonb_typeof(v_categories) <> 'array' or jsonb_typeof(v_terms) <> 'array' then
      raise exception 'classification categories and terms must be arrays' using errcode = '22023';
    end if;
    update public.organisation_opportunities
    set fit_level = case when p_classification ? 'fit_level' then v_fit else v_existing.fit_level end,
        relevance_score = case when p_classification ? 'relevance_score' then v_score else v_existing.relevance_score end,
        classification_version = case when p_classification ? 'classification_version' then v_version else v_existing.classification_version end,
        matched_categories = case when p_classification ? 'matched_categories' then v_categories else v_existing.matched_categories end,
        matched_terms = case when p_classification ? 'matched_terms' then v_terms else v_existing.matched_terms end,
        classification_reason = case when p_classification ? 'classification_reason' then v_classification_reason else v_existing.classification_reason end,
        updated_at = now()
    where id = v_existing.id and organisation_id = p_organisation_id
    returning * into v_row;
    insert into public.organisation_opportunity_events (
      organisation_id, organisation_opportunity_id, event_type, actor_user_id,
      from_state, to_state, reason, details
    ) values (
      p_organisation_id, v_row.id, 'classification_updated', p_actor_user_id,
      v_existing.state, v_row.state, v_reason,
      jsonb_build_object(
        'changed_fields', to_jsonb(array(
          select changed.field_name
          from unnest(array[
            'fit_level', 'relevance_score', 'classification_version',
            'matched_categories', 'matched_terms', 'classification_reason'
          ]) as changed(field_name)
          where p_classification ? changed.field_name
          order by changed.field_name
        )),
        'before', jsonb_build_object(
          'fit_level', v_existing.fit_level,
          'relevance_score', v_existing.relevance_score,
          'classification_version', v_existing.classification_version,
          'matched_categories', v_existing.matched_categories,
          'matched_terms', v_existing.matched_terms,
          'classification_reason', v_existing.classification_reason
        ),
        'after', jsonb_build_object(
          'fit_level', v_row.fit_level,
          'relevance_score', v_row.relevance_score,
          'classification_version', v_row.classification_version,
          'matched_categories', v_row.matched_categories,
          'matched_terms', v_row.matched_terms,
          'classification_reason', v_row.classification_reason
        )
      )
    );
    return to_jsonb(v_row);
  end if;

  if p_to_state is null or p_to_state not in ('new', 'watching', 'qualifying', 'pursuing', 'dismissed', 'converted') then
    raise exception 'invalid target lifecycle state' using errcode = '22023';
  end if;
  if v_existing.state = 'converted' then
    raise exception 'converted opportunities are terminal' using errcode = '22023';
  end if;
  if v_existing.state = 'dismissed' and p_to_state <> 'new' then
    raise exception 'dismissed opportunities can only be restored to new' using errcode = '22023';
  end if;
  if v_existing.state <> 'dismissed' and not (
    (v_existing.state = 'new' and p_to_state in ('watching', 'qualifying', 'pursuing', 'dismissed'))
    or (v_existing.state = 'watching' and p_to_state in ('new', 'qualifying', 'pursuing', 'dismissed'))
    or (v_existing.state = 'qualifying' and p_to_state in ('watching', 'pursuing', 'dismissed'))
    or (v_existing.state = 'pursuing' and p_to_state in ('qualifying', 'watching', 'dismissed', 'converted'))
  ) then
    raise exception 'lifecycle transition is not permitted' using errcode = '22023';
  end if;
  if p_to_state = 'converted' then
    if p_tender_id is null then
      raise exception 'a same-organisation tender is required for conversion' using errcode = '22023';
    end if;
    if not exists (
      select 1 from public.app_records r
      where r.id = p_tender_id
        and r.table_name = 'tenders'
        and r.scope_type = 'organisation'
        and r.organisation_id = p_organisation_id
    ) then
      raise exception 'tender does not belong to the active organisation' using errcode = '42501';
    end if;
  elsif p_tender_id is not null then
    raise exception 'tender ID is only valid for conversion' using errcode = '22023';
  end if;
  if p_to_state = 'dismissed' and v_reason is null then
    raise exception 'a dismissal reason is required' using errcode = '22023';
  end if;

  update public.organisation_opportunities
  set state = p_to_state,
      dismissed_at = case when p_to_state = 'dismissed' then coalesce(dismissed_at, now()) else null end,
      converted_tender_id = case when p_to_state = 'converted' then p_tender_id else null end,
      updated_at = now()
  where id = v_existing.id and organisation_id = p_organisation_id
  returning * into v_row;

  v_event_type := case
    when p_to_state = 'dismissed' then 'dismissed'
    when v_existing.state = 'dismissed' and p_to_state = 'new' then 'restored'
    when p_to_state = 'converted' then 'converted'
    else 'state_changed'
  end;
  insert into public.organisation_opportunity_events (
    organisation_id, organisation_opportunity_id, event_type, actor_user_id,
    from_state, to_state, reason, details
  ) values (
    p_organisation_id, v_row.id, v_event_type, p_actor_user_id,
    v_existing.state, v_row.state, v_reason,
    case when p_to_state = 'converted'
      then jsonb_build_object('tender_id', p_tender_id)
      else '{}'::jsonb
    end
  );
  return to_jsonb(v_row);
end;
$$;

revoke all on function public.manage_organisation_opportunity(text, uuid, uuid, uuid, uuid, text, uuid, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.manage_organisation_opportunity(text, uuid, uuid, uuid, uuid, text, uuid, jsonb, text)
  to service_role;

commit;
