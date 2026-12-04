-- 021_allow_owner_issued_hr_invitations.sql
-- Fix: review_company_registration() provisions a new company's first admin by inserting a
-- company_invitations row with role 'hr', but company_invitations_role_check only allowed
-- ('employee','manager','accountant'), so every approval failed.
--
-- Allow 'hr' at the table level, but keep HR users from issuing 'hr' invitations through the
-- API: only SECURITY DEFINER code (the platform owner's approval RPC) can create them.

alter table public.company_invitations
  drop constraint if exists company_invitations_role_check;

alter table public.company_invitations
  add constraint company_invitations_role_check
  check (role in ('employee', 'manager', 'accountant', 'hr'));

drop policy if exists invitations_manage_hr on public.company_invitations;
create policy invitations_manage_hr on public.company_invitations
for all to authenticated
using (
  company_id = public.current_company_id()
  and public.current_app_role() = 'hr'
)
with check (
  company_id = public.current_company_id()
  and public.current_app_role() = 'hr'
  and role <> 'hr'
);

-- Carry the invitation's branch onto the new profile when it is claimed.
create or replace function public.claim_my_invitation()
returns boolean
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_inv public.company_invitations%rowtype;
begin
  if v_uid is null then return false; end if;
  if exists (select 1 from public.profiles where id = v_uid) then return true; end if;

  select email into v_email
  from auth.users
  where id = v_uid and email_confirmed_at is not null;

  if v_email is null then return false; end if;

  select * into v_inv
  from public.company_invitations
  where lower(email) = lower(v_email)
    and accepted_at is null
  order by created_at desc
  limit 1
  for update;

  if v_inv.id is null then return false; end if;

  insert into public.profiles(id, company_id, branch_id, role, full_name, email, locale)
  values(v_uid, v_inv.company_id, v_inv.branch_id, v_inv.role, v_inv.full_name, lower(v_email), 'ar');

  if v_inv.employee_id is not null then
    update public.employees
    set profile_id = v_uid
    where id = v_inv.employee_id
      and company_id = v_inv.company_id
      and profile_id is null;
  end if;

  update public.company_invitations
  set accepted_at = now()
  where id = v_inv.id;

  return true;
end;
$$;

revoke all on function public.claim_my_invitation() from public, anon;
grant execute on function public.claim_my_invitation() to authenticated;
