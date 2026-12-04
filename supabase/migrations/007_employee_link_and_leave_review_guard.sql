-- 007_employee_link_and_leave_review_guard.sql
-- Applied to the linked Supabase project as employee_account_link_and_leave_review_guard.

create or replace function public.claim_my_invitation()
returns boolean language plpgsql security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_uid uuid:=auth.uid(); v_email text; v_inv public.company_invitations%rowtype;
  v_employee_code text;
begin
  if v_uid is null then return false; end if;
  if exists(select 1 from public.profiles where id=v_uid) then return true; end if;
  select email into v_email from auth.users
  where id=v_uid and email_confirmed_at is not null;
  if v_email is null then return false; end if;
  select * into v_inv from public.company_invitations
  where lower(email)=lower(v_email) and accepted_at is null
  order by created_at desc limit 1 for update;
  if v_inv.id is null then return false; end if;
  insert into public.profiles(id,company_id,role,full_name,email,locale)
  values(v_uid,v_inv.company_id,v_inv.role,v_inv.full_name,lower(v_email),'ar');
  v_employee_code:='AUTO-'||upper(substr(replace(v_uid::text,'-',''),1,8));
  insert into public.employees(company_id,profile_id,employee_code,full_name,job_title)
  values(v_inv.company_id,v_uid,v_employee_code,v_inv.full_name,
    case v_inv.role when 'manager' then 'Manager' when 'accountant' then 'Accountant' else 'Employee' end);
  update public.company_invitations set accepted_at=now() where id=v_inv.id;
  return true;
end;
$$;
revoke all on function public.claim_my_invitation() from public,anon;
grant execute on function public.claim_my_invitation() to authenticated;

drop policy if exists profiles_update_hr on public.profiles;
create policy profiles_update_hr on public.profiles
for update to authenticated
using (company_id=public.current_company_id() and public.current_app_role()='hr' and id<>auth.uid())
with check (company_id=public.current_company_id() and role in ('employee','manager','accountant'));

create or replace function public.prevent_profile_privilege_escalation()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if new.company_id is distinct from old.company_id then raise exception 'Changing company is not allowed.'; end if;
  if auth.uid() is not null then
    if old.id=auth.uid() and new.role is distinct from old.role then raise exception 'Users cannot change their own role.'; end if;
    if public.current_app_role()<>'hr' and new.role is distinct from old.role then raise exception 'Role changes require HR permission.'; end if;
    if public.current_app_role()='hr' and new.role='hr' and old.role<>'hr' then raise exception 'HR cannot grant the HR role.'; end if;
  end if;
  return new;
end;
$$;

create or replace function public.prevent_leave_self_review()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_employee_profile uuid;
begin
  if new.status is distinct from old.status then
    select profile_id into v_employee_profile from public.employees
    where id=old.employee_id and company_id=old.company_id;
    if v_employee_profile is not null and v_employee_profile=auth.uid() then
      raise exception 'You cannot review your own leave request.';
    end if;
    if new.reviewed_by is distinct from auth.uid() then raise exception 'Reviewer must be the signed-in user.'; end if;
    if new.status='pending' then raise exception 'Review status cannot be reset to pending.'; end if;
  end if;
  return new;
end;
$$;

drop trigger if exists prevent_leave_self_review_trigger on public.leave_requests;
create trigger prevent_leave_self_review_trigger
before update on public.leave_requests
for each row execute function public.prevent_leave_self_review();

revoke all on function public.prevent_profile_privilege_escalation() from public,anon,authenticated;
revoke all on function public.prevent_leave_self_review() from public,anon,authenticated;
