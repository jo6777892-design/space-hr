import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Boxes,
  Download,
  History,
  Package,
  PackagePlus,
  Plus,
  UserCheck,
  Warehouse as WarehouseIcon,
} from 'lucide-react';
import { supabase } from './supabase';
import { useAuth } from './AuthContext';
import { Branch, Employee } from './database';
import { exportToExcelCsv } from './exportCsv';
import { fmtDateTime, fmtNumber } from './src/utils/format';
import { useNavFocus } from './src/utils/navFocus';

interface Warehouse {
  id: string;
  company_id: string;
  branch_id: string | null;
  name: string;
  code: string;
  location: string | null;
  is_active: boolean;
}
interface InventoryItem {
  id: string;
  sku: string;
  name: string;
  category: string | null;
  unit: string;
  min_quantity: number;
  unit_cost: number | null;
  is_active: boolean;
}
interface StockRow {
  warehouse_id: string;
  item_id: string;
  quantity: number;
}
interface Movement {
  id: string;
  item_id: string;
  warehouse_id: string;
  movement_type: string;
  quantity: number;
  balance_after: number;
  related_warehouse_id: string | null;
  employee_id: string | null;
  reference: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
}

type Tab = 'stock' | 'move' | 'history' | 'custody' | 'items' | 'warehouses';
type MoveType = 'in' | 'out' | 'transfer' | 'issue' | 'return' | 'adjust_in' | 'adjust_out';

const num = (v: unknown) => Number(v ?? 0);
const fmt = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(2));

export function InventoryPage() {
  const { profile, employee, locale } = useAuth();
  const ar = locale === 'ar';
  const role = profile?.role;
  const isStaff = role === 'hr' || role === 'accountant' || role === 'manager';
  const canManage = role === 'hr' || role === 'accountant';

  const focus = useNavFocus();
  const [tab, setTab] = useState<Tab>(isStaff ? focus?.inventoryTab || 'stock' : 'custody');
  const [lowOnly, setLowOnly] = useState(Boolean(focus?.lowStockOnly));
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [stock, setStock] = useState<StockRow[]>([]);
  const [movements, setMovements] = useState<Movement[]>([]);
  const [custodyMoves, setCustodyMoves] = useState<Movement[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [search, setSearch] = useState('');
  const [whFilter, setWhFilter] = useState(focus?.warehouseId || '');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const [move, setMove] = useState({
    type: 'in' as MoveType,
    item_id: '',
    warehouse_id: '',
    to_warehouse_id: '',
    employee_id: '',
    quantity: '1',
    reference: '',
    notes: '',
  });
  const [itemForm, setItemForm] = useState({ sku: '', name: '', category: '', unit: ar ? 'قطعة' : 'pcs', min_quantity: '0', unit_cost: '' });
  const [whForm, setWhForm] = useState({ name: '', code: '', location: '', branch_id: '' });

  const load = async () => {
    const [{ data: its }, { data: mv }, { data: cm }] = await Promise.all([
      supabase.from('inventory_items').select('*').order('name'),
      supabase.from('inventory_movements').select('*').order('created_at', { ascending: false }).limit(300),
      supabase
        .from('inventory_movements')
        .select('id, item_id, employee_id, movement_type, quantity')
        .in('movement_type', ['issue', 'return'])
        .limit(5000),
    ]);
    setCustodyMoves(((cm as Movement[]) || []).map((m) => ({ ...m, quantity: num(m.quantity) })));
    setItems(((its as InventoryItem[]) || []).map((i) => ({ ...i, min_quantity: num(i.min_quantity), unit_cost: i.unit_cost === null ? null : num(i.unit_cost) })));
    setMovements(((mv as Movement[]) || []).map((m) => ({ ...m, quantity: num(m.quantity), balance_after: num(m.balance_after) })));
    if (isStaff) {
      const [{ data: whs }, { data: st }, { data: emps }, { data: brs }] = await Promise.all([
        supabase.from('warehouses').select('*').order('name'),
        supabase.from('inventory_stock').select('warehouse_id, item_id, quantity'),
        supabase.from('employees').select('*').order('full_name'),
        supabase.from('branches').select('*').order('name'),
      ]);
      setWarehouses((whs as Warehouse[]) || []);
      setStock(((st as StockRow[]) || []).map((s) => ({ ...s, quantity: num(s.quantity) })));
      setEmployees((emps as Employee[]) || []);
      setBranches((brs as Branch[]) || []);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const itemById = useMemo(() => Object.fromEntries(items.map((i) => [i.id, i])), [items]);
  const whById = useMemo(() => Object.fromEntries(warehouses.map((w) => [w.id, w])), [warehouses]);
  const empById = useMemo(() => Object.fromEntries(employees.map((e) => [e.id, e])), [employees]);
  const activeWarehouses = warehouses.filter((w) => w.is_active);
  const activeItems = items.filter((i) => i.is_active);

  const qty = (itemId: string, whId?: string) =>
    stock.filter((s) => s.item_id === itemId && (!whId || s.warehouse_id === whId)).reduce((a, s) => a + s.quantity, 0);

  const custody = useMemo(() => {
    const map = new Map<string, { employee_id: string; item_id: string; qty: number }>();
    custodyMoves.forEach((m) => {
      if (!m.employee_id || (m.movement_type !== 'issue' && m.movement_type !== 'return')) return;
      const key = `${m.employee_id}|${m.item_id}`;
      const row = map.get(key) || { employee_id: m.employee_id, item_id: m.item_id, qty: 0 };
      row.qty += m.movement_type === 'issue' ? m.quantity : -m.quantity;
      map.set(key, row);
    });
    return [...map.values()].filter((r) => r.qty > 0);
  }, [custodyMoves]);

  const visibleItems = activeItems.filter((i) => {
    const q = search.trim().toLowerCase();
    if (lowOnly && !(i.min_quantity > 0 && qty(i.id) <= i.min_quantity)) return false;
    return !q || i.name.toLowerCase().includes(q) || i.sku.toLowerCase().includes(q) || (i.category || '').toLowerCase().includes(q);
  });
  const lowStock = activeItems.filter((i) => i.min_quantity > 0 && qty(i.id) <= i.min_quantity);
  const totalValue = activeItems.reduce((a, i) => a + qty(i.id) * (i.unit_cost || 0), 0);

  const typeLabel = (t: string) =>
    ({
      in: ar ? 'استلام / إضافة' : 'Receive',
      out: ar ? 'صرف' : 'Issue out',
      transfer: ar ? 'تحويل بين مخازن' : 'Transfer',
      transfer_out: ar ? 'تحويل (خروج)' : 'Transfer out',
      transfer_in: ar ? 'تحويل (دخول)' : 'Transfer in',
      issue: ar ? 'تسليم عهدة لموظف' : 'Hand to employee',
      return: ar ? 'استرجاع عهدة' : 'Custody return',
      adjust_in: ar ? 'تسوية بالزيادة' : 'Adjust +',
      adjust_out: ar ? 'تسوية بالنقص' : 'Adjust −',
    } as Record<string, string>)[t] || t;
  const isInbound = (t: string) => ['in', 'transfer_in', 'return', 'adjust_in'].includes(t);

  const rpcError = (message: string) => {
    if (/Not enough stock/i.test(message)) return ar ? 'الكمية غير متوفرة في هذا المخزن. ' + message : message;
    if (/does not hold/i.test(message)) return ar ? 'الموظف لا يملك هذه الكمية في عهدته.' : message;
    return message;
  };

  const submitMove = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    if (!move.item_id || !move.warehouse_id) return;
    setSaving(true);
    const { error } = await supabase.rpc('record_inventory_movement', {
      p_type: move.type,
      p_item_id: move.item_id,
      p_warehouse_id: move.warehouse_id,
      p_quantity: Number(move.quantity),
      p_to_warehouse_id: move.type === 'transfer' ? move.to_warehouse_id || null : null,
      p_employee_id: move.type === 'issue' || move.type === 'return' ? move.employee_id || null : null,
      p_reference: move.reference || null,
      p_notes: move.notes || null,
    });
    setSaving(false);
    if (error) {
      setMsg({ ok: false, text: rpcError(error.message) });
      return;
    }
    setMsg({ ok: true, text: ar ? 'تم تسجيل الحركة وتحديث الرصيد.' : 'Movement recorded and stock updated.' });
    setMove({ ...move, quantity: '1', reference: '', notes: '' });
    await load();
  };

  const addItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile?.company_id) return;
    setMsg(null);
    const { error } = await supabase.from('inventory_items').insert({
      company_id: profile.company_id,
      sku: itemForm.sku.trim().toUpperCase(),
      name: itemForm.name.trim(),
      category: itemForm.category.trim() || null,
      unit: itemForm.unit.trim() || 'قطعة',
      min_quantity: Number(itemForm.min_quantity) || 0,
      unit_cost: itemForm.unit_cost === '' ? null : Number(itemForm.unit_cost),
    });
    if (error) {
      setMsg({ ok: false, text: /duplicate/i.test(error.message) ? (ar ? 'كود الصنف مستخدم من قبل.' : 'SKU already exists.') : error.message });
      return;
    }
    setItemForm({ sku: '', name: '', category: '', unit: itemForm.unit, min_quantity: '0', unit_cost: '' });
    setMsg({ ok: true, text: ar ? 'تمت إضافة الصنف.' : 'Item added.' });
    await load();
  };

  const addWarehouse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile?.company_id) return;
    setMsg(null);
    const { error } = await supabase.from('warehouses').insert({
      company_id: profile.company_id,
      name: whForm.name.trim(),
      code: whForm.code.trim().toUpperCase(),
      location: whForm.location.trim() || null,
      branch_id: whForm.branch_id || null,
    });
    if (error) {
      setMsg({ ok: false, text: /duplicate/i.test(error.message) ? (ar ? 'كود المخزن مستخدم من قبل.' : 'Code already exists.') : error.message });
      return;
    }
    setWhForm({ name: '', code: '', location: '', branch_id: '' });
    setMsg({ ok: true, text: ar ? 'تمت إضافة المخزن.' : 'Warehouse added.' });
    await load();
  };

  const toggleActive = async (table: 'inventory_items' | 'warehouses', id: string, active: boolean) => {
    const { error } = await supabase.from(table).update({ is_active: !active }).eq('id', id);
    if (error) setMsg({ ok: false, text: error.message });
    await load();
  };

  const exportStock = () => {
    exportToExcelCsv(
      'inventory-stock',
      [ar ? 'الكود' : 'SKU', ar ? 'الصنف' : 'Item', ar ? 'الفئة' : 'Category', ...activeWarehouses.map((w) => w.name), ar ? 'الإجمالي' : 'Total', ar ? 'الحد الأدنى' : 'Min', ar ? 'القيمة' : 'Value'],
      visibleItems.map((i) => [
        i.sku,
        i.name,
        i.category,
        ...activeWarehouses.map((w) => qty(i.id, w.id)),
        qty(i.id),
        i.min_quantity,
        i.unit_cost ? qty(i.id) * i.unit_cost : '',
      ])
    );
  };

  const card = 'bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700';
  const input = 'w-full px-3 py-2 rounded-xl border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm focus:outline-none focus:ring-2 focus:ring-gold-500';
  const btn = 'inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-charcoal-900 dark:bg-gold-500 text-white dark:text-charcoal-950 text-sm font-bold disabled:opacity-50';

  const tabs: { key: Tab; label: string; icon: React.ReactNode; show: boolean }[] = [
    { key: 'stock', label: ar ? 'الأرصدة' : 'Stock', icon: <Boxes className="w-4 h-4" />, show: isStaff },
    { key: 'move', label: ar ? 'حركة جديدة' : 'New movement', icon: <ArrowLeftRight className="w-4 h-4" />, show: isStaff },
    { key: 'history', label: ar ? 'سجل الحركات' : 'History', icon: <History className="w-4 h-4" />, show: isStaff },
    { key: 'custody', label: isStaff ? (ar ? 'العهد' : 'Custody') : ar ? 'عهدتي' : 'My custody', icon: <UserCheck className="w-4 h-4" />, show: true },
    { key: 'items', label: ar ? 'الأصناف' : 'Items', icon: <Package className="w-4 h-4" />, show: isStaff },
    { key: 'warehouses', label: ar ? 'المخازن' : 'Warehouses', icon: <WarehouseIcon className="w-4 h-4" />, show: isStaff },
  ];

  const moveTypes: MoveType[] = canManage
    ? ['in', 'out', 'transfer', 'issue', 'return', 'adjust_in', 'adjust_out']
    : ['in', 'out', 'transfer', 'issue', 'return'];

  return (
    <div className="space-y-5">
      {isStaff && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            { label: ar ? 'الأصناف' : 'Items', value: activeItems.length, icon: <Package className="w-5 h-5" />, go: () => setTab('items') },
            { label: ar ? 'المخازن' : 'Warehouses', value: activeWarehouses.length, icon: <WarehouseIcon className="w-5 h-5" />, go: () => setTab('warehouses') },
            {
              label: ar ? 'قيمة المخزون' : 'Stock value',
              value: fmtNumber(totalValue, 0),
              icon: <Boxes className="w-5 h-5" />,
              go: () => { setTab('stock'); setLowOnly(false); },
            },
            { label: ar ? 'تحت الحد الأدنى' : 'Low stock', value: lowStock.length, icon: <AlertTriangle className="w-5 h-5" />, warn: lowStock.length > 0, go: () => { setTab('stock'); setLowOnly(true); } },
          ].map((s) => (
            <button type="button" onClick={s.go} key={s.label} className={`${card} p-4 flex items-center gap-3 text-start hover:border-gold-500 transition`}>
              <div className={`p-2 rounded-xl ${s.warn ? 'bg-rose-100 text-rose-600 dark:bg-rose-950/50 dark:text-rose-300' : 'bg-gold-500/15 text-gold-600 dark:text-gold-400'}`}>
                {s.icon}
              </div>
              <div>
                <div className="text-xs text-silver-500">{s.label}</div>
                <div className="text-lg font-bold">{s.value}</div>
              </div>
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {tabs
          .filter((t) => t.show)
          .map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => {
                setTab(t.key);
                setMsg(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-semibold border transition ${
                tab === t.key
                  ? 'bg-gold-500 text-charcoal-950 border-gold-500'
                  : 'border-silver-300 dark:border-charcoal-700 hover:bg-silver-100 dark:hover:bg-charcoal-800'
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
      </div>

      {msg && (
        <div
          className={`p-3 rounded-xl text-xs font-medium ${
            msg.ok ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300' : 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300'
          }`}
        >
          {msg.text}
        </div>
      )}

      {tab === 'stock' && isStaff && (
        <div className={`${card} overflow-hidden`}>
          <div className="p-4 flex flex-wrap items-center gap-2 border-b border-silver-200 dark:border-charcoal-700">
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={ar ? 'بحث بالاسم أو الكود أو الفئة' : 'Search'} className={`${input} sm:w-72`} />
            <select value={whFilter} onChange={(e) => setWhFilter(e.target.value)} className={`${input} sm:w-56`}>
              <option value="">{ar ? 'كل المخازن' : 'All warehouses'}</option>
              {activeWarehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
            {lowOnly && (
              <button type="button" onClick={() => setLowOnly(false)} className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300 text-xs font-bold">
                <AlertTriangle className="w-3.5 h-3.5" />{ar ? 'تحت الحد الأدنى فقط ✕' : 'Low stock only ✕'}
              </button>
            )}
            <button type="button" onClick={exportStock} className="ms-auto inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-silver-300 dark:border-charcoal-700 text-xs font-semibold">
              <Download className="w-4 h-4" />
              {ar ? 'تصدير Excel' : 'Export'}
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-silver-50 dark:bg-charcoal-800 text-silver-500 dark:text-silver-300 text-xs">
                <tr>
                  <th className="p-3 text-start">{ar ? 'الصنف' : 'Item'}</th>
                  <th className="p-3 text-start">{ar ? 'الفئة' : 'Category'}</th>
                  {(whFilter ? activeWarehouses.filter((w) => w.id === whFilter) : activeWarehouses).map((w) => (
                    <th key={w.id} className="p-3 text-center">{w.name}</th>
                  ))}
                  {!whFilter && <th className="p-3 text-center">{ar ? 'الإجمالي' : 'Total'}</th>}
                  <th className="p-3 text-center">{ar ? 'الحد الأدنى' : 'Min'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-silver-100 dark:divide-charcoal-800">
                {visibleItems.length === 0 && (
                  <tr>
                    <td colSpan={10} className="p-6 text-center text-silver-500">{ar ? 'لا توجد أصناف.' : 'No items.'}</td>
                  </tr>
                )}
                {visibleItems.map((i) => {
                  const total = qty(i.id);
                  const low = i.min_quantity > 0 && total <= i.min_quantity;
                  return (
                    <tr key={i.id} className={low ? 'bg-rose-50/60 dark:bg-rose-950/20' : ''}>
                      <td className="p-3">
                        <div className="font-semibold">{i.name}</div>
                        <div className="text-[11px] text-silver-500 font-mono">{i.sku}</div>
                      </td>
                      <td className="p-3 text-xs text-silver-500">{i.category || '—'}</td>
                      {(whFilter ? activeWarehouses.filter((w) => w.id === whFilter) : activeWarehouses).map((w) => (
                        <td key={w.id} className="p-3 text-center">{fmt(qty(i.id, w.id))}</td>
                      ))}
                      {!whFilter && (
                        <td className="p-3 text-center font-bold">
                          {fmt(total)} <span className="text-[11px] font-normal text-silver-500">{i.unit}</span>
                        </td>
                      )}
                      <td className="p-3 text-center text-xs">
                        {low ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300 font-semibold">
                            <AlertTriangle className="w-3 h-3" />
                            {fmt(i.min_quantity)}
                          </span>
                        ) : (
                          fmt(i.min_quantity)
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'move' && isStaff && (
        <form onSubmit={submitMove} className={`${card} p-5 space-y-4 max-w-3xl`}>
          <div className="flex flex-wrap gap-2">
            {moveTypes.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setMove({ ...move, type: t })}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                  move.type === t ? 'bg-gold-500 text-charcoal-950 border-gold-500' : 'border-silver-300 dark:border-charcoal-700'
                }`}
              >
                {typeLabel(t)}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">{ar ? 'الصنف' : 'Item'}</label>
              <select required value={move.item_id} onChange={(e) => setMove({ ...move, item_id: e.target.value })} className={input}>
                <option value="">{ar ? 'اختر الصنف' : 'Select item'}</option>
                {activeItems.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name} ({i.sku})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">
                {move.type === 'transfer' ? (ar ? 'من مخزن' : 'From warehouse') : ar ? 'المخزن' : 'Warehouse'}
              </label>
              <select required value={move.warehouse_id} onChange={(e) => setMove({ ...move, warehouse_id: e.target.value })} className={input}>
                <option value="">{ar ? 'اختر المخزن' : 'Select warehouse'}</option>
                {activeWarehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                    {move.item_id ? ` — ${ar ? 'متاح' : 'available'}: ${fmt(qty(move.item_id, w.id))}` : ''}
                  </option>
                ))}
              </select>
            </div>
            {move.type === 'transfer' && (
              <div>
                <label className="block text-xs font-semibold mb-1">{ar ? 'إلى مخزن' : 'To warehouse'}</label>
                <select required value={move.to_warehouse_id} onChange={(e) => setMove({ ...move, to_warehouse_id: e.target.value })} className={input}>
                  <option value="">{ar ? 'اختر المخزن' : 'Select warehouse'}</option>
                  {activeWarehouses
                    .filter((w) => w.id !== move.warehouse_id)
                    .map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                </select>
              </div>
            )}
            {(move.type === 'issue' || move.type === 'return') && (
              <div>
                <label className="block text-xs font-semibold mb-1">{ar ? 'الموظف' : 'Employee'}</label>
                <select required value={move.employee_id} onChange={(e) => setMove({ ...move, employee_id: e.target.value })} className={input}>
                  <option value="">{ar ? 'اختر الموظف' : 'Select employee'}</option>
                  {employees
                    .filter((emp) => emp.is_active)
                    .map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.full_name} ({emp.employee_code})
                      </option>
                    ))}
                </select>
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold mb-1">
                {ar ? 'الكمية' : 'Quantity'} {move.item_id && itemById[move.item_id] ? `(${itemById[move.item_id].unit})` : ''}
              </label>
              <input type="number" required min="0.001" step="any" value={move.quantity} onChange={(e) => setMove({ ...move, quantity: e.target.value })} className={input} />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">{ar ? 'رقم المستند (اختياري)' : 'Reference (optional)'}</label>
              <input maxLength={80} value={move.reference} onChange={(e) => setMove({ ...move, reference: e.target.value })} placeholder="PO-123" className={input} />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold mb-1">{ar ? 'ملاحظات' : 'Notes'}</label>
              <input maxLength={300} value={move.notes} onChange={(e) => setMove({ ...move, notes: e.target.value })} className={input} />
            </div>
          </div>
          <button type="submit" disabled={saving} className={btn}>
            <ArrowLeftRight className="w-4 h-4" />
            {saving ? (ar ? 'جارٍ التسجيل...' : 'Saving...') : ar ? 'تسجيل الحركة' : 'Record movement'}
          </button>
        </form>
      )}

      {tab === 'history' && isStaff && (
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full text-sm">
            <thead className="bg-silver-50 dark:bg-charcoal-800 text-silver-500 dark:text-silver-300 text-xs">
              <tr>
                <th className="p-3 text-start">{ar ? 'التاريخ' : 'Date'}</th>
                <th className="p-3 text-start">{ar ? 'النوع' : 'Type'}</th>
                <th className="p-3 text-start">{ar ? 'الصنف' : 'Item'}</th>
                <th className="p-3 text-start">{ar ? 'المخزن' : 'Warehouse'}</th>
                <th className="p-3 text-center">{ar ? 'الكمية' : 'Qty'}</th>
                <th className="p-3 text-center">{ar ? 'الرصيد بعد' : 'Balance'}</th>
                <th className="p-3 text-start">{ar ? 'تفاصيل' : 'Details'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-silver-100 dark:divide-charcoal-800">
              {movements.length === 0 && (
                <tr>
                  <td colSpan={7} className="p-6 text-center text-silver-500">{ar ? 'لا توجد حركات.' : 'No movements.'}</td>
                </tr>
              )}
              {movements.map((m) => (
                <tr key={m.id}>
                  <td className="p-3 text-xs text-silver-500 whitespace-nowrap" dir="ltr">
                    {fmtDateTime(m.created_at, ar)}
                  </td>
                  <td className="p-3 text-xs">
                    <span className={`px-2 py-0.5 rounded-full font-semibold ${isInbound(m.movement_type) ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300' : 'bg-gold-500/15 text-gold-700 dark:text-gold-300'}`}>
                      {typeLabel(m.movement_type)}
                    </span>
                  </td>
                  <td className="p-3">{itemById[m.item_id]?.name || '—'}</td>
                  <td className="p-3 text-xs">{whById[m.warehouse_id]?.name || '—'}</td>
                  <td className="p-3 text-center font-semibold" dir="ltr">
                    {isInbound(m.movement_type) ? '+' : '−'}
                    {fmt(m.quantity)}
                  </td>
                  <td className="p-3 text-center">{fmt(m.balance_after)}</td>
                  <td className="p-3 text-xs text-silver-500">
                    {[
                      m.related_warehouse_id ? `${ar ? 'مع' : 'with'} ${whById[m.related_warehouse_id]?.name || ''}` : null,
                      m.employee_id ? empById[m.employee_id]?.full_name : null,
                      m.reference,
                      m.notes,
                    ]
                      .filter(Boolean)
                      .join(' · ') || '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'custody' && (
        <div className={`${card} overflow-x-auto`}>
          <div className="p-4 border-b border-silver-200 dark:border-charcoal-700 text-sm font-bold flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-gold-500" />
            {isStaff ? (ar ? 'العهد المسلّمة للموظفين' : 'Items held by employees') : ar ? 'العهدة المسلّمة لك' : 'Items in your custody'}
          </div>
          <table className="w-full text-sm">
            <thead className="bg-silver-50 dark:bg-charcoal-800 text-silver-500 dark:text-silver-300 text-xs">
              <tr>
                {isStaff && <th className="p-3 text-start">{ar ? 'الموظف' : 'Employee'}</th>}
                <th className="p-3 text-start">{ar ? 'الصنف' : 'Item'}</th>
                <th className="p-3 text-center">{ar ? 'الكمية' : 'Qty'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-silver-100 dark:divide-charcoal-800">
              {custody.length === 0 && (
                <tr>
                  <td colSpan={3} className="p-6 text-center text-silver-500">{ar ? 'لا توجد عهد حاليًا.' : 'Nothing in custody.'}</td>
                </tr>
              )}
              {custody
                .filter((c) => isStaff || c.employee_id === employee?.id)
                .map((c) => (
                  <tr key={`${c.employee_id}-${c.item_id}`}>
                    {isStaff && <td className="p-3">{empById[c.employee_id]?.full_name || '—'}</td>}
                    <td className="p-3">{itemById[c.item_id]?.name || '—'}</td>
                    <td className="p-3 text-center font-semibold">
                      {fmt(c.qty)} <span className="text-[11px] font-normal text-silver-500">{itemById[c.item_id]?.unit}</span>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'items' && isStaff && (
        <div className="space-y-4">
          {canManage && (
            <form onSubmit={addItem} className={`${card} p-4 grid grid-cols-2 lg:grid-cols-7 gap-2 items-end`}>
              <input required maxLength={40} placeholder={ar ? 'كود الصنف' : 'SKU'} value={itemForm.sku} onChange={(e) => setItemForm({ ...itemForm, sku: e.target.value })} className={input} dir="ltr" />
              <input required maxLength={160} placeholder={ar ? 'اسم الصنف' : 'Name'} value={itemForm.name} onChange={(e) => setItemForm({ ...itemForm, name: e.target.value })} className={`${input} lg:col-span-2`} />
              <input maxLength={80} placeholder={ar ? 'الفئة' : 'Category'} value={itemForm.category} onChange={(e) => setItemForm({ ...itemForm, category: e.target.value })} className={input} />
              <input required maxLength={20} placeholder={ar ? 'الوحدة' : 'Unit'} value={itemForm.unit} onChange={(e) => setItemForm({ ...itemForm, unit: e.target.value })} className={input} />
              <input type="number" min="0" step="any" placeholder={ar ? 'الحد الأدنى' : 'Min qty'} value={itemForm.min_quantity} onChange={(e) => setItemForm({ ...itemForm, min_quantity: e.target.value })} className={input} title={ar ? 'الحد الأدنى للتنبيه' : 'Low-stock threshold'} />
              <input type="number" min="0" step="any" placeholder={ar ? 'سعر الوحدة' : 'Unit cost'} value={itemForm.unit_cost} onChange={(e) => setItemForm({ ...itemForm, unit_cost: e.target.value })} className={input} />
              <button type="submit" className={`${btn} col-span-2 lg:col-span-7 lg:justify-self-start`}>
                <PackagePlus className="w-4 h-4" />
                {ar ? 'إضافة صنف' : 'Add item'}
              </button>
            </form>
          )}
          <div className={`${card} overflow-x-auto`}>
            <table className="w-full text-sm">
              <thead className="bg-silver-50 dark:bg-charcoal-800 text-silver-500 dark:text-silver-300 text-xs">
                <tr>
                  <th className="p-3 text-start">{ar ? 'الكود' : 'SKU'}</th>
                  <th className="p-3 text-start">{ar ? 'الصنف' : 'Item'}</th>
                  <th className="p-3 text-start">{ar ? 'الفئة' : 'Category'}</th>
                  <th className="p-3 text-center">{ar ? 'الوحدة' : 'Unit'}</th>
                  <th className="p-3 text-center">{ar ? 'الحد الأدنى' : 'Min'}</th>
                  <th className="p-3 text-center">{ar ? 'سعر الوحدة' : 'Cost'}</th>
                  <th className="p-3 text-center">{ar ? 'الحالة' : 'Status'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-silver-100 dark:divide-charcoal-800">
                {items.map((i) => (
                  <tr key={i.id} className={i.is_active ? '' : 'opacity-50'}>
                    <td className="p-3 font-mono text-xs">{i.sku}</td>
                    <td className="p-3 font-semibold">{i.name}</td>
                    <td className="p-3 text-xs text-silver-500">{i.category || '—'}</td>
                    <td className="p-3 text-center text-xs">{i.unit}</td>
                    <td className="p-3 text-center">{fmt(i.min_quantity)}</td>
                    <td className="p-3 text-center">{i.unit_cost ?? '—'}</td>
                    <td className="p-3 text-center">
                      {canManage ? (
                        <button type="button" onClick={() => toggleActive('inventory_items', i.id, i.is_active)} className="text-xs font-semibold text-gold-600 dark:text-gold-400 hover:underline">
                          {i.is_active ? (ar ? 'إيقاف' : 'Deactivate') : ar ? 'تفعيل' : 'Activate'}
                        </button>
                      ) : (
                        <span className="text-xs">{i.is_active ? (ar ? 'نشط' : 'Active') : ar ? 'موقوف' : 'Inactive'}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'warehouses' && isStaff && (
        <div className="space-y-4">
          {canManage && (
            <form onSubmit={addWarehouse} className={`${card} p-4 grid grid-cols-1 sm:grid-cols-5 gap-2 items-end`}>
              <input required maxLength={120} placeholder={ar ? 'اسم المخزن' : 'Name'} value={whForm.name} onChange={(e) => setWhForm({ ...whForm, name: e.target.value })} className={input} />
              <input required maxLength={20} pattern="[A-Za-z0-9_\-]{1,20}" placeholder={ar ? 'الكود (WH-1)' : 'Code (WH-1)'} value={whForm.code} onChange={(e) => setWhForm({ ...whForm, code: e.target.value })} className={input} dir="ltr" />
              <select value={whForm.branch_id} onChange={(e) => setWhForm({ ...whForm, branch_id: e.target.value })} className={input}>
                <option value="">{ar ? 'الفرع (اختياري)' : 'Branch (optional)'}</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
              <input maxLength={200} placeholder={ar ? 'الموقع' : 'Location'} value={whForm.location} onChange={(e) => setWhForm({ ...whForm, location: e.target.value })} className={input} />
              <button type="submit" className={btn}>
                <Plus className="w-4 h-4" />
                {ar ? 'إضافة مخزن' : 'Add warehouse'}
              </button>
            </form>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {warehouses.map((w) => {
              const lines = stock.filter((s) => s.warehouse_id === w.id && s.quantity > 0);
              const value = lines.reduce((a, s) => a + s.quantity * (itemById[s.item_id]?.unit_cost || 0), 0);
              return (
                <div key={w.id} className={`${card} p-4 space-y-2 ${w.is_active ? '' : 'opacity-50'}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-bold flex items-center gap-1.5">
                        <WarehouseIcon className="w-4 h-4 text-gold-500" />
                        {w.name}
                      </div>
                      <div className="text-[11px] text-silver-500 font-mono">{w.code}</div>
                    </div>
                    {canManage && (
                      <button type="button" onClick={() => toggleActive('warehouses', w.id, w.is_active)} className="text-xs font-semibold text-gold-600 dark:text-gold-400 hover:underline">
                        {w.is_active ? (ar ? 'إيقاف' : 'Deactivate') : ar ? 'تفعيل' : 'Activate'}
                      </button>
                    )}
                  </div>
                  <div className="text-xs text-silver-500">
                    {[branches.find((b) => b.id === w.branch_id)?.name, w.location].filter(Boolean).join(' · ') || '—'}
                  </div>
                  <div className="flex gap-4 text-xs">
                    <span>
                      {ar ? 'أصناف' : 'Items'}: <b>{lines.length}</b>
                    </span>
                    <span>
                      {ar ? 'القيمة' : 'Value'}: <b>{fmtNumber(value, 0)}</b>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
