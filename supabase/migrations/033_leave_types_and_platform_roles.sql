-- 033: leave requests with fixed types (sick leave needs a medical certificate, enforced on the
--      server), notify the branch manager + accountant + company owner on every new request,
--      and let the platform owner grant any role to any user.

-- ------------------------------------------------------------ leave requests
create or replace function public.guard_leave_insert()
returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is not null and new.employee_id = public.current_employee_id()
     and (new.status <> 'pending' or new.reviewed_by is not null or new.reviewed_at is not null) then
    raise exception 'Your own leave request must start as pending.';
  end if;
  if new.end_date < new.start_date then
    raise exception 'The leave end date must be on or after the start date.';
  end if;
  if (new.leave_type = 'sick' or new.leave_type ilike '%مرض%' or new.leave_type ilike '%sick%')
     and coalesce(new.medical_certificate_path, '') = '' then
    raise exception 'A medical certificate is required for sick leave.';
  end if;
  if new.medical_certificate_path is not null
     and new.medical_certificate_path not like (new.company_id::text || '/' || new.employee_id::text || '/%') then
    raise exception 'Invalid certificate file.';
  end if;
  return new;
end $$;

create or replace function public.leave_type_label(p_type text)
returns text
language sql immutable set search_path = public, pg_temp as $$
  select case p_type
    when 'annual' then 'إجازة سنوية (اعتيادية)'
    when 'casual' then 'إجازة عارضة'
    when 'sick' then 'إجازة مرضية'
    when 'unpaid' then 'إجازة بدون أجر'
    when 'maternity' then 'إجازة وضع'
    when 'marriage' then 'إجازة زواج'
    when 'bereavement' then 'إجازة وفاة'
    when 'hajj' then 'إجازة حج'
    when 'exam' then 'إجازة امتحانات'
    else p_type end;
$$;

create or replace function public.trg_leave_request_notify()
returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_name text;
begin
  if new.status <> 'pending' then return null; end if;
  select full_name into v_name from public.employees where id = new.employee_id;
  perform public.notify_employee_supervisors(new.employee_id,
    'طلب إجازة جديد: ' || coalesce(v_name, ''),
    coalesce(v_name, '') || ' طلب ' || public.leave_type_label(new.leave_type)
    || ' من ' || to_char(new.start_date, 'YYYY-MM-DD') || ' إلى ' || to_char(new.end_date, 'YYYY-MM-DD')
    || ' (' || new.days_count || ' يوم)'
    || case when new.medical_certificate_path is not null then ' — مرفق شهادة طبية' else '' end
    || coalesce(' — ' || nullif(trim(coalesce(new.reason, '')), ''), '') || '.',
    true);
  return null;
end $$;
revoke all on function public.trg_leave_request_notify() from public, anon, authenticated;
drop trigger if exists trg_leave_request_notify on public.leave_requests;
create trigger trg_leave_request_notify after insert on public.leave_requests
for each row execute function public.trg_leave_request_notify();

-- The accountant now receives leave requests, so they can see them (read only).
drop policy if exists leaves_select_scoped on public.leave_requests;
create policy leaves_select_scoped on public.leave_requests
  for select to authenticated using (
    company_id = public.current_company_id()
    and (public.current_app_role() = any (array['hr'::public.app_role, 'manager'::public.app_role, 'accountant'::public.app_role])
         or employee_id = public.current_employee_id())
  );

-- Reviewers (manager / accountant / company owner) can open the medical certificate.
drop policy if exists medical_certificates_read_own_or_hr on storage.objects;
create policy medical_certificates_read_own_or_hr on storage.objects
  for select to authenticated using (
    bucket_id = 'medical-certificates'
    and (storage.foldername(name))[1] = (select public.current_company_id())::text
    and ((storage.foldername(name))[2] = (select public.current_employee_id())::text
         or (select public.current_app_role()) = any (array['hr'::public.app_role, 'manager'::public.app_role, 'accountant'::public.app_role]))
  );

-- ------------------------------------------------------------ platform owner grants roles
create or replace function public.admin_set_user_role(p_profile uuid, p_role text)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_target public.profiles; v_label text;
begin
  if not public.is_platform_owner() then raise exception 'Only the platform owner can do this.'; end if;
  if p_profile = auth.uid() then raise exception 'You cannot change your own role.'; end if;
  if p_role not in ('employee', 'cashier', 'manager', 'accountant', 'hr') then raise exception 'Invalid role.'; end if;
  select * into v_target from public.profiles where id = p_profile for update;
  if not found then raise exception 'User not found.'; end if;
  if v_target.role = 'owner' then raise exception 'Platform owner accounts cannot be changed here.'; end if;
  if v_target.role::text = p_role then return; end if;

  update public.profiles set role = p_role::public.app_role where id = p_profile;
  -- A new role may need a fresh phone approval / exemption; keep the current trusted device.
  v_label := case p_role when 'hr' then 'مالك الشركة / الموارد البشرية' when 'accountant' then 'محاسب'
                         when 'manager' then 'مدير' when 'cashier' then 'كاشير' else 'موظف' end;
  perform public.notify_profiles(v_target.company_id, array[p_profile], 'تم تغيير صلاحيات حسابك',
    'أصبحت صلاحيتك: ' || v_label || '. سجّل خروج ودخول لتظهر لك الصفحات الجديدة.');
end $$;
revoke all on function public.admin_set_user_role(uuid, text) from public, anon;
grant execute on function public.admin_set_user_role(uuid, text) to authenticated;

-- Phone photos of the certificate (iPhone HEIC, WebP) are accepted too.
update storage.buckets
   set allowed_mime_types = array['application/pdf','image/jpeg','image/png','image/webp','image/heic','image/heif']
 where id = 'medical-certificates';
