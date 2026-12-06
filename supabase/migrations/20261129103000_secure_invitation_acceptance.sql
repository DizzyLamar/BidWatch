-- Explicit, single-use acceptance of a pending organisation membership.
-- The membership is bound to the Auth user created for the invited email.
begin;

create or replace function public.accept_bidwatch_invitation(
  p_user_id uuid,
  p_membership_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_email text;
  v_confirmed_at timestamptz;
  v_profile_email text;
  v_membership public.organisation_members%rowtype;
  v_organisation public.organisations%rowtype;
begin
  if p_user_id is null or p_membership_id is null then
    raise exception 'A verified user and invitation are required.';
  end if;

  select lower(email), coalesce(email_confirmed_at, confirmed_at)
    into v_email, v_confirmed_at
  from auth.users
  where id = p_user_id
  for update;

  if not found or v_email is null or v_confirmed_at is null then
    raise exception 'Verify the invited email address before accepting this invitation.';
  end if;

  select lower(record->>'email')
    into v_profile_email
  from public.app_records
  where table_name = 'users'
    and scope_type = 'global'
    and record->>'userId' = p_user_id::text
  order by created_at
  limit 1
  for update;

  if not found or v_profile_email is distinct from v_email then
    raise exception 'The verified account does not match the invited BidWatch identity.';
  end if;

  select * into v_membership
  from public.organisation_members
  where id = p_membership_id
    and user_id = p_user_id
    and status = 'invited'
  for update;

  if not found then
    raise exception 'This invitation is invalid or has already been used.';
  end if;
  if v_membership.created_at < now() - interval '7 days' then
    raise exception 'This invitation has expired. Ask the organisation administrator to send a new invitation.';
  end if;

  select * into v_organisation
  from public.organisations
  where id = v_membership.organisation_id
    and status = 'active'
  for update;

  if not found then
    raise exception 'This organisation is not available.';
  end if;

  update public.organisation_members
  set status = 'active', joined_at = now(), updated_at = now()
  where id = v_membership.id and user_id = p_user_id and status = 'invited';

  insert into public.app_records (table_name, record, scope_type, organisation_id)
  values (
    'security_activity',
    jsonb_build_object(
      'actorId', p_user_id,
      'actorEmail', v_email,
      'action', 'member.invitation_accepted',
      'target', v_membership.organisation_id::text,
      'detail', 'Verified account explicitly accepted an organisation invitation.',
      'createdAt', now()
    ),
    'organisation',
    v_membership.organisation_id
  );

  return jsonb_build_object('organisationId', v_membership.organisation_id);
end;
$$;

revoke all on function public.accept_bidwatch_invitation(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.accept_bidwatch_invitation(uuid, uuid)
  to service_role;

commit;
