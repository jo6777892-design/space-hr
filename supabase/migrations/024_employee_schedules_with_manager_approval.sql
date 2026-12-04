-- 024_employee_schedules_with_manager_approval.sql
-- Employee work schedules. Nothing in a schedule can change without the manager:
--  * employee_schedules is read-only through the API (no INSERT/UPDATE/DELETE grants).
--  * Every change is a schedule_change_request (one or many cells). HR and employees submit;
--    a manager approves or rejects. A manager's own changes are applied immediately and HR is
--    notified. If a company has no manager account at all, HR acts as approver (but never on
--    a request they submitted themselves).
--  * Every applied change is written to schedule_change_log (who requested, who approved,
--    old/new value) and the affected employees are notified.

create table if not exists public.employee_schedules (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  employee_id uuid not null,
  work_date date not null,
  shift_id uuid null,
  is_day_off boolean not null default false,
  notes text null check (char_length(coalesce(notes, '')) <= 300),
  updated_by uuid null references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (employee_id, work_date),
  foreign key (company_id, employee_id) references public.employees(company_id, id) on delete cascade,
  foreign key (company_id, shift_id) references public.shifts(company_id, id) on delete restrict,
  check (not (is_day_off and shift_id is not null))
);
create index if not exists idx_schedules_company_date on public.employee_schedules(company_id, work_date);

create table if not exists public.schedule_change_requests (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  requested_by uuid null references auth.users(id) on delete set null,
  requester_role text null,
  items jsonb not null check (jsonb_typeof(items) = 'array'),
  reason text null check (char_length(coalesce(reason, '')) <= 500),
  status public.request_status not null default 'pending',
  reviewed_by uuid null references auth.users(id) on delete set null,
  reviewed_at timestamptz null,
  review_notes text null check (char_length(coalesce(review_notes, '')) <= 500),
  created_at timestamptz not null default now()
);
create index if not exists idx_schedule_requests_company_status on public.schedule_change_requests(company_id, status, created_at desc);

create table if not exists public.schedule_change_log (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  work_date date not null,
  old_shift_id uuid null,
  old_day_off boolean null,
  new_shift_id uuid null,
  new_day_off boolean null,
  request_id uuid null references public.schedule_change_requests(id) on delete set null,
  requested_by uuid null references auth.users(id) on delete set null,
  approved_by uuid null references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists idx_schedule_log_company_created on public.schedule_change_log(company_id, created_at desc);

alter table public.employee_schedules enable row level security;
alter table public.schedule_change_requests enable row level security;
alter table public.schedule_change_log enable row level security;

-- Read access only. All writes go through the RPCs below.
create or replace function public.can_view_employee_schedule(p_company uuid, p_employee uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select p_company = public.current_company_id()
    and (
      public.current_app_role()::text in ('owner', 'hr', 'accountant')
      or p_employee = public.current_employee_id()
      or (
        public.current_app_role()::text = 'manager'
        and exists (
          select 1 from public.employees e
          where e.id = p_employee and (e.branch_id is null or e.branch_id = public.current_branch_id() or public.current_branch_id() is null)
        )
      )
    );
$$;
revoke all on function public.can_view_employee_schedule(uuid, uuid) from public, anon;
grant execute on function public.can_view_employee_schedule(uuid, uuid) to authenticated;

drop policy if exists schedules_select_scoped on public.employee_schedules;
create policy schedules_select_scoped on public.employee_schedules
for select to authenticated
using (public.can_view_employee_schedule(company_id, employee_id));

drop policy if exists schedule_log_select_scoped on public.schedule_change_log;
create policy schedule_log_select_scoped on public.schedule_change_log
for select to authenticated
using (public.can_view_employee_schedule(company_id, employee_id));

drop policy if exists schedule_requests_select_scoped on public.schedule_change_requests;
create policy schedule_requests_select_scoped on public.schedule_change_requests
for select to authenticated
using (
  company_id = public.current_company_id()
  and (
    public.current_app_role()::text in ('owner', 'hr', 'manager')
    or requested_by = auth.uid()
  )
);

revoke all on table public.employee_schedules, public.schedule_change_requests, public.schedule_change_log from anon;
revoke insert, update, delete, truncate, references, trigger on table public.employee_schedules, public.schedule_change_requests, public.schedule_change_log from authenticated;
grant select on table public.employee_schedules, public.schedule_change_requests, public.schedule_change_log to authenticated;

-- Who approves schedule changes in the caller's company?
create or replace function public.is_schedule_approver()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case
    when public.current_app_role()::text = 'manager' then true
    when public.current_app_role()::text = 'hr' then not exists (
      select 1 from public.profiles p
      where p.company_id = public.current_company_id() and p.role::text = 'manager'
    )
    else false
  end;
$$;
revoke all on function public.is_schedule_approver() from public, anon;
grant execute on function public.is_schedule_approver() to authenticated;

-- Internal: notify a set of profiles.
create or replace function public.notify_profiles(p_company uuid, p_profiles uuid[], p_title text, p_body text)
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  insert into public.notifications (company_id, recipient_profile_id, title, body)
  select p_company, pid, p_title, p_body
  from unnest(p_profiles) as pid
  where pid is not null;
$$;
revoke all on function public.notify_profiles(uuid, uuid[], text, text) from public, anon, authenticated;

-- Internal: validate + normalise items for the caller. Returns the cleaned array.
create or replace function public.validate_schedule_items(p_items jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_company uuid := public.current_company_id();
  v_role text := public.current_app_role()::text;
  v_me uuid := public.current_employee_id();
  v_item jsonb;
  v_out jsonb := '[]'::jsonb;
  v_emp uuid; v_date date; v_shift uuid; v_off boolean; v_action text;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'No schedule changes were provided.';
  end if;
  if jsonb_array_length(p_items) > 500 then
    raise exception 'Too many changes in one request (max 500).';
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    begin
      v_emp := (v_item->>'employee_id')::uuid;
      v_date := (v_item->>'work_date')::date;
      v_shift := nullif(v_item->>'shift_id', '')::uuid;
      v_off := coalesce((v_item->>'is_day_off')::boolean, false);
    exception when others then
      raise exception 'Invalid schedule item.';
    end;
    v_action := case when v_off then 'day_off' when v_shift is not null then 'shift' else 'clear' end;

    if v_emp is null or v_date is null then raise exception 'Invalid schedule item.'; end if;
    if v_date < current_date - 31 or v_date > current_date + 366 then
      raise exception 'Schedule date % is out of the allowed range.', v_date;
    end if;
    if not exists (select 1 from public.employees e where e.id = v_emp and e.company_id = v_company and e.is_active) then
      raise exception 'Employee not found in your company.';
    end if;
    if v_role not in ('owner', 'hr', 'manager') and v_emp is distinct from v_me then
      raise exception 'You can only request changes to your own schedule.';
    end if;
    if v_role = 'manager' and not public.can_view_employee_schedule(v_company, v_emp) then
      raise exception 'This employee is outside your branch.';
    end if;
    if v_shift is not null and not exists (select 1 from public.shifts s where s.id = v_shift and s.company_id = v_company) then
      raise exception 'Shift not found in your company.';
    end if;

    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'employee_id', v_emp, 'work_date', v_date,
      'shift_id', case when v_action = 'shift' then v_shift else null end,
      'is_day_off', v_off, 'action', v_action));
  end loop;
  return v_out;
end;
$$;
revoke all on function public.validate_schedule_items(jsonb) from public, anon, authenticated;

-- Internal: apply an approved request.
create or replace function public.apply_schedule_request(p_request_id uuid, p_approver uuid)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_req public.schedule_change_requests;
  v_item jsonb;
  v_old public.employee_schedules;
  v_emp uuid; v_date date; v_shift uuid; v_off boolean; v_action text;
  v_count integer := 0;
  v_profiles uuid[];
begin
  select * into v_req from public.schedule_change_requests where id = p_request_id;

  for v_item in select * from jsonb_array_elements(v_req.items) loop
    v_emp := (v_item->>'employee_id')::uuid;
    v_date := (v_item->>'work_date')::date;
    v_shift := nullif(v_item->>'shift_id', '')::uuid;
    v_off := coalesce((v_item->>'is_day_off')::boolean, false);
    v_action := v_item->>'action';
    v_old := null;

    select * into v_old from public.employee_schedules where employee_id = v_emp and work_date = v_date;

    if v_action = 'clear' then
      delete from public.employee_schedules where employee_id = v_emp and work_date = v_date;
    else
      insert into public.employee_schedules (company_id, employee_id, work_date, shift_id, is_day_off, updated_by, updated_at)
      values (v_req.company_id, v_emp, v_date, v_shift, v_off, p_approver, now())
      on conflict (employee_id, work_date) do update
      set shift_id = excluded.shift_id, is_day_off = excluded.is_day_off,
          updated_by = excluded.updated_by, updated_at = now();
    end if;

    insert into public.schedule_change_log (company_id, employee_id, work_date, old_shift_id, old_day_off,
      new_shift_id, new_day_off, request_id, requested_by, approved_by)
    values (v_req.company_id, v_emp, v_date, v_old.shift_id, v_old.is_day_off,
      case when v_action = 'clear' then null else v_shift end,
      case when v_action = 'clear' then null else v_off end,
      v_req.id, v_req.requested_by, p_approver);
    v_count := v_count + 1;
  end loop;

  -- notify affected employees that have accounts
  select array_agg(distinct e.profile_id) into v_profiles
  from public.employees e
  where e.id in (select (x->>'employee_id')::uuid from jsonb_array_elements(v_req.items) x)
    and e.profile_id is not null;
  perform public.notify_profiles(v_req.company_id, v_profiles,
    'تم تحديث جدول العمل', 'تم اعتماد تعديل على جدول عملك من المدير. راجع صفحة الجداول.');

  return v_count;
end;
$$;
revoke all on function public.apply_schedule_request(uuid, uuid) from public, anon, authenticated;

-- Public RPC: submit changes. Managers' own changes apply immediately.
create or replace function public.submit_schedule_change(p_items jsonb, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_company uuid := public.current_company_id();
  v_role text := public.current_app_role()::text;
  v_items jsonb;
  v_req_id uuid;
  v_applied integer;
  v_approvers uuid[];
  v_has_manager boolean;
  v_requester_name text;
begin
  if v_uid is null or v_company is null then raise exception 'Not authenticated.'; end if;
  if v_role not in ('hr', 'manager', 'employee', 'owner') then raise exception 'You are not allowed to change schedules.'; end if;

  v_items := public.validate_schedule_items(p_items);

  if (select count(*) from public.schedule_change_requests where requested_by = v_uid and status = 'pending') >= 50 then
    raise exception 'Too many pending schedule requests.';
  end if;

  insert into public.schedule_change_requests (company_id, requested_by, requester_role, items, reason)
  values (v_company, v_uid, v_role, v_items, nullif(trim(coalesce(p_reason, '')), ''))
  returning id into v_req_id;

  select full_name into v_requester_name from public.profiles where id = v_uid;
  select exists (select 1 from public.profiles where company_id = v_company and role::text = 'manager') into v_has_manager;

  if v_role = 'manager' then
    update public.schedule_change_requests
    set status = 'approved', reviewed_by = v_uid, reviewed_at = now(), review_notes = 'تعديل مباشر من المدير'
    where id = v_req_id;
    v_applied := public.apply_schedule_request(v_req_id, v_uid);

    select array_agg(id) into v_approvers from public.profiles
    where company_id = v_company and role::text = 'hr';
    perform public.notify_profiles(v_company, v_approvers, 'تعديل على الجداول',
      coalesce(v_requester_name, 'المدير') || ' عدّل ' || v_applied || ' خانة في جداول العمل.');
    return jsonb_build_object('id', v_req_id, 'status', 'approved', 'applied', v_applied);
  end if;

  if v_role = 'hr' and not v_has_manager then
    -- No manager account exists: HR's change is applied but recorded and flagged in the log.
    update public.schedule_change_requests
    set status = 'approved', reviewed_by = v_uid, reviewed_at = now(),
        review_notes = 'لا يوجد حساب مدير في الشركة — تم الاعتماد بواسطة الموارد البشرية'
    where id = v_req_id;
    v_applied := public.apply_schedule_request(v_req_id, v_uid);
    return jsonb_build_object('id', v_req_id, 'status', 'approved', 'applied', v_applied, 'no_manager', true);
  end if;

  -- Pending: notify the approvers (managers, or HR when the company has no manager).
  select array_agg(id) into v_approvers from public.profiles
  where company_id = v_company
    and id <> v_uid
    and role::text = case when v_has_manager then 'manager' else 'hr' end;
  perform public.notify_profiles(v_company, v_approvers, 'طلب تعديل جدول بانتظار موافقتك',
    coalesce(v_requester_name, 'مستخدم') || ' طلب تعديل ' || jsonb_array_length(v_items) || ' خانة في جدول العمل.');

  return jsonb_build_object('id', v_req_id, 'status', 'pending');
end;
$$;
revoke all on function public.submit_schedule_change(jsonb, text) from public, anon;
grant execute on function public.submit_schedule_change(jsonb, text) to authenticated;

-- Public RPC: approve / reject.
create or replace function public.review_schedule_change(p_request_id uuid, p_decision text, p_notes text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_req public.schedule_change_requests;
  v_applied integer := 0;
  v_item jsonb;
begin
  if v_uid is null then raise exception 'Not authenticated.'; end if;
  if p_decision not in ('approved', 'rejected') then raise exception 'Invalid decision.'; end if;
  if not public.is_schedule_approver() then
    raise exception 'Only the manager can approve schedule changes.';
  end if;

  select * into v_req from public.schedule_change_requests
  where id = p_request_id and company_id = public.current_company_id()
  for update;
  if v_req.id is null or v_req.status <> 'pending' then raise exception 'Pending request not found.'; end if;
  if v_req.requested_by = v_uid then raise exception 'You cannot approve your own request.'; end if;

  if public.current_app_role()::text = 'manager' then
    for v_item in select * from jsonb_array_elements(v_req.items) loop
      if not public.can_view_employee_schedule(v_req.company_id, (v_item->>'employee_id')::uuid) then
        raise exception 'This request includes employees outside your branch.';
      end if;
    end loop;
  end if;

  update public.schedule_change_requests
  set status = p_decision::public.request_status, reviewed_by = v_uid, reviewed_at = now(),
      review_notes = nullif(trim(coalesce(p_notes, '')), '')
  where id = p_request_id;

  if p_decision = 'approved' then
    v_applied := public.apply_schedule_request(p_request_id, v_uid);
  end if;

  if v_req.requested_by is not null then
    perform public.notify_profiles(v_req.company_id, array[v_req.requested_by],
      case when p_decision = 'approved' then 'تمت الموافقة على تعديل الجدول' else 'تم رفض تعديل الجدول' end,
      coalesce(nullif(trim(coalesce(p_notes, '')), ''), 'راجع صفحة الجداول للتفاصيل.'));
  end if;

  return jsonb_build_object('status', p_decision, 'applied', v_applied);
end;
$$;
revoke all on function public.review_schedule_change(uuid, text, text) from public, anon;
grant execute on function public.review_schedule_change(uuid, text, text) to authenticated;

-- Requester may withdraw their own pending request.
create or replace function public.cancel_schedule_change(p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.schedule_change_requests
  set status = 'rejected', reviewed_by = auth.uid(), reviewed_at = now(), review_notes = 'سحب الطلب بواسطة مقدمه'
  where id = p_request_id and requested_by = auth.uid() and status = 'pending';
  if not found then raise exception 'Pending request not found.'; end if;
end;
$$;
revoke all on function public.cancel_schedule_change(uuid) from public, anon;
grant execute on function public.cancel_schedule_change(uuid) to authenticated;
