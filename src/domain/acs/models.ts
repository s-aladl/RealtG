/**
 * ACS manifest types. Areas use the shared CensusArea shape, with a published
 * 90% margin of error on each estimate. Published format: statistics-server/README.md ("HTTP interface").
 */
import type { StatisticsManifest } from '@/domain/statistics/models';

export interface AcsDataset {
  /** ACS table id, e.g. `B25077` or `DP04`. */
  table: string;
  title: string | null;
  topic: string;
  frequency: string | null;
  /** End years of the imported 5-year periods, e.g. `[2014, 2019, 2024]`. */
  years: number[];
  url: string;
}

export interface AcsManifest extends StatisticsManifest {
  paths: { geography: string; places: string };
  datasets: AcsDataset[];
}

/** One entry of `places/<state FIPS>.json`: a place (city, town, village, CDP) with published statistics. */
export interface AcsPlace {
  id: string;
  name: string;
}

/** `zip_code_area`, `place`, `county`, `metro_area`, `state`, `nation`. */
export type AcsLevel = 'zip_code_area' | 'place' | 'county' | 'metro_area' | 'state' | 'nation';
