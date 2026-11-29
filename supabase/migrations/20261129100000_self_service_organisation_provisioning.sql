-- Self-service organisation provisioning.
-- Additive only: existing organisations and memberships are untouched.
begin;

alter table public.organisations
  add column if not exists country text,
  add column if not exists industry text,
  add column if not exists company_size text,
  add column if not exists website text;

-- Subscription ownership is per organisation, never per user. This foundation
-- records the initial free state without inventing prices, limits or billing.
create table if not exists public.organisation_subscriptions (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null unique references public.organisations(id) on delete cascade,
  plan_code text not null default 'free',
  status text not null default 'active',
  billing_provider text,
  provider_customer_id text,
  provider_subscription_id text,
  current_period_start timestamptz not null default now(),
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint organisation_subscriptions_plan_nonempty check (length(btrim(plan_code)) > 0),
  constraint organisation_subscriptions_status_check check (status in ('active', 'trialing', 'past_due', 'cancelled', 'suspended'))
);

insert into public.organisation_subscriptions (organisation_id, plan_code, status, current_period_start)
select id, 'free', 'active', created_at
from public.organisations
on conflict (organisation_id) do nothing;

alter table public.organisation_subscriptions enable row level security;
revoke all on table public.organisation_subscriptions from public, anon, authenticated;
grant select, insert, update, delete on table public.organisation_subscriptions to service_role;

create or replace function public.create_bidwatch_organisation(
  p_user_id uuid,
  p_name text,
  p_country text,
  p_industry text default null,
  p_company_size text default null,
  p_website text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_email text;
  v_confirmed_at timestamptz;
  v_display_name text;
  v_name text := btrim(coalesce(p_name, ''));
  v_country text := btrim(coalesce(p_country, ''));
  v_slug_base text;
  v_slug text;
  v_organisation_id uuid;
  v_owner_role_id uuid;
  v_profile_id uuid;
  v_profile jsonb;
  v_permissions jsonb := '[
    "bids.view","bids.create","bids.edit","bids.assign","bids.apply","bids.decline","bids.delete",
    "attachments.upload","attachments.delete","notifications.view","users.view","users.manage",
    "roles.view","roles.manage","categories.manage","settings.manage","audit.view",
    "kpis.view.overview","kpis.view.pipeline","kpis.view.deadlines","kpis.view.submissions",
    "kpis.view.workload","kpis.view.team","kpis.view.access","kpis.view.storage"
  ]'::jsonb;
begin
  if p_user_id is null then
    raise exception 'An authenticated user is required.';
  end if;
  if length(v_name) < 2 or length(v_name) > 120 then
    raise exception 'Organisation name must be between 2 and 120 characters.';
  end if;
  if length(v_country) < 2 or length(v_country) > 100 then
    raise exception 'Select a valid country.';
  end if;
  if p_industry is not null and length(btrim(p_industry)) > 100 then
    raise exception 'Industry is too long.';
  end if;
  if p_company_size is not null and p_company_size not in ('1', '2-10', '11-50', '51-200', '201-500', '501+') then
    raise exception 'Select a valid organisation size.';
  end if;
  if p_website is not null and length(btrim(p_website)) > 255 then
    raise exception 'Website address is too long.';
  end if;
  if p_website is not null and btrim(p_website) <> ''
    and btrim(p_website) !~* '^https?://[^[:space:]]+\.[^[:space:]]+$' then
    raise exception 'Enter a valid website URL beginning with http:// or https://.';
  end if;

  select lower(email), coalesce(email_confirmed_at, confirmed_at),
         coalesce(raw_user_meta_data->>'full_name', raw_user_meta_data->>'name')
    into v_email, v_confirmed_at, v_display_name
  from auth.users
  where id = p_user_id
  for update;

  if not found or v_email is null then
    raise exception 'The authenticated identity could not be verified.';
  end if;
  if v_confirmed_at is null then
    raise exception 'Verify your email address before creating an organisation.';
  end if;

  -- A user may own more than one organisation, so no one-membership restriction
  -- is applied here. The unique slug suffix avoids collisions without exposing
  -- user-controlled IDs or requiring a preflight race-prone lookup.
  v_slug_base := lower(regexp_replace(regexp_replace(v_name, '[^a-zA-Z0-9]+', '-', 'g'), '(^-|-$)', '', 'g'));
  if v_slug_base = '' then v_slug_base := 'workspace'; end if;
  v_slug := left(v_slug_base, 70) || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);

  insert into public.organisations (
    name, slug, status, created_by, country, industry, company_size, website
  ) values (
    v_name, v_slug, 'active', p_user_id, v_country,
    nullif(btrim(coalesce(p_industry, '')), ''),
    nullif(btrim(coalesce(p_company_size, '')), ''),
    nullif(btrim(coalesce(p_website, '')), '')
  ) returning id into v_organisation_id;

  insert into public.organisation_roles (
    organisation_id, key, name, description, permissions, is_system
  ) values (
    v_organisation_id, 'owner', 'Owner',
    'Full administrative control of this organisation.', v_permissions, true
  ) returning id into v_owner_role_id;

  insert into public.organisation_roles (
    organisation_id, key, name, description, permissions, is_system
  ) values
    (v_organisation_id, 'admin', 'Administrator', 'Manage day-to-day workspace access and configuration.',
      v_permissions - 'users.manage' - 'roles.manage' - 'settings.manage' - 'audit.view' - 'kpis.view.access' - 'kpis.view.storage', true),
    (v_organisation_id, 'bid_manager', 'Bid Manager', 'Manage bids, assignments and submission workflows.',
      '["bids.view","bids.create","bids.edit","bids.assign","bids.apply","bids.decline","attachments.upload","attachments.delete","notifications.view","kpis.view.overview","kpis.view.pipeline","kpis.view.deadlines","kpis.view.submissions","kpis.view.workload","kpis.view.team"]'::jsonb, true),
    (v_organisation_id, 'member', 'Member', 'Work with assigned bids and documents.',
      '["bids.view","bids.create","attachments.upload","notifications.view","kpis.view.overview","kpis.view.workload"]'::jsonb, true);

  -- Preserve an existing global profile. A mismatched email is treated as an
  -- identity conflict, never silently merged or overwritten.
  select id, record into v_profile_id, v_profile
  from public.app_records
  where table_name = 'users'
    and record->>'userId' = p_user_id::text
  order by created_at
  limit 1
  for update;

  if found then
    if lower(coalesce(v_profile->>'email', '')) <> v_email then
      raise exception 'The existing BidWatch profile does not match this verified Auth email.';
    end if;
  else
    insert into public.app_records (table_name, record, scope_type, organisation_id)
    values (
      'users',
      jsonb_build_object(
        'userId', p_user_id,
        'email', v_email,
        'name', coalesce(nullif(btrim(v_display_name), ''), split_part(v_email, '@', 1)),
        'active', true,
        'status', 'Active',
        'createdAt', now(),
        'updatedAt', now(),
        'onboardingCompleted', false
      ),
      'global',
      null
    )
    returning id into v_profile_id;
  end if;

  insert into public.organisation_members (
    organisation_id, user_id, role_id, status, joined_at
  ) values (
    v_organisation_id, p_user_id, v_owner_role_id, 'active', now()
  );

  insert into public.organisation_subscriptions (
    organisation_id, plan_code, status, current_period_start
  ) values (
    v_organisation_id, 'free', 'active', now()
  );

  insert into public.app_records (table_name, record, scope_type, organisation_id)
  values (
    'security_activity',
    jsonb_build_object(
      'actorId', p_user_id,
      'actorEmail', v_email,
      'actorName', coalesce(nullif(btrim(v_display_name), ''), split_part(v_email, '@', 1)),
      'action', 'organisation.created',
      'target', v_organisation_id::text,
      'detail', 'Self-service organisation created.',
      'createdAt', now()
    ),
    'organisation',
    v_organisation_id
  );

  return jsonb_build_object(
    'organisationId', v_organisation_id,
    'ownerRoleId', v_owner_role_id,
    'profileId', v_profile_id
  );
end;
$$;

revoke all on function public.create_bidwatch_organisation(uuid, text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.create_bidwatch_organisation(uuid, text, text, text, text, text)
  to service_role;

commit;
