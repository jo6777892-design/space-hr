import React from 'react';
import { Inbox } from 'lucide-react';

/** Grey shimmering placeholder shown while data loads. */
export function Skeleton({ className = '' }: { className?: string }) {
  return (
    <div
      className={`rounded-lg bg-silver-200 dark:bg-charcoal-800 bg-[linear-gradient(90deg,transparent,rgba(255,255,255,0.55),transparent)] dark:bg-[linear-gradient(90deg,transparent,rgba(255,255,255,0.06),transparent)] bg-no-repeat [background-size:400px_100%] animate-shimmer ${className}`}
    />
  );
}

export function SkeletonRows({ rows = 4 }: { rows?: number }) {
  return (
    <div className="p-4 space-y-3">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-3">
          <Skeleton className="w-9 h-9 rounded-full shrink-0" />
          <Skeleton className="h-4 flex-1" />
          <Skeleton className="h-4 w-20" />
        </div>
      ))}
    </div>
  );
}

/** Friendly "nothing here yet" block with an optional action. */
export function EmptyState({
  title,
  hint,
  icon,
  action,
}: {
  title: string;
  hint?: string;
  icon?: React.ReactNode;
  action?: { label: string; onClick: () => void };
}) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-10 px-4">
      <div className="relative mb-3">
        <div className="absolute inset-0 rounded-full bg-gold-500/15 blur-xl" />
        <div className="relative w-16 h-16 rounded-2xl bg-silver-100 dark:bg-charcoal-800 border border-silver-200 dark:border-charcoal-700 flex items-center justify-center text-gold-500">
          {icon || <Inbox className="w-8 h-8" />}
        </div>
      </div>
      <p className="font-bold text-charcoal-900 dark:text-silver-100">{title}</p>
      {hint && <p className="text-xs text-silver-500 dark:text-silver-400 mt-1 max-w-xs leading-relaxed">{hint}</p>}
      {action && (
        <button
          type="button"
          onClick={action.onClick}
          className="mt-4 px-4 py-2 rounded-xl bg-charcoal-900 dark:bg-gold-500 text-white dark:text-charcoal-950 text-sm font-bold"
        >
          {action.label}
        </button>
      )}
    </div>
  );
}

const AVATAR_COLORS = ['bg-sky-600', 'bg-emerald-600', 'bg-violet-600', 'bg-rose-600', 'bg-amber-600', 'bg-teal-600', 'bg-indigo-600', 'bg-fuchsia-600'];

/** Round avatar with the person's initials, colour fixed per name. */
export function Avatar({ name, size = 'md' }: { name?: string | null; size?: 'sm' | 'md' | 'lg' }) {
  const clean = (name || '?').trim();
  const parts = clean.split(/\s+/);
  const initials = (parts[0]?.[0] || '?') + (parts.length > 1 ? parts[1][0] : '');
  let hash = 0;
  for (const ch of clean) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const color = AVATAR_COLORS[hash % AVATAR_COLORS.length];
  const dims = { sm: 'w-7 h-7 text-[11px]', md: 'w-9 h-9 text-xs', lg: 'w-16 h-16 text-xl' }[size];
  return (
    <span className={`${dims} ${color} shrink-0 rounded-full text-white font-bold inline-flex items-center justify-center uppercase select-none`} aria-hidden="true">
      {initials}
    </span>
  );
}
