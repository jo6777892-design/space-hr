-- 019_fix_audit_trigger_field_access.sql
-- Fix: trg_audit_sensitive_changes() referenced new.role / new.status on tables that do not
-- have those columns (PL/pgSQL does not short-circuit AND across record fields), which made
-- every insert/update on employee_compensation, payroll_runs, leave_requests and companies fail.
-- Branch on the table name first, then read table-specific fields.

create or replace function public.trg_audit_sensitive_changes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_action text;
  v_company uuid;
  v_entity_id text;
  v_meta jsonb := '{}'::jsonb;
begin
  if tg_table_name = 'profiles' then
    if tg_op = 'UPDATE' and new.role is distinct from old.role then
      v_action := 'role_changed';
      v_company := new.company_id;
      v_entity_id := new.id::text;
      v_meta := jsonb_build_object('old_role', old.role::text, 'new_role', new.role::text, 'target_email', new.email);
    end if;
  elsif tg_table_name = 'employee_compensation' then
    v_action := 'compensation_' || lower(tg_op);
    v_company := new.company_id;
    v_entity_id := new.employee_id::text;
    v_meta := jsonb_build_object('base_salary', new.base_salary, 'currency', new.currency);
  elsif tg_table_name = 'payroll_runs' then
    v_action := 'payroll_run_' || lower(tg_op);
    v_company := new.company_id;
    v_entity_id := new.id::text;
    v_meta := jsonb_build_object('year', new.period_year, 'month', new.period_month, 'status', new.status);
  elsif tg_table_name = 'leave_requests' then
    if tg_op = 'UPDATE' and new.status is distinct from old.status then
      v_action := 'leave_' || new.status::text;
      v_company := new.company_id;
      v_entity_id := new.id::text;
      v_meta := jsonb_build_object('leave_type', new.leave_type, 'days', new.days_count);
    end if;
  elsif tg_table_name = 'companies' then
    if tg_op = 'UPDATE' and new.status is distinct from old.status then
      v_action := 'company_status_' || new.status;
      v_company := new.id;
      v_entity_id := new.id::text;
      v_meta := jsonb_build_object('old_status', old.status, 'new_status', new.status);
    end if;
  end if;

  if v_action is not null then
    perform public.write_audit_log(v_action, tg_table_name, v_entity_id, v_meta, v_company);
  end if;
  return coalesce(new, old);
end;
$$;

revoke all on function public.trg_audit_sensitive_changes() from public, anon, authenticated;
