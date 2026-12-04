-- 002_single_company_security.sql
-- Single-company strict security: removes public company/HR registration,
-- adds SQL-only first HR bootstrap, and adds HR-controlled invitations.

-- 1. Remove public/self-insert policies on companies and profiles
drop policy if exists "companies_insert_onboarding" on public.companies;
drop policy if exists "profiles_insert_self" on public.profiles;

-- 2. Invitations table (managed strictly by HR)
create table if not exists public.company_invitations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  email text not null,
  full_name text not null check (char_length(trim(full_name)) >= 2),
  role public.app_role not null check (role in ('employee', 'manager', 'accountant')),
  invited_by uuid references public.profiles(id) on delete set null,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (company_id, email)
);

alter table public.company_invitations enable row level security;

create policy "invitations_manage_hr" on public.company_invitations
  for all to authenticated
  using (company_id = public.current_company_id() and public.current_app_role() = 'hr')
  with check (company_id = public.current_company_id() and public.current_app_role() = 'hr');

-- 3. SQL-only administrative bootstrap for the SINGLE company and FIRST HR user.
-- Revoked from PUBLIC, anon, and authenticated so it CANNOT be called from the browser/API.
create or replace function public.bootstrap_first_hr(
  p_admin_email text,
  p_full_name text,
  p_company_name text,
  p_company_code text
)
returns uuid
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_user_id uuid;
  v_company_id uuid;
begin
  if exists (select 1 from public.companies) then
    raise exception 'Single company already exists. Bootstrap is permanently locked.';
  end if;

  select id into v_user_id
  from auth.users
  where lower(email) = lower(trim(p_admin_email))
  limit 1;

  if v_user_id is null then
    raise exception 'Auth user with email % not found. Create user in Authentication -> Users first.', p_admin_email;
  end if;

  insert into public.companies (name, code)
  values (trim(p_company_name), upper(trim(p_company_code)))
  returning id into v_company_id;

  insert into public.profiles (id, company_id, role, full_name, email, locale)
  values (v_user_id, v_company_id, 'hr', trim(p_full_name), lower(trim(p_admin_email)), 'ar');

  return v_company_id;
end;
$$;

revoke all on function public.bootstrap_first_hr(text, text, text, text) from public, anon, authenticated;

-- 4. Claim HR-issued invitation on first login (cannot ever grant 'hr' role)
create or replace function public.claim_my_invitation()
returns boolean
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_uid uuid;
  v_email text;
  v_inv public.company_invitations%rowtype;
begin
  v_uid := auth.uid();
  if v_uid is null then
    return false;
  end if;

  if exists (select 1 from public.profiles where id = v_uid) then
    return true;
  end if;

  select email into v_email from auth.users where id = v_uid;
  if v_email is null then
    return false;
  end if;

  select * into v_inv
  from public.company_invitations
  where lower(email) = lower(v_email)
    and accepted_at is null
  order by created_at desc
  limit 1;

  if v_inv.id is null then
    return false;
  end if;

  insert into public.profiles (id, company_id, role, full_name, email, locale)
  values (v_uid, v_inv.company_id, v_inv.role, v_inv.full_name, lower(v_email), 'ar');

  update public.company_invitations
  set accepted_at = now()
  where id = v_inv.id;

  return true;
end;
$$;

revoke all on function public.claim_my_invitation() from public, anon;
grant execute on function public.claim_my_invitation() to authenticated;
