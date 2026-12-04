-- Medical certificates and HR email notification configuration
alter table public.companies add column if not exists hr_notification_email text;
alter table public.leave_requests add column if not exists medical_certificate_path text;

revoke update on public.companies from authenticated;
grant update (hr_notification_email) on public.companies to authenticated;

drop policy if exists companies_update_hr on public.companies;
create policy companies_update_hr on public.companies
for update to authenticated
using (id = (select public.current_company_id()) and (select public.current_app_role()) = 'hr')
with check (id = (select public.current_company_id()) and (select public.current_app_role()) = 'hr');

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('medical-certificates', 'medical-certificates', false, 5242880, array['application/pdf', 'image/jpeg', 'image/png'])
on conflict (id) do update set public = false, file_size_limit = 5242880,
allowed_mime_types = array['application/pdf', 'image/jpeg', 'image/png'];

drop policy if exists medical_certificates_upload_own on storage.objects;
create policy medical_certificates_upload_own on storage.objects
for insert to authenticated
with check (
  bucket_id = 'medical-certificates'
  and (storage.foldername(name))[1] = (select public.current_company_id())::text
  and ((storage.foldername(name))[2] = (select public.current_employee_id())::text or (select public.current_app_role()) = 'hr')
);

drop policy if exists medical_certificates_read_own_or_hr on storage.objects;
create policy medical_certificates_read_own_or_hr on storage.objects
for select to authenticated
using (
  bucket_id = 'medical-certificates'
  and (storage.foldername(name))[1] = (select public.current_company_id())::text
  and ((storage.foldername(name))[2] = (select public.current_employee_id())::text or (select public.current_app_role()) = 'hr')
);
