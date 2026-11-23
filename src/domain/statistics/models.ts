/**
 * Area statistics as published by the import scripts (statistics-server/statcan/importer.py, statistics-server/acs/importer.py):
 * the same area and series shape for both countries, so one dashboard reads them. These describe
 * areas, never individual properties, and are kept apart from listings and their statistics.
 */

/** What the market dashboard needs from any published statistics (Statistics Canada, U.S. Census Bureau ACS). */
export interface StatisticsManifest {
  version: string;
  generated: string;
  licence: { name: string; url: string };
  attribution: string;
  datasets: { table: string; title: string | null; topic: string; frequency: string | null; url: string }[];
  metrics: Record<string, { label: string; unit: string }>;
  statuses: Record<string, string>;
}

/** Statistics Canada: `province`, `census_subdivision`, `census_metropolitan_area`, `forward_sortation_area`…; U.S. ACS: `state`, `county`, `place`, `zip_code_area`… */
export type AreaLevel = string;

export interface CensusGeography {
  /** e.g. `ca-csd-3539036`, `ca-fsa-N6A` (Statistics Canada) or `us-zcta-78701`, `us-state-48` (ACS). */
  id: string;
  level: AreaLevel;
  code: string;
  name: string;
  /** Containing areas, as published (ACS: most local first). */
  parents: string[];
}

/**
 * `[reference date, value, status symbol, margin of error]`; the value is null when the agency did not
 * publish one. Survey estimates (U.S. ACS) carry their 90% margin of error; Statistics Canada values have none.
 */
export type StatPoint = [refDate: string, value: number | null, status: string | null, moe?: number | null];

export interface StatSeries {
  metric: string;
  /** Breakdown labels, e.g. `{ "Type of unit": "Two bedroom units" }`; empty when none. */
  dimensions: Record<string, string>;
  unit: string;
  /** Source table number. */
  source: string;
  /** Boundary year of the area in this table. */
  boundaries: string;
  points: StatPoint[];
}

export interface CensusArea extends CensusGeography {
  series: StatSeries[];
}
