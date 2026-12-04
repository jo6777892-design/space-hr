// One-shot "open this thing" hint passed from the home screen to the page it navigates to.
// e.g. setNavFocus({ inventoryTab: 'stock', warehouseId }) then onNavigate('inventory').
// Pages read it with useNavFocus() during their first render; it is cleared after mount.

import { useEffect, useState } from 'react';

export interface NavFocus {
  branchId?: string;
  inventoryTab?: 'stock' | 'move' | 'history' | 'custody' | 'items' | 'warehouses';
  warehouseId?: string;
  lowStockOnly?: boolean;
}

let pending: NavFocus | null = null;

export const setNavFocus = (focus: NavFocus) => {
  pending = focus;
};

export function useNavFocus(): NavFocus | null {
  const [focus] = useState<NavFocus | null>(() => pending);
  useEffect(() => {
    pending = null;
  }, []);
  return focus;
}
