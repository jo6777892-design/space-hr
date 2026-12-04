-- 025_company_branding.sql
-- Dynamic company branding: each company can upload its logo and store a colour theme that is
-- applied to the app for that company's users after sign-in.
--
--  * company_branding: one row per company (company_id is the primary key).
--      - readable by every member of that company only (company_id = current_company_id()).
--      - writable by that company's HR administrators only (current_app_role() = 'hr').
--      - company membership comes from the caller's profile (current_company_id()), never from a
--        value sent by the browser; updated_by / updated_at are set by a trigger.
--  * company-logos bucket (private): files live under "<company_id>/...". Members of the company
--    can read them; only that company's HR can upload / replace / delete them.
--    PNG, JPEG and WebP only (no SVG, which can carry scripts), 2 MB max.

create table if not exists public.company_branding (
  company_id uuid primary key references public.companies(id) on delete cascade,
  logo_path text null,
  primary_color text null,
  secondary_color text null,
  accent_color text null,
  theme jsonb not null default '{}'::jsonb,
  extracted_colors jsonb null,
  updated_by uuid null references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint company_branding_primary_hex check (primary_color is null or primary_color ~ '^#[0-9A-Fa-f]{6}$'),
  constraint company_branding_secondary_hex check (secondary_color is null or secondary_color ~ '^#[0-9A-Fa-f]{6}$'),
  constraint company_branding_accent_hex check (accent_color is null or accent_color ~ '^#[0-9A-Fa-f]{6}$'),
  constraint company_branding_logo_path check (
    logo_path is null
    or (logo_path like company_id::text || '/%' and char_length(logo_path) <= 200 and logo_path !~ '\.\.')
  ),
  constraint company_branding_theme_object check (jsonb_typeof(theme) = 'object' and pg_column_size(theme) <= 8192),
  constraint company_branding_extracted_size check (extracted_colors is null or pg_column_size(extracted_colors) <= 8192)
);

alter table public.company_branding enable row level security;

drop policy if exists company_branding_select_members on public.company_branding;
create policy company_branding_select_members on public.company_branding
for select to authenticated
using (company_id = public.current_company_id());

drop policy if exists company_branding_insert_hr on public.company_branding;
create policy company_branding_insert_hr on public.company_branding
for insert to authenticated
with check (company_id = public.current_company_id() and public.current_app_role()::text = 'hr');

drop policy if exists company_branding_update_hr on public.company_branding;
create policy company_branding_update_hr on public.company_branding
for update to authenticated
using (company_id = public.current_company_id() and public.current_app_role()::text = 'hr')
with check (company_id = public.current_company_id() and public.current_app_role()::text = 'hr');

drop policy if exists company_branding_delete_hr on public.company_branding;
create policy company_branding_delete_hr on public.company_branding
for delete to authenticated
using (company_id = public.current_company_id() and public.current_app_role()::text = 'hr');

revoke all on table public.company_branding from anon;
revoke all on table public.company_branding from authenticated;
grant select, delete on table public.company_branding to authenticated;
grant insert (company_id, logo_path, primary_color, secondary_color, accent_color, theme, extracted_colors)
  on table public.company_branding to authenticated;
grant update (company_id, logo_path, primary_color, secondary_color, accent_color, theme, extracted_colors)
  on table public.company_branding to authenticated;

create or replace function public.trg_company_branding_stamp()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.updated_by := auth.uid();
  new.updated_at := now();
  if tg_op = 'INSERT' then
    new.created_at := now();
  else
    new.company_id := old.company_id;
    new.created_at := old.created_at;
  end if;
  return new;
end;
$$;
revoke all on function public.trg_company_branding_stamp() from public, anon, authenticated;

drop trigger if exists company_branding_stamp on public.company_branding;
create trigger company_branding_stamp
before insert or update on public.company_branding
for each row execute function public.trg_company_branding_stamp();

-- Storage bucket for logos (private; read through signed URLs).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('company-logos', 'company-logos', false, 2097152, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists company_logos_read_members on storage.objects;
create policy company_logos_read_members on storage.objects
for select to authenticated
using (
  bucket_id = 'company-logos'
  and (storage.foldername(name))[1] = public.current_company_id()::text
);

drop policy if exists company_logos_insert_hr on storage.objects;
create policy company_logos_insert_hr on storage.objects
for insert to authenticated
with check (
  bucket_id = 'company-logos'
  and (storage.foldername(name))[1] = public.current_company_id()::text
  and public.current_app_role()::text = 'hr'
);

drop policy if exists company_logos_update_hr on storage.objects;
create policy company_logos_update_hr on storage.objects
for update to authenticated
using (
  bucket_id = 'company-logos'
  and (storage.foldername(name))[1] = public.current_company_id()::text
  and public.current_app_role()::text = 'hr'
)
with check (
  bucket_id = 'company-logos'
  and (storage.foldername(name))[1] = public.current_company_id()::text
  and public.current_app_role()::text = 'hr'
);

drop policy if exists company_logos_delete_hr on storage.objects;
create policy company_logos_delete_hr on storage.objects
for delete to authenticated
using (
  bucket_id = 'company-logos'
  and (storage.foldername(name))[1] = public.current_company_id()::text
  and public.current_app_role()::text = 'hr'
);
