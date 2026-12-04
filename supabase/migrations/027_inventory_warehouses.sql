-- 027_inventory_warehouses.sql
-- Inventory / warehouses (المخازن) per company.
--  * warehouses, inventory_items: master data. HR and accountants create/edit; HR, accountants and
--    managers can view. Everyone in the company can read item names (needed for "my custody").
--  * inventory_stock: current quantity per (warehouse, item). Read-only through the API.
--  * inventory_movements: immutable ledger. Written only by record_inventory_movement(), which
--    locks the stock row, refuses negative stock, writes both sides of a transfer, and notifies
--    HR/accountants when an item falls to or below its minimum quantity.
--  * Custody (عهدة): 'issue' hands items to an employee, 'return' takes them back. Employees can
--    see their own custody movements only.

-- Needed so a warehouse can only point at a branch of its own company.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'branches_company_id_id_key') then
    alter table public.branches add constraint branches_company_id_id_key unique (company_id, id);
  end if;
end $$;

create table if not exists public.warehouses (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  branch_id uuid null,
  name text not null check (char_length(trim(name)) between 2 and 120),
  code text not null check (code ~ '^[A-Za-z0-9_-]{1,20}$'),
  location text null check (char_length(coalesce(location, '')) <= 200),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (company_id, code),
  unique (company_id, id),
  foreign key (company_id, branch_id) references public.branches(company_id, id) on delete set null (branch_id)
);

create table if not exists public.inventory_items (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  sku text not null check (sku ~ '^[A-Za-z0-9_.-]{1,40}$'),
  name text not null check (char_length(trim(name)) between 2 and 160),
  category text null check (char_length(coalesce(category, '')) <= 80),
  unit text not null default 'قطعة' check (char_length(unit) between 1 and 20),
  min_quantity numeric(14, 3) not null default 0 check (min_quantity >= 0),
  unit_cost numeric(14, 2) null check (unit_cost is null or unit_cost >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (company_id, sku),
  unique (company_id, id)
);

create table if not exists public.inventory_stock (
  company_id uuid not null references public.companies(id) on delete cascade,
  warehouse_id uuid not null,
  item_id uuid not null,
  quantity numeric(14, 3) not null default 0 check (quantity >= 0),
  updated_at timestamptz not null default now(),
  primary key (warehouse_id, item_id),
  foreign key (company_id, warehouse_id) references public.warehouses(company_id, id) on delete cascade,
  foreign key (company_id, item_id) references public.inventory_items(company_id, id) on delete cascade
);
create index if not exists idx_inventory_stock_company on public.inventory_stock(company_id);

create table if not exists public.inventory_movements (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  item_id uuid not null,
  warehouse_id uuid not null,
  movement_type text not null check (movement_type in ('in', 'out', 'transfer_out', 'transfer_in', 'adjust_in', 'adjust_out', 'issue', 'return')),
  quantity numeric(14, 3) not null check (quantity > 0),
  balance_after numeric(14, 3) not null,
  related_warehouse_id uuid null,
  employee_id uuid null,
  reference text null check (char_length(coalesce(reference, '')) <= 80),
  notes text null check (char_length(coalesce(notes, '')) <= 300),
  created_by uuid null references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (company_id, item_id) references public.inventory_items(company_id, id) on delete cascade,
  foreign key (company_id, warehouse_id) references public.warehouses(company_id, id) on delete cascade,
  foreign key (company_id, employee_id) references public.employees(company_id, id) on delete set null (employee_id)
);
create index if not exists idx_inventory_movements_company_created on public.inventory_movements(company_id, created_at desc);
create index if not exists idx_inventory_movements_employee on public.inventory_movements(employee_id) where employee_id is not null;

alter table public.warehouses enable row level security;
alter table public.inventory_items enable row level security;
alter table public.inventory_stock enable row level security;
alter table public.inventory_movements enable row level security;

create or replace function public.can_manage_inventory()
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$ select public.current_app_role()::text in ('hr', 'accountant'); $$;

create or replace function public.can_view_inventory()
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$ select public.current_app_role()::text in ('hr', 'accountant', 'manager'); $$;

revoke all on function public.can_manage_inventory() from public, anon;
revoke all on function public.can_view_inventory() from public, anon;
grant execute on function public.can_manage_inventory() to authenticated;
grant execute on function public.can_view_inventory() to authenticated;

-- warehouses
drop policy if exists warehouses_select on public.warehouses;
create policy warehouses_select on public.warehouses for select to authenticated
using (company_id = public.current_company_id() and public.can_view_inventory());
drop policy if exists warehouses_insert on public.warehouses;
create policy warehouses_insert on public.warehouses for insert to authenticated
with check (company_id = public.current_company_id() and public.can_manage_inventory());
drop policy if exists warehouses_update on public.warehouses;
create policy warehouses_update on public.warehouses for update to authenticated
using (company_id = public.current_company_id() and public.can_manage_inventory())
with check (company_id = public.current_company_id() and public.can_manage_inventory());

-- items (names readable by the whole company for custody display)
drop policy if exists inventory_items_select on public.inventory_items;
create policy inventory_items_select on public.inventory_items for select to authenticated
using (company_id = public.current_company_id());
drop policy if exists inventory_items_insert on public.inventory_items;
create policy inventory_items_insert on public.inventory_items for insert to authenticated
with check (company_id = public.current_company_id() and public.can_manage_inventory());
drop policy if exists inventory_items_update on public.inventory_items;
create policy inventory_items_update on public.inventory_items for update to authenticated
using (company_id = public.current_company_id() and public.can_manage_inventory())
with check (company_id = public.current_company_id() and public.can_manage_inventory());

-- stock: read only
drop policy if exists inventory_stock_select on public.inventory_stock;
create policy inventory_stock_select on public.inventory_stock for select to authenticated
using (company_id = public.current_company_id() and public.can_view_inventory());

-- movements: read only (staff see all; employees see their own custody)
drop policy if exists inventory_movements_select on public.inventory_movements;
create policy inventory_movements_select on public.inventory_movements for select to authenticated
using (
  company_id = public.current_company_id()
  and (public.can_view_inventory() or (employee_id is not null and employee_id = public.current_employee_id()))
);

revoke all on table public.warehouses, public.inventory_items, public.inventory_stock, public.inventory_movements from anon;
revoke all on table public.warehouses, public.inventory_items, public.inventory_stock, public.inventory_movements from authenticated;
grant select on table public.warehouses, public.inventory_items, public.inventory_stock, public.inventory_movements to authenticated;
grant insert (company_id, branch_id, name, code, location, is_active) on table public.warehouses to authenticated;
grant update (branch_id, name, location, is_active) on table public.warehouses to authenticated;
grant insert (company_id, sku, name, category, unit, min_quantity, unit_cost, is_active) on table public.inventory_items to authenticated;
grant update (name, category, unit, min_quantity, unit_cost, is_active) on table public.inventory_items to authenticated;

-- Internal: change stock for one row, returning the new balance.
create or replace function public.inventory_apply_delta(p_company uuid, p_warehouse uuid, p_item uuid, p_delta numeric)
returns numeric language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_qty numeric;
begin
  insert into public.inventory_stock (company_id, warehouse_id, item_id, quantity)
  values (p_company, p_warehouse, p_item, 0)
  on conflict (warehouse_id, item_id) do nothing;

  select quantity into v_qty from public.inventory_stock
  where warehouse_id = p_warehouse and item_id = p_item for update;

  if v_qty + p_delta < 0 then
    raise exception 'Not enough stock: available %, requested %.', v_qty, -p_delta;
  end if;

  update public.inventory_stock set quantity = v_qty + p_delta, updated_at = now()
  where warehouse_id = p_warehouse and item_id = p_item;
  return v_qty + p_delta;
end;
$$;
revoke all on function public.inventory_apply_delta(uuid, uuid, uuid, numeric) from public, anon, authenticated;

create or replace function public.record_inventory_movement(
  p_type text,
  p_item_id uuid,
  p_warehouse_id uuid,
  p_quantity numeric,
  p_to_warehouse_id uuid default null,
  p_employee_id uuid default null,
  p_reference text default null,
  p_notes text default null
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_company uuid := public.current_company_id();
  v_role text := public.current_app_role()::text;
  v_item public.inventory_items;
  v_balance numeric;
  v_balance_to numeric;
  v_total numeric;
  v_ref text := nullif(trim(coalesce(p_reference, '')), '');
  v_notes text := nullif(trim(coalesce(p_notes, '')), '');
  v_recipients uuid[];
begin
  if v_uid is null or v_company is null then raise exception 'Not authenticated.'; end if;
  if v_role not in ('hr', 'accountant', 'manager') then raise exception 'You are not allowed to record stock movements.'; end if;
  if p_type not in ('in', 'out', 'transfer', 'adjust_in', 'adjust_out', 'issue', 'return') then raise exception 'Invalid movement type.'; end if;
  if p_quantity is null or p_quantity <= 0 or p_quantity > 1000000 then raise exception 'Quantity must be greater than zero.'; end if;
  if p_type in ('adjust_in', 'adjust_out') and v_role not in ('hr', 'accountant') then
    raise exception 'Only HR or accountants can adjust stock.';
  end if;

  select * into v_item from public.inventory_items where id = p_item_id and company_id = v_company;
  if v_item.id is null or not v_item.is_active then raise exception 'Item not found.'; end if;
  if not exists (select 1 from public.warehouses where id = p_warehouse_id and company_id = v_company and is_active) then
    raise exception 'Warehouse not found.';
  end if;

  if p_type = 'transfer' then
    if p_to_warehouse_id is null or p_to_warehouse_id = p_warehouse_id
       or not exists (select 1 from public.warehouses where id = p_to_warehouse_id and company_id = v_company and is_active) then
      raise exception 'Choose a different destination warehouse.';
    end if;
  end if;
  if p_type in ('issue', 'return') then
    if p_employee_id is null or not exists (select 1 from public.employees where id = p_employee_id and company_id = v_company) then
      raise exception 'Choose the employee receiving or returning the items.';
    end if;
    if p_type = 'return' and p_quantity > coalesce((
      select sum(case movement_type when 'issue' then quantity else -quantity end)
      from public.inventory_movements
      where company_id = v_company and item_id = p_item_id and employee_id = p_employee_id and movement_type in ('issue', 'return')
    ), 0) then
      raise exception 'This employee does not hold that many of this item.';
    end if;
  end if;

  if p_type in ('in', 'adjust_in', 'return') then
    v_balance := public.inventory_apply_delta(v_company, p_warehouse_id, p_item_id, p_quantity);
  else
    v_balance := public.inventory_apply_delta(v_company, p_warehouse_id, p_item_id, -p_quantity);
  end if;

  insert into public.inventory_movements (company_id, item_id, warehouse_id, movement_type, quantity, balance_after,
    related_warehouse_id, employee_id, reference, notes, created_by)
  values (v_company, p_item_id, p_warehouse_id,
    case when p_type = 'transfer' then 'transfer_out' else p_type end,
    p_quantity, v_balance,
    case when p_type = 'transfer' then p_to_warehouse_id else null end,
    case when p_type in ('issue', 'return') then p_employee_id else null end,
    v_ref, v_notes, v_uid);

  if p_type = 'transfer' then
    v_balance_to := public.inventory_apply_delta(v_company, p_to_warehouse_id, p_item_id, p_quantity);
    insert into public.inventory_movements (company_id, item_id, warehouse_id, movement_type, quantity, balance_after,
      related_warehouse_id, reference, notes, created_by)
    values (v_company, p_item_id, p_to_warehouse_id, 'transfer_in', p_quantity, v_balance_to, p_warehouse_id, v_ref, v_notes, v_uid);
  end if;

  -- Low-stock alert when the company-wide quantity drops to or below the minimum.
  if p_type in ('out', 'adjust_out', 'issue') and v_item.min_quantity > 0 then
    select coalesce(sum(quantity), 0) into v_total from public.inventory_stock where company_id = v_company and item_id = p_item_id;
    if v_total <= v_item.min_quantity and v_total + p_quantity > v_item.min_quantity then
      select array_agg(id) into v_recipients from public.profiles
      where company_id = v_company and role::text in ('hr', 'accountant');
      perform public.notify_profiles(v_company, v_recipients, 'تنبيه: مخزون منخفض',
        'الصنف ' || v_item.name || ' وصل إلى ' || v_total || ' ' || v_item.unit || ' (الحد الأدنى ' || v_item.min_quantity || ').');
    end if;
  end if;

  if p_type = 'issue' then
    select array_agg(profile_id) into v_recipients from public.employees where id = p_employee_id and profile_id is not null;
    perform public.notify_profiles(v_company, v_recipients, 'تم تسليمك عهدة',
      'استلمت ' || p_quantity || ' ' || v_item.unit || ' من ' || v_item.name || '. راجع صفحة المخازن (عهدتي).');
  end if;

  return jsonb_build_object('ok', true, 'balance', v_balance);
end;
$$;
revoke all on function public.record_inventory_movement(text, uuid, uuid, numeric, uuid, uuid, text, text) from public, anon;
grant execute on function public.record_inventory_movement(text, uuid, uuid, numeric, uuid, uuid, text, text) to authenticated;
