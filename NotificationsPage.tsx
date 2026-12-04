import { useEffect, useState } from 'react';
import { CheckCheck } from 'lucide-react';
import { supabase } from './supabase';
import { useAuth } from './AuthContext';
import { NotificationItem } from './database';
import { fmtDateTime } from './src/utils/format';
import { EmptyState } from './src/components/Feedback';
import { PushToggle } from './src/components/PushToggle';

export function NotificationsPage({ onUpdated }: { onUpdated: () => void }) {
  const { locale } = useAuth();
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
    <div className="space-y-4">
    <PushToggle compact />
    <div className="bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700 divide-y divide-slate-100 dark:divide-charcoal-800">
      {items.length === 0 ? (
        <EmptyState title={locale === 'ar' ? 'مفيش إشعارات' : 'You are all caught up'} hint={locale === 'ar' ? 'أي جديد في الإجازات أو المرتبات هيوصلك هنا.' : 'Leave and payroll updates will appear here.'} />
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
                {fmtDateTime(n.created_at, locale === 'ar')}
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
    </div>
  );
}
