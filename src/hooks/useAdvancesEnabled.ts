import { useSyncExternalStore } from 'react';
import { supabase } from '../../supabase';

// Company switch for the salary-advance page. Only the accountant can flip it (server-enforced);
// everyone else sees the page only while it is on.
let enabled = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export const advancesEnabledNow = () => enabled;

export function setAdvancesEnabledLocal(next: boolean) {
  if (enabled === next) return;
  enabled = next;
  emit();
}

export async function refreshAdvancesEnabled() {
  const { data, error } = await supabase.rpc('company_advances_enabled');
  setAdvancesEnabledLocal(!error && data === true);
}

export function useAdvancesEnabled(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => enabled,
    () => enabled,
  );
}
