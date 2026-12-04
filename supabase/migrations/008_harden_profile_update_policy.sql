-- 008_harden_profile_update_policy.sql
-- Remove the permissive legacy policy that OR-combined with the restricted HR policy.
-- Users may update their own profile; HR may update other users in the same company.
-- The privilege-escalation trigger additionally prevents self-role changes and HR grants of HR.
drop policy if exists profiles_update_hr on public.profiles;
drop policy if exists profiles_update_self_or_hr on public.profiles;

create policy profiles_update_self_or_hr on public.profiles
for update to authenticated
using (
  id = (select auth.uid())
  or (
    company_id = (select public.current_company_id())
    and (select public.current_app_role()) = 'hr'
    and id <> (select auth.uid())
  )
)
with check (
  company_id = (select public.current_company_id())
  and (
    id = (select auth.uid())
    or (
      (select public.current_app_role()) = 'hr'
      and role in ('employee','manager','accountant')
    )
  )
);
