import { Calculator, Database, type LucideIcon } from 'lucide-react';
import type { DashboardView } from '@/hooks/useDashboardState';

/** Each view's right-hand panel, as the buttons that open its drawer name it. */
export const PANELS: Record<DashboardView, { label: string; icon: LucideIcon }> = {
  listings: { label: 'Sources', icon: Database },
  market: { label: 'Calculators', icon: Calculator },
};
