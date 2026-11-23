/**
 * Statistics Canada area statistics, as published by `statistics-server/statcan/importer.py`
 * (see statistics-server/STATCAN.md). These describe areas, never individual properties,
 * and are kept apart from listings and their statistics.
 */
import type { StatisticsManifest } from '@/domain/statistics/models';

export type StatcanTopic = 'prices' | 'rent' | 'income' | 'affordability' | 'ownership' | 'property' | 'population' | 'construction';

export interface StatcanDataset {
  productId: number;
  /** Statistics Canada table number, e.g. `18-10-0205-01`. */
  table: string;
  title: string | null;
  topic: StatcanTopic | string;
  /** `Monthly`, `Quarterly`, `Annual`, `Occasional` (census)… */
  frequency: string | null;
  released: string | null;
  imported: string | null;
  url: string;
}

export interface StatcanManifest extends StatisticsManifest {
  paths: { geographies: string; geography: string; disseminationAreas: string };
  datasets: StatcanDataset[];
}
