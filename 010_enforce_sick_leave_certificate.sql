-- Enforce medical certificate requirement at database level, not only in the browser.
-- Covers Arabic leave types containing "مرض" and English leave types containing "sick".
alter table public.leave_requests
  add constraint leave_requests_sick_leave_requires_certificate
  check (
    not (lower(coalesce(leave_type, '')) ~ '(مرض|sick)')
    or medical_certificate_path is not null
  );
