-- 020_fix_anon_plans_select.sql
-- The plans select policy called public.is_platform_owner(), which is not executable by anon,
-- so the public registration form failed with 401 "permission denied for function is_platform_owner".
-- Split it: anon sees active plans only; authenticated keeps the owner bypass.

drop policy if exists subscription_plans_select_all on public.subscription_plans;
drop policy if exists subscription_plans_select_anon on public.subscription_plans;
drop policy if exists subscription_plans_select_auth on public.subscription_plans;

create policy subscription_plans_select_anon on public.subscription_plans
for select to anon
using (is_active = true);

create policy subscription_plans_select_auth on public.subscription_plans
for select to authenticated
using (is_active = true or public.is_platform_owner());
