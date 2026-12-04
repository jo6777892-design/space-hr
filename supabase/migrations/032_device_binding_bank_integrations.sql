-- 032: one trusted phone per account (changes need manager approval), employee bank details
--      for salary transfers, external system integrations (Odoo / webhook), password-reset throttle.

-- ============================================================ 1. Device binding
create table if not exists public.user_devices (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  device_id text not null check (char_length(device_id) between 16 and 100),
  device_label text check (device_label is null or char_length(device_label) <= 200),
  status text not null check (status in ('active', 'pending', 'rejected', 'revoked')),
  requested_at timestamptz not null default now(),
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  last_seen_at timestamptz not null default now(),
  unique (profile_id, device_id)
);
create unique index if not exists user_devices_one_active on public.user_devices (profile_id) where status = 'active';
create index if not exists user_devices_company_idx on public.user_devices (company_id, status);

create table if not exists public.trusted_sessions (
  session_id uuid primary key,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  device_id text not null,
  created_at timestamptz not null default now()
);
create index if not exists trusted_sessions_profile_idx on public.trusted_sessions (profile_id);

alter table public.user_devices enable row level security;
alter table public.trusted_sessions enable row level security;
revoke all on public.user_devices, public.trusted_sessions from anon, authenticated;
grant select on public.user_devices to authenticated;

drop policy if exists user_devices_select on public.user_devices;
create policy user_devices_select on public.user_devices
  for select to authenticated using (
    company_id = public.current_company_id()
    and (profile_id = auth.uid()
         or public.current_app_role() = 'hr'
         or (public.current_app_role() = 'manager'
             and exists (select 1 from public.profiles p left join public.employees e on e.profile_id = p.id
                         where p.id = user_devices.profile_id and p.role in ('employee', 'cashier')
                           and (public.current_branch_id() is null or coalesce(e.branch_id, p.branch_id) is null
                                or coalesce(e.branch_id, p.branch_id) = public.current_branch_id()))))
  );

-- Which accounts are tied to one phone: everyone except the company owner (hr) and the platform owner.
create or replace function public.device_binding_required(p_profile uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.profiles p join public.companies c on c.id = p.company_id
    where p.id = p_profile and p.role in ('employee', 'cashier', 'manager', 'accountant')
      and not coalesce(c.is_platform_owner_company, false)
  );
$$;
revoke all on function public.device_binding_required(uuid) from public, anon, authenticated;

create or replace function public.current_session_id()
returns uuid
language sql stable set search_path = public, pg_temp as $$
  select nullif(auth.jwt() ->> 'session_id', '')::uuid;
$$;
revoke all on function public.current_session_id() from public, anon;
grant execute on function public.current_session_id() to authenticated;

-- Can p_target's device requests be answered by the caller?
create or replace function public.can_review_device_of(p_target uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select p_target <> auth.uid() and exists (
    select 1 from public.profiles p left join public.employees e on e.profile_id = p.id
    where p.id = p_target and p.company_id = public.current_company_id()
      and (public.current_app_role() = 'hr'
           or (public.current_app_role() = 'manager' and p.role in ('employee', 'cashier')
               and (public.current_branch_id() is null or coalesce(e.branch_id, p.branch_id) is null
                    or coalesce(e.branch_id, p.branch_id) = public.current_branch_id())))
  );
$$;
revoke all on function public.can_review_device_of(uuid) from public, anon, authenticated;

create or replace function public.device_reviewers(p_target uuid)
returns uuid[]
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(array_agg(distinct r.id), '{}')
  from public.profiles t
  left join public.employees te on te.profile_id = t.id
  join public.profiles r on r.company_id = t.company_id and r.id <> t.id
  left join public.employees re on re.profile_id = r.id
  where t.id = p_target
    and (r.role = 'hr'
         or (r.role = 'manager' and t.role in ('employee', 'cashier')
             and (coalesce(re.branch_id, r.branch_id) is null or coalesce(te.branch_id, t.branch_id) is null
                  or coalesce(re.branch_id, r.branch_id) = coalesce(te.branch_id, t.branch_id))));
$$;
revoke all on function public.device_reviewers(uuid) from public, anon, authenticated;

-- Called by the app right after sign-in and on every start.
-- Returns 'exempt' | 'ok' | 'pending' | 'rejected'.
create or replace function public.register_device(p_device_id text, p_label text default null)
returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid(); v_company uuid; v_name text; v_sid uuid := public.current_session_id();
  v_active public.user_devices; v_row public.user_devices; v_label text := left(nullif(trim(coalesce(p_label, '')), ''), 200);
begin
  if v_uid is null then raise exception 'Not signed in.'; end if;
  if p_device_id is null or char_length(p_device_id) not between 16 and 100 then raise exception 'Invalid device id.'; end if;
  if not public.device_binding_required(v_uid) then return 'exempt'; end if;
  select company_id, full_name into v_company, v_name from public.profiles where id = v_uid;

  select * into v_active from public.user_devices where profile_id = v_uid and status = 'active' for update;
  if not found then
    insert into public.user_devices (company_id, profile_id, device_id, device_label, status, reviewed_at)
    values (v_company, v_uid, p_device_id, v_label, 'active', now())
    on conflict (profile_id, device_id) do update set status = 'active', device_label = excluded.device_label,
      reviewed_at = now(), last_seen_at = now();
    if v_sid is not null then
      insert into public.trusted_sessions (session_id, profile_id, device_id) values (v_sid, v_uid, p_device_id)
      on conflict (session_id) do update set device_id = excluded.device_id, profile_id = excluded.profile_id;
    end if;
    return 'ok';
  end if;

  if v_active.device_id = p_device_id then
    update public.user_devices set last_seen_at = now(), device_label = coalesce(v_label, device_label) where id = v_active.id;
    if v_sid is not null then
      insert into public.trusted_sessions (session_id, profile_id, device_id) values (v_sid, v_uid, p_device_id)
      on conflict (session_id) do update set device_id = excluded.device_id, profile_id = excluded.profile_id;
    end if;
    return 'ok';
  end if;

  -- A different phone: needs approval.
  select * into v_row from public.user_devices where profile_id = v_uid and device_id = p_device_id;
  if found and v_row.status = 'pending' then
    update public.user_devices set last_seen_at = now() where id = v_row.id;
    return 'pending';
  end if;
  if found and v_row.status = 'rejected' and v_row.reviewed_at > now() - interval '10 minutes' then
    return 'rejected';
  end if;

  insert into public.user_devices (company_id, profile_id, device_id, device_label, status, requested_at, reviewed_by, reviewed_at)
  values (v_company, v_uid, p_device_id, v_label, 'pending', now(), null, null)
  on conflict (profile_id, device_id) do update
    set status = 'pending', requested_at = now(), reviewed_by = null, reviewed_at = null,
        device_label = excluded.device_label, last_seen_at = now();

  perform public.notify_profiles(v_company, public.device_reviewers(v_uid),
    'طلب تسجيل دخول من جهاز جديد: ' || v_name,
    v_name || ' يحاول الدخول من جهاز آخر' || coalesce(' (' || v_label || ')', '')
    || '. الحساب مربوط بجهاز واحد، ولن يعمل الجهاز الجديد إلا بعد موافقتك من صفحة الموظفين.');
  return 'pending';
end $$;
revoke all on function public.register_device(text, text) from public, anon;
grant execute on function public.register_device(text, text) to authenticated;

create or replace function public.review_device_request(p_id uuid, p_decision text)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v public.user_devices;
begin
  if p_decision not in ('approved', 'rejected') then raise exception 'Invalid decision.'; end if;
  select * into v from public.user_devices where id = p_id and company_id = public.current_company_id() for update;
  if not found then raise exception 'Request not found.'; end if;
  if not public.can_review_device_of(v.profile_id) then raise exception 'Not allowed.'; end if;
  if v.status <> 'pending' then raise exception 'This request is no longer pending.'; end if;

  if p_decision = 'approved' then
    update public.user_devices set status = 'revoked', reviewed_by = auth.uid(), reviewed_at = now()
    where profile_id = v.profile_id and status = 'active';
    delete from public.trusted_sessions where profile_id = v.profile_id;
    update public.user_devices set status = 'active', reviewed_by = auth.uid(), reviewed_at = now() where id = v.id;
  else
    update public.user_devices set status = 'rejected', reviewed_by = auth.uid(), reviewed_at = now() where id = v.id;
  end if;

  perform public.notify_profiles(v.company_id, array[v.profile_id],
    case when p_decision = 'approved' then 'تمت الموافقة على جهازك الجديد' else 'تم رفض الدخول من الجهاز الجديد' end,
    case when p_decision = 'approved'
         then 'أصبح الجهاز الجديد هو الجهاز المعتمد لحسابك، وتم إيقاف الجهاز القديم.'
         else 'استمر في استخدام جهازك المعتمد، أو تواصل مع مديرك.' end);
  perform public.write_audit_log('device_' || p_decision, 'user_device', v.id::text,
    jsonb_build_object('profile_id', v.profile_id, 'device_label', v.device_label), v.company_id);
end $$;
revoke all on function public.review_device_request(uuid, text) from public, anon;
grant execute on function public.review_device_request(uuid, text) to authenticated;

-- Unbind a lost / replaced phone: the next phone the person signs in on becomes the trusted one.
create or replace function public.reset_user_device(p_profile uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.can_review_device_of(p_profile) then raise exception 'Not allowed.'; end if;
  update public.user_devices set status = 'revoked', reviewed_by = auth.uid(), reviewed_at = now()
  where profile_id = p_profile and status in ('active', 'pending');
  delete from public.trusted_sessions where profile_id = p_profile;
  perform public.write_audit_log('device_reset', 'profile', p_profile::text, '{}'::jsonb, null);
end $$;
revoke all on function public.reset_user_device(uuid) from public, anon;
grant execute on function public.reset_user_device(uuid) to authenticated;

create or replace function public.assert_trusted_device()
returns void
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null or not public.device_binding_required(v_uid) then return; end if;
  if not exists (
    select 1 from public.trusted_sessions s
    join public.user_devices d on d.profile_id = s.profile_id and d.device_id = s.device_id and d.status = 'active'
    where s.session_id = public.current_session_id() and s.profile_id = v_uid
  ) then
    raise exception 'This device is not approved for your account. Use your registered phone or ask your manager to approve this one.';
  end if;
end $$;
revoke all on function public.assert_trusted_device() from public, anon, authenticated;

-- Attendance only from the trusted phone.
do $$
declare v_def text;
begin
  v_def := pg_get_functiondef('public.employee_check_in(double precision,double precision,text)'::regprocedure);
  if position('assert_trusted_device' in v_def) = 0 then
    execute regexp_replace(v_def, 'v_employee_id := public\.current_employee_id\(\);',
                           'v_employee_id := public.current_employee_id(); perform public.assert_trusted_device();');
  end if;
  v_def := pg_get_functiondef('public.employee_check_out(double precision,double precision)'::regprocedure);
  if position('assert_trusted_device' in v_def) = 0 then
    execute regexp_replace(v_def, 'v_employee_id := public\.current_employee_id\(\);',
                           'v_employee_id := public.current_employee_id(); perform public.assert_trusted_device();');
  end if;
end $$;

-- ============================================================ 2. Bank accounts for salary transfer
create table if not exists public.employee_bank_accounts (
  employee_id uuid primary key references public.employees(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  payment_method text not null default 'bank' check (payment_method in ('bank', 'wallet', 'instapay', 'cash')),
  bank_name text check (bank_name is null or char_length(bank_name) <= 120),
  account_holder text check (account_holder is null or char_length(account_holder) <= 150),
  account_number text check (account_number is null or account_number ~ '^[A-Za-z0-9-]{4,34}$'),
  iban text check (iban is null or iban ~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{10,30}$'),
  swift_code text check (swift_code is null or swift_code ~ '^[A-Z0-9]{8}([A-Z0-9]{3})?$'),
  wallet_number text check (wallet_number is null or wallet_number ~ '^[+0-9@._a-zA-Z-]{4,60}$'),
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.employee_bank_accounts enable row level security;
revoke all on public.employee_bank_accounts from anon, authenticated;
grant select on public.employee_bank_accounts to authenticated;
drop policy if exists employee_bank_accounts_select on public.employee_bank_accounts;
create policy employee_bank_accounts_select on public.employee_bank_accounts
  for select to authenticated using (
    company_id = public.current_company_id()
    and (public.current_app_role() in ('hr', 'accountant') or employee_id = public.current_employee_id())
  );

create or replace function public.set_employee_bank_account(
  p_employee uuid, p_method text, p_bank_name text default null, p_holder text default null,
  p_account_number text default null, p_iban text default null, p_swift text default null, p_wallet text default null)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_company uuid := public.current_company_id();
  v_iban text := nullif(upper(regexp_replace(coalesce(p_iban, ''), '\s', '', 'g')), '');
  v_acc text := nullif(regexp_replace(coalesce(p_account_number, ''), '\s', '', 'g'), '');
  v_swift text := nullif(upper(trim(coalesce(p_swift, ''))), '');
  v_wallet text := nullif(regexp_replace(coalesce(p_wallet, ''), '\s', '', 'g'), '');
begin
  if v_company is null or public.current_app_role() not in ('hr', 'accountant') then raise exception 'Not allowed.'; end if;
  if not exists (select 1 from public.employees where id = p_employee and company_id = v_company) then raise exception 'Employee not found.'; end if;
  if p_method not in ('bank', 'wallet', 'instapay', 'cash') then raise exception 'Invalid payment method.'; end if;
  if p_method = 'bank' and v_acc is null and v_iban is null then raise exception 'Enter the account number or IBAN.'; end if;
  if p_method in ('wallet', 'instapay') and v_wallet is null then raise exception 'Enter the wallet number or InstaPay address.'; end if;

  insert into public.employee_bank_accounts (employee_id, company_id, payment_method, bank_name, account_holder,
    account_number, iban, swift_code, wallet_number, updated_by, updated_at)
  values (p_employee, v_company, p_method, nullif(trim(coalesce(p_bank_name, '')), ''), nullif(trim(coalesce(p_holder, '')), ''),
    v_acc, v_iban, v_swift, v_wallet, auth.uid(), now())
  on conflict (employee_id) do update set
    payment_method = excluded.payment_method, bank_name = excluded.bank_name, account_holder = excluded.account_holder,
    account_number = excluded.account_number, iban = excluded.iban, swift_code = excluded.swift_code,
    wallet_number = excluded.wallet_number, updated_by = excluded.updated_by, updated_at = now();
  perform public.write_audit_log('bank_account_updated', 'employee', p_employee::text,
    jsonb_build_object('method', p_method), v_company);
end $$;
revoke all on function public.set_employee_bank_account(uuid, text, text, text, text, text, text, text) from public, anon;
grant execute on function public.set_employee_bank_account(uuid, text, text, text, text, text, text, text) to authenticated;

-- Transfer sheet for a saved payroll run (to upload to the bank / wallet provider).
create or replace function public.get_salary_transfer_sheet(p_year integer, p_month integer)
returns table (employee_id uuid, employee_code text, full_name text, payment_method text, bank_name text,
               account_holder text, account_number text, iban text, swift_code text, wallet_number text,
               net_salary numeric, run_status text)
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_company uuid := public.current_company_id(); v_run public.payroll_runs;
begin
  if v_company is null or public.current_app_role() not in ('hr', 'accountant') then raise exception 'Not allowed.'; end if;
  select * into v_run from public.payroll_runs where company_id = v_company and period_year = p_year and period_month = p_month;
  if not found then raise exception 'Save the payroll run for this month first.'; end if;
  perform public.write_audit_log('salary_transfer_sheet', 'payroll_run', v_run.id::text, '{}'::jsonb, v_company);
  return query
    select e.id, e.employee_code, e.full_name, coalesce(b.payment_method, 'cash'), b.bank_name,
           coalesce(b.account_holder, e.full_name), b.account_number, b.iban, b.swift_code, b.wallet_number,
           pi.net_salary, v_run.status::text
    from public.payroll_items pi
    join public.employees e on e.id = pi.employee_id
    left join public.employee_bank_accounts b on b.employee_id = e.id
    where pi.payroll_run_id = v_run.id
    order by e.full_name;
end $$;
revoke all on function public.get_salary_transfer_sheet(integer, integer) from public, anon;
grant execute on function public.get_salary_transfer_sheet(integer, integer) to authenticated;

-- ============================================================ 3. Integrations (Odoo / any system via webhook)
create table if not exists public.integrations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  provider text not null check (provider in ('odoo', 'webhook')),
  name text not null check (char_length(trim(name)) between 2 and 80),
  base_url text not null check (base_url ~ '^https://[^\s/$.?#].[^\s]*$' and char_length(base_url) <= 300),
  odoo_database text check (odoo_database is null or char_length(odoo_database) <= 120),
  username text check (username is null or char_length(username) <= 150),
  secret text check (secret is null or char_length(secret) <= 500),
  settings jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  last_sync_at timestamptz,
  last_status text,
  last_message text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.integration_runs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  integration_id uuid not null references public.integrations(id) on delete cascade,
  action text not null,
  status text not null check (status in ('success', 'error')),
  message text,
  details jsonb not null default '{}'::jsonb,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists integration_runs_idx on public.integration_runs (integration_id, created_at desc);

alter table public.integrations enable row level security;
alter table public.integration_runs enable row level security;
revoke all on public.integrations, public.integration_runs from anon, authenticated;
-- The secret (API key / signing key) is never readable from the browser.
grant select (id, company_id, provider, name, base_url, odoo_database, username, settings, is_active,
              last_sync_at, last_status, last_message, created_by, created_at, updated_at)
  on public.integrations to authenticated;
grant select on public.integration_runs to authenticated;
drop policy if exists integrations_select on public.integrations;
create policy integrations_select on public.integrations
  for select to authenticated using (company_id = public.current_company_id() and public.current_app_role() in ('hr', 'accountant'));
drop policy if exists integration_runs_select on public.integration_runs;
create policy integration_runs_select on public.integration_runs
  for select to authenticated using (company_id = public.current_company_id() and public.current_app_role() in ('hr', 'accountant'));

create or replace function public.save_integration(
  p_id uuid, p_provider text, p_name text, p_base_url text, p_odoo_database text default null,
  p_username text default null, p_secret text default null, p_settings jsonb default '{}'::jsonb, p_is_active boolean default true)
returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_company uuid := public.current_company_id(); v_id uuid; v_url text := rtrim(trim(coalesce(p_base_url, '')), '/');
  v_host text;
begin
  if v_company is null or public.current_app_role() not in ('hr', 'accountant') then raise exception 'Not allowed.'; end if;
  if p_provider not in ('odoo', 'webhook') then raise exception 'Invalid provider.'; end if;
  if v_url !~ '^https://' then raise exception 'The address must start with https://'; end if;
  v_host := lower(split_part(split_part(substr(v_url, 9), '/', 1), ':', 1));
  if v_host ~ '^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2[0-9]|3[01])\.|0\.|\[)' or v_host like '%.internal'
     or v_host like '%.local' or v_host not like '%.%' then
    raise exception 'Private or local addresses are not allowed.';
  end if;
  if p_provider = 'odoo' and (coalesce(trim(p_odoo_database), '') = '' or coalesce(trim(p_username), '') = '') then
    raise exception 'Odoo needs the database name and the user login.';
  end if;
  if jsonb_typeof(coalesce(p_settings, '{}'::jsonb)) <> 'object' then raise exception 'Invalid settings.'; end if;

  if p_id is null then
    if coalesce(trim(p_secret), '') = '' then raise exception 'Enter the API key / secret.'; end if;
    insert into public.integrations (company_id, provider, name, base_url, odoo_database, username, secret, settings, is_active, created_by)
    values (v_company, p_provider, trim(p_name), v_url, nullif(trim(coalesce(p_odoo_database, '')), ''),
            nullif(trim(coalesce(p_username, '')), ''), trim(p_secret), coalesce(p_settings, '{}'::jsonb), coalesce(p_is_active, true), auth.uid())
    returning id into v_id;
  else
    update public.integrations set provider = p_provider, name = trim(p_name), base_url = v_url,
      odoo_database = nullif(trim(coalesce(p_odoo_database, '')), ''), username = nullif(trim(coalesce(p_username, '')), ''),
      secret = coalesce(nullif(trim(coalesce(p_secret, '')), ''), secret), settings = coalesce(p_settings, '{}'::jsonb),
      is_active = coalesce(p_is_active, true), updated_at = now()
    where id = p_id and company_id = v_company returning id into v_id;
    if v_id is null then raise exception 'Integration not found.'; end if;
  end if;
  perform public.write_audit_log('integration_saved', 'integration', v_id::text,
    jsonb_build_object('provider', p_provider, 'url', v_url), v_company);
  return v_id;
end $$;
revoke all on function public.save_integration(uuid, text, text, text, text, text, text, jsonb, boolean) from public, anon;
grant execute on function public.save_integration(uuid, text, text, text, text, text, text, jsonb, boolean) to authenticated;

create or replace function public.delete_integration(p_id uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if public.current_app_role() not in ('hr', 'accountant') then raise exception 'Not allowed.'; end if;
  delete from public.integrations where id = p_id and company_id = public.current_company_id();
  if not found then raise exception 'Integration not found.'; end if;
  perform public.write_audit_log('integration_deleted', 'integration', p_id::text, '{}'::jsonb, null);
end $$;
revoke all on function public.delete_integration(uuid) from public, anon;
grant execute on function public.delete_integration(uuid) to authenticated;

-- ============================================================ 4. Password reset throttle (used by the edge function)
create table if not exists public.password_reset_requests (
  id bigint generated always as identity primary key,
  email_hash text not null,
  created_at timestamptz not null default now()
);
create index if not exists password_reset_requests_idx on public.password_reset_requests (email_hash, created_at desc);
alter table public.password_reset_requests enable row level security;
revoke all on public.password_reset_requests from anon, authenticated;
