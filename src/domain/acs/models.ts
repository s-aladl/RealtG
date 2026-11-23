/**
 * U.S. Census Bureau American Community Survey (ACS) 5-year estimates, as published by
 * `statistics-server/acs/importer.py` (see statistics-server/ACS.md). Areas use the same shape as Statistics Canada
 * areas (`CensusArea`), so the market dashboard reads both. Each point carries its 90% margin of
 * error. These describe areas, never properties, and are kept apart from listings.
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
