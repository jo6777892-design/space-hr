import { useEffect, useState } from 'react';
import { AlertTriangle, Boxes, Building2, ChevronLeft, ChevronRight, MapPin, Package, Plus, Users, Warehouse as WarehouseIcon } from 'lucide-react';
import { supabase } from '../../supabase';
import { useAuth } from '../../AuthContext';
import { Branch } from '../../database';
import { PageKey } from '../config/rbac';
import { setNavFocus } from '../utils/navFocus';
import { fmtNumber } from '../utils/format';
import { BranchDetails } from './BranchDetails';
import { EmptyState, Skeleton } from './Feedback';

type Wh = { id: string; name: string; branch_id: string | null };
type Item = { id: string; min_quantity: number; unit_cost: number | null };
type Stock = { warehouse_id: string; item_id: string; quantity: number };

const card = 'bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700';

/** Home screen for the platform owner and company owners: branches and the store, instead of the punch button. */
export function OwnerHome({ onNavigate }: { onNavigate?: (page: PageKey) => void }) {
  const { profile, company, locale } = useAuth();
  const ar = locale === 'ar';
  const isPlatform = profile?.role === 'owner';
  const tz = company?.timezone || 'Africa/Cairo';
  const Chevron = ar ? ChevronLeft : ChevronRight;

  const [loading, setLoading] = useState(true);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [companies, setCompanies] = useState<Record<string, string>>({});
  const [staffCount, setStaffCount] = useState<Record<string, number>>({});
  const [presentCount, setPresentCount] = useState<Record<string, number>>({});
  const [logos, setLogos] = useState<Record<string, string>>({});
  const [warehouses, setWarehouses] = useState<Wh[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [stock, setStock] = useState<Stock[]>([]);
  const [open, setOpen] = useState<Branch | null>(null);

  const load = async () => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
    const [brs, emps, att, comps, whs, its, stk] = await Promise.all([
      supabase.from('branches').select('*').order('name'),
      supabase.from('employees').select('branch_id').eq('is_active', true),
      supabase.from('attendance_logs').select('branch_id, status').eq('work_date', today),
      isPlatform ? supabase.from('companies').select('id, name') : Promise.resolve({ data: [] }),
      !isPlatform ? supabase.from('warehouses').select('id, name, branch_id').eq('is_active', true).order('name') : Promise.resolve({ data: [] }),
      !isPlatform ? supabase.from('inventory_items').select('id, min_quantity, unit_cost').eq('is_active', true) : Promise.resolve({ data: [] }),
      !isPlatform ? supabase.from('inventory_stock').select('warehouse_id, item_id, quantity') : Promise.resolve({ data: [] }),
    ]);
    const list = ((brs.data as Branch[]) || []).filter((b) => b.is_active !== false);
    setBranches(list);
    const sc: Record<string, number> = {};
    ((emps.data as { branch_id: string | null }[]) || []).forEach((e) => e.branch_id && (sc[e.branch_id] = (sc[e.branch_id] || 0) + 1));
    setStaffCount(sc);
    const pc: Record<string, number> = {};
    ((att.data as { branch_id: string | null; status: string }[]) || []).forEach(
      (a) => a.branch_id && (a.status === 'present' || a.status === 'late') && (pc[a.branch_id] = (pc[a.branch_id] || 0) + 1)
    );
    setPresentCount(pc);
    const cm: Record<string, string> = {};
    ((comps.data as { id: string; name: string }[]) || []).forEach((c) => (cm[c.id] = c.name));
    setCompanies(cm);
    setWarehouses((whs.data as Wh[]) || []);
    setItems((its.data as Item[]) || []);
    setStock((stk.data as Stock[]) || []);

    const withLogo = list.filter((b) => b.logo_path);
    if (withLogo.length) {
      const { data } = await supabase.storage.from('company-logos').createSignedUrls(withLogo.map((b) => b.logo_path!), 3600);
      const map: Record<string, string> = {};
      (data || []).forEach((d, i) => d.signedUrl && (map[withLogo[i].id] = d.signedUrl));
      setLogos(map);
    }
    setLoading(false);
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id]);

  const go = (page: PageKey, focus?: Parameters<typeof setNavFocus>[0]) => {
    if (focus) setNavFocus(focus);
    onNavigate?.(page);
  };

  const qty = (itemId: string, whId?: string) =>
    stock.filter((s) => s.item_id === itemId && (!whId || s.warehouse_id === whId)).reduce((a, s) => a + Number(s.quantity || 0), 0);
  const lowStock = items.filter((i) => i.min_quantity > 0 && qty(i.id) <= i.min_quantity).length;
  const stockValue = items.reduce((a, i) => a + qty(i.id) * Number(i.unit_cost || 0), 0);
  const branchName = (id: string | null) => branches.find((b) => b.id === id)?.name;

  if (loading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-5 w-24" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-28" />)}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Branches */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-bold flex items-center gap-2"><Building2 className="w-5 h-5 text-gold-500" />{ar ? `الفروع (${branches.length})` : `Branches (${branches.length})`}</h2>
          {!isPlatform && (
            <button type="button" onClick={() => go('employees', { branchId: 'new' })} className="inline-flex items-center gap-1 text-xs font-bold text-gold-600 dark:text-gold-400 hover:underline">
              <Plus className="w-4 h-4" />{ar ? 'فرع جديد' : 'New branch'}
            </button>
          )}
        </div>
        {branches.length === 0 ? (
          <div className={card}>
            <EmptyState
              icon={<Building2 className="w-8 h-8" />}
              title={ar ? 'لسه مفيش فروع' : 'No branches yet'}
              hint={ar ? 'أضف أول فرع وحدد موقعه عشان الموظفين يبصموا منه.' : 'Add your first branch and set its location for punches.'}
              action={!isPlatform ? { label: ar ? 'إضافة فرع' : 'Add branch', onClick: () => go('employees', { branchId: 'new' }) } : undefined}
            />
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {branches.map((b) => {
              const staff = staffCount[b.id] || 0;
              const present = presentCount[b.id] || 0;
              const pct = staff ? Math.round((present / staff) * 100) : 0;
              return (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setOpen(b)}
                  className={`${card} p-4 text-start hover:border-gold-500 hover:-translate-y-0.5 active:scale-[0.99] transition group`}
                >
                  <div className="flex items-center gap-3">
                    <span className="w-12 h-12 shrink-0 rounded-xl bg-silver-100 dark:bg-charcoal-800 border border-silver-200 dark:border-charcoal-700 flex items-center justify-center overflow-hidden">
                      {logos[b.id] ? <img src={logos[b.id]} alt="" className="max-w-full max-h-full object-contain p-1 bg-white" /> : <Building2 className="w-6 h-6 text-gold-500" />}
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="font-bold truncate">{b.name}</div>
                      <div className="text-[11px] text-silver-500 truncate">
                        {isPlatform && companies[b.company_id] ? `${companies[b.company_id]} · ` : ''}
                        <span className="font-mono" dir="ltr">{b.code}</span>
                        {b.require_geofence && b.geofence_lat ? <MapPin className="inline w-3 h-3 ms-1 text-emerald-600" /> : null}
                      </div>
                    </div>
                    <Chevron className="w-4 h-4 text-silver-400 group-hover:text-gold-500" />
                  </div>
                  <div className="mt-3 flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-1 text-silver-500"><Users className="w-3.5 h-3.5" />{ar ? `${staff} موظف` : `${staff} staff`}</span>
                    <span className="tabular-nums font-semibold">{ar ? `حاضر ${present}/${staff}` : `${present}/${staff} in`}</span>
                  </div>
                  <div className="mt-1.5 h-1.5 rounded-full bg-silver-100 dark:bg-charcoal-800 overflow-hidden">
                    <div className="h-full rounded-full bg-emerald-500" style={{ width: `${pct}%` }} />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Inventory (company owners only: each company's store is private to it) */}
      {!isPlatform && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-bold flex items-center gap-2"><Package className="w-5 h-5 text-gold-500" />{ar ? 'المخزن' : 'Inventory'}</h2>
            <button type="button" onClick={() => go('inventory', { inventoryTab: 'move' })} className="inline-flex items-center gap-1 text-xs font-bold text-gold-600 dark:text-gold-400 hover:underline">
              <Plus className="w-4 h-4" />{ar ? 'حركة جديدة' : 'New movement'}
            </button>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              { label: ar ? 'الأصناف' : 'Items', value: items.length, icon: <Package className="w-5 h-5" />, onClick: () => go('inventory', { inventoryTab: 'items' }) },
              { label: ar ? 'المخازن' : 'Warehouses', value: warehouses.length, icon: <WarehouseIcon className="w-5 h-5" />, onClick: () => go('inventory', { inventoryTab: 'warehouses' }) },
              { label: ar ? 'قيمة المخزون' : 'Stock value', value: `${fmtNumber(stockValue, 0)}${ar ? ' ج.م' : ''}`, icon: <Boxes className="w-5 h-5" />, onClick: () => go('inventory', { inventoryTab: 'stock' }) },
              { label: ar ? 'تحت الحد الأدنى' : 'Low stock', value: lowStock, icon: <AlertTriangle className="w-5 h-5" />, warn: lowStock > 0, onClick: () => go('inventory', { inventoryTab: 'stock', lowStockOnly: true }) },
            ].map((s) => (
              <button key={s.label} type="button" onClick={s.onClick} className={`${card} p-4 flex items-center gap-3 text-start hover:border-gold-500 transition`}>
                <span className={`p-2 rounded-xl ${s.warn ? 'bg-rose-100 text-rose-600 dark:bg-rose-950/50 dark:text-rose-300' : 'bg-gold-500/15 text-gold-600 dark:text-gold-400'}`}>{s.icon}</span>
                <span className="min-w-0">
                  <span className="block text-xs text-silver-500">{s.label}</span>
                  <span className="block text-lg font-bold tabular-nums truncate">{s.value}</span>
                </span>
              </button>
            ))}
          </div>
          {warehouses.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {warehouses.map((w) => {
                const whItems = items.filter((i) => qty(i.id, w.id) > 0).length;
                return (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => go('inventory', { inventoryTab: 'stock', warehouseId: w.id })}
                    className={`${card} px-4 py-3 flex items-center gap-3 text-start hover:border-gold-500 transition`}
                  >
                    <WarehouseIcon className="w-5 h-5 text-gold-500 shrink-0" />
                    <span className="flex-1 min-w-0">
                      <span className="block font-semibold text-sm truncate">{w.name}</span>
                      <span className="block text-[11px] text-silver-500 truncate">
                        {[branchName(w.branch_id), ar ? `${whItems} صنف` : `${whItems} items`].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                    <Chevron className="w-4 h-4 text-silver-400" />
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      {open && (
        <BranchDetails
          branch={open}
          companyName={isPlatform ? companies[open.company_id] : undefined}
          onClose={() => setOpen(null)}
          onChanged={load}
          onNavigate={onNavigate}
        />
      )}
    </div>
  );
}
