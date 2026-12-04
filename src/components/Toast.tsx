import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';

export type ToastKind = 'success' | 'error' | 'warning' | 'info';
interface ToastItem {
  id: number;
  kind: ToastKind;
  text: string;
}

const EVENT = 'space-hr:toast';
let seq = 0;

/** Show a small message at the top that disappears on its own. Callable from anywhere. */
export function toast(text: string, kind: ToastKind = 'success') {
  const shown = localizeServerError(text);
  const k = shown !== text ? 'error' : kind;
  window.dispatchEvent(new CustomEvent<ToastItem>(EVENT, { detail: { id: ++seq, kind: k, text: shown } }));
}

/** Plan-limit errors come from the database in English; show them in Arabic when the app is in Arabic. */
function localizeServerError(text: string): string {
  if (typeof document === 'undefined' || document.documentElement.lang !== 'ar') return text;
  const emp = text.match(/Employee limit \((\d+)\) reached/);
  if (emp) return `وصلت للحد الأقصى للموظفين في باقتك (${emp[1]} موظف). رقّي الباقة من صفحة "الاشتراك" عشان تضيف أكتر.`;
  const br = text.match(/Branch limit \((\d+)\) reached/);
  if (br) return `وصلت للحد الأقصى للفروع في باقتك (${br[1]}). رقّي الباقة من صفحة "الاشتراك" عشان تضيف فرع جديد.`;
  return text;
}

type MessageLike = string | { kind?: string; type?: string; text: string } | null | undefined;

const guessKind = (text: string): ToastKind =>
  /تعذر|فشل|خطأ|غير مسموح|لازم|يجب|failed|could not|error|invalid|not allowed|denied/i.test(text) ? 'error' : 'success';

/** Turns a page's existing message state into a toast whenever it changes. */
export function useToastMessage(message: MessageLike) {
  useEffect(() => {
    if (!message) return;
    if (typeof message === 'string') {
      toast(message, guessKind(message));
      return;
    }
    const k = message.kind || message.type;
    toast(message.text, k === 'error' || k === 'err' ? 'error' : k === 'warning' ? 'warning' : k === 'info' ? 'info' : 'success');
  }, [message]);
}

const styles: Record<ToastKind, { box: string; icon: JSX.Element }> = {
  success: { box: 'border-emerald-200 dark:border-emerald-800', icon: <CheckCircle2 className="w-5 h-5 text-emerald-600" /> },
  error: { box: 'border-rose-200 dark:border-rose-800', icon: <XCircle className="w-5 h-5 text-rose-600" /> },
  warning: { box: 'border-amber-200 dark:border-amber-800', icon: <AlertTriangle className="w-5 h-5 text-amber-600" /> },
  info: { box: 'border-sky-200 dark:border-sky-800', icon: <Info className="w-5 h-5 text-sky-600" /> },
};

export function Toaster() {
  const [items, setItems] = useState<ToastItem[]>([]);

  useEffect(() => {
    const onToast = (e: Event) => {
      const item = (e as CustomEvent<ToastItem>).detail;
      setItems((list) => [...list.slice(-3), item]);
      window.setTimeout(() => setItems((list) => list.filter((t) => t.id !== item.id)), item.kind === 'error' ? 6000 : 3800);
    };
    window.addEventListener(EVENT, onToast);
    return () => window.removeEventListener(EVENT, onToast);
  }, []);

  if (!items.length) return null;
  return (
    <div className="fixed top-3 inset-x-3 sm:inset-x-auto sm:end-4 sm:w-96 z-[60] flex flex-col gap-2 no-print" role="status" aria-live="polite">
      {items.map((item) => (
        <div
          key={item.id}
          className={`animate-toast-in flex items-start gap-3 bg-white dark:bg-charcoal-900 border ${styles[item.kind].box} rounded-2xl shadow-xl p-3 text-sm text-charcoal-900 dark:text-silver-100`}
        >
          <span className="shrink-0 mt-0.5">{styles[item.kind].icon}</span>
          <span className="flex-1 leading-relaxed">{item.text}</span>
          <button type="button" onClick={() => setItems((l) => l.filter((t) => t.id !== item.id))} className="shrink-0 p-0.5 text-silver-400 hover:text-charcoal-900 dark:hover:text-white" aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>
      ))}
    </div>
  );
}
