-- Local-only integration test for the Phase 2C tenant lifecycle RPC.
-- Run with SUPABASE_DB_URL pointing to a disposable local Supabase database.
begin;

do $$
declare
  v_user_a uuid := gen_random_uuid();
  v_user_b uuid := gen_random_uuid();
  v_org_a uuid := gen_random_uuid();
  v_org_b uuid := gen_random_uuid();
  v_role_a uuid := gen_random_uuid();
  v_role_b uuid := gen_random_uuid();
  v_canonical uuid := gen_random_uuid();
  v_tender_a uuid := gen_random_uuid();
  v_tender_b uuid := gen_random_uuid();
  v_pursuit_a uuid;
  v_pursuit_b uuid;
  v_event_count integer;
begin
  if has_table_privilege('service_role', 'public.organisation_opportunity_events', 'TRUNCATE')
    or has_table_privilege('service_role', 'public.organisation_opportunity_events', 'UPDATE')
    or has_table_privilege('service_role', 'public.organisation_opportunity_events', 'DELETE') then
    raise exception 'service_role has destructive privileges on append-only audit events';
  end if;

  insert into auth.users (
    id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  ) values
    (v_user_a, 'authenticated', 'authenticated', v_user_a::text || '@phase2c.test', 'x', now(), '{}'::jsonb, '{}'::jsonb, now(), now()),
    (v_user_b, 'authenticated', 'authenticated', v_user_b::text || '@phase2c.test', 'x', now(), '{}'::jsonb, '{}'::jsonb, now(), now());

  insert into public.organisations (id, name, slug, status, created_by) values
    (v_org_a, 'Lifecycle Integration A', 'lifecycle-a-' || substr(v_org_a::text, 1, 8), 'active', v_user_a),
    (v_org_b, 'Lifecycle Integration B', 'lifecycle-b-' || substr(v_org_b::text, 1, 8), 'active', v_user_b);

  insert into public.organisation_roles (id, organisation_id, key, name, permissions, is_system) values
    (v_role_a, v_org_a, 'member', 'Member', '[]'::jsonb, true),
    (v_role_b, v_org_b, 'member', 'Member', '[]'::jsonb, true);

  insert into public.organisation_members (organisation_id, user_id, role_id, status, joined_at) values
    (v_org_a, v_user_a, v_role_a, 'active', now()),
    (v_org_b, v_user_b, v_role_b, 'active', now());

  insert into public.canonical_opportunities (id, canonical_key, title, lifecycle_status)
  values (v_canonical, 'phase2c-test-' || v_canonical::text, 'Lifecycle integration opportunity', 'open');

  insert into public.app_records (id, table_name, record, scope_type, organisation_id) values
    (v_tender_a, 'tenders', jsonb_build_object('title', 'Tenant A tender'), 'organisation', v_org_a),
    (v_tender_b, 'tenders', jsonb_build_object('title', 'Tenant B tender'), 'organisation', v_org_b);

  v_pursuit_a := (public.manage_organisation_opportunity(
    'create', v_org_a, v_user_a, v_canonical, null, null, null, '{}'::jsonb, null
  ) ->> 'id')::uuid;
  v_pursuit_b := (public.manage_organisation_opportunity(
    'create', v_org_b, v_user_b, v_canonical, null, null, null, '{}'::jsonb, null
  ) ->> 'id')::uuid;

  if v_pursuit_a = v_pursuit_b then
    raise exception 'tenant opportunity identities unexpectedly collided';
  end if;

  perform public.manage_organisation_opportunity(
    'transition', v_org_a, v_user_a, null, v_pursuit_a, 'pursuing', null, '{}'::jsonb, null
  );

  perform public.manage_organisation_opportunity(
    'update_classification', v_org_a, v_user_a, null, v_pursuit_a, null, null,
    '{"relevance_score": 88, "matched_terms": ["penetration testing"]}'::jsonb, 'local classifier update'
  );

  if (select state from public.organisation_opportunities where id = v_pursuit_a and organisation_id = v_org_a) <> 'pursuing' then
    raise exception 'classification update changed the manual lifecycle state';
  end if;

  if not exists (
    select 1 from public.organisation_opportunity_events
    where organisation_id = v_org_a
      and organisation_opportunity_id = v_pursuit_a
      and event_type = 'classification_updated'
      and details -> 'changed_fields' @> '["matched_terms"]'::jsonb
      and details -> 'before' -> 'matched_terms' = '[]'::jsonb
      and details -> 'after' -> 'matched_terms' @> '["penetration testing"]'::jsonb
  ) then
    raise exception 'classification audit event did not preserve before/after values';
  end if;

  begin
    perform public.manage_organisation_opportunity(
      'transition', v_org_b, v_user_b, null, v_pursuit_a, 'watching', null, '{}'::jsonb, null
    );
    raise exception 'cross-tenant pursuit update unexpectedly succeeded';
  exception when no_data_found then
    null;
  end;

  -- A pursuit must not convert to a tender owned by the other organisation.
  begin
    perform public.manage_organisation_opportunity(
      'transition', v_org_a, v_user_a, null, v_pursuit_a, 'converted', v_tender_b, '{}'::jsonb, null
    );
    raise exception 'cross-tenant tender conversion unexpectedly succeeded';
  exception when insufficient_privilege then
    null;
  end;

  perform public.manage_organisation_opportunity(
    'transition', v_org_a, v_user_a, null, v_pursuit_a, 'converted', v_tender_a, '{}'::jsonb, 'Awarded and recorded'
  );

  begin
    perform public.manage_organisation_opportunity(
      'transition', v_org_a, v_user_a, null, v_pursuit_a, 'pursuing', null, '{}'::jsonb, null
    );
    raise exception 'converted opportunity was not terminal';
  exception when invalid_parameter_value then
    null;
  end;

  perform public.manage_organisation_opportunity(
    'transition', v_org_b, v_user_b, null, v_pursuit_b, 'dismissed', null, '{}'::jsonb, 'Not a fit'
  );
  perform public.manage_organisation_opportunity(
    'transition', v_org_b, v_user_b, null, v_pursuit_b, 'new', null, '{}'::jsonb, 'Explicitly restored'
  );

  if (select state from public.organisation_opportunities where id = v_pursuit_b and organisation_id = v_org_b) <> 'new'
    or (select dismissed_at from public.organisation_opportunities where id = v_pursuit_b and organisation_id = v_org_b) is not null then
    raise exception 'restore did not return the pursuit to new and clear dismissed_at';
  end if;

  select count(*) into v_event_count
  from public.organisation_opportunity_events
  where organisation_id = v_org_a
    and organisation_opportunity_id = v_pursuit_a;
  if v_event_count <> 4 then
    raise exception 'tenant A expected 4 audit events, found %', v_event_count;
  end if;

  if exists (
    select 1 from public.organisation_opportunity_events
    where organisation_id = v_org_a
      and organisation_opportunity_id = v_pursuit_b
  ) then
    raise exception 'tenant A can see tenant B audit events';
  end if;

  begin
    update public.organisation_opportunity_events
    set reason = 'tampered'
    where organisation_id = v_org_a
      and organisation_opportunity_id = v_pursuit_a;
    raise exception 'audit event update unexpectedly succeeded';
  exception when raise_exception then
    if sqlerrm = 'audit event update unexpectedly succeeded' then
      raise;
    end if;
  end;
end;
$$;

rollback;
