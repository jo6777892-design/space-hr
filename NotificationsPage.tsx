import { useEffect, useState } from 'react';
import { CheckCheck } from 'lucide-react';
import { supabase } from './supabase';
import { useAuth } from './AuthContext';
import { NotificationItem } from './database';

export function NotificationsPage({ onUpdated }: { onUpdated: () => void }) {
  const { t, locale } = useAuth();
  const [items, setItems] = useState<NotificationItem[]>([]);

  const load = async () => {
    const { data } = await supabase
      .from('notifications')
      .select('*')
      .order('created_at', { ascending: false });
    setItems((data as NotificationItem[]) || []);
  };

  useEffect(() => {
    load();
  }, []);

  const markRead = async (id: string) => {
    await supabase.from('notifications').update({ is_read: true }).eq('id', id);
    await load();
    onUpdated();
  };

  return (
    <div className="bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700 divide-y divide-slate-100">
      {items.length === 0 ? (
        <div className="p-6 text-center text-sm text-slate-400">{t.common.noData}</div>
      ) : (
        items.map((n) => (
          <div
            key={n.id}
            className={`p-4 flex items-start justify-between gap-4 ${n.is_read ? 'opacity-65' : 'bg-gold-500/10/30'}`}
          >
            <div>
              <h4 className="font-semibold text-sm text-charcoal-900 dark:text-white">{n.title}</h4>
              <p className="text-sm text-silver-500 dark:text-silver-300 mt-0.5">{n.body}</p>
              <span className="text-xs text-slate-400 mt-1 block">
                {new Date(n.created_at).toLocaleString()}
              </span>
            </div>
            {!n.is_read && (
              <button
                type="button"
                onClick={() => markRead(n.id)}
                className="inline-flex items-center gap-1 text-xs text-gold-600 dark:text-gold-400 hover:underline shrink-0"
              >
                <CheckCheck className="w-4 h-4" />
                {locale === 'ar' ? 'تحديد كمقروء' : 'Mark read'}
              </button>
            )}
          </div>
        ))
      )}
    </div>
  );
}
