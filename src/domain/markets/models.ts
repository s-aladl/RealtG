/**
 * Housing market figures for U.S. areas from Zillow Research and the Redfin Data Center, as the
 * statistics server publishes them (statistics-server/README.md). Areas use the shared CensusArea
 * shape once read; published series are compact (consecutive months from `start`).
 */
import type { StatisticsManifest } from '@/domain/statistics/models';

export type MarketDatasetId = 'zillow' | 'redfin';

/**
 * What a number is, so different measures are never mixed or compared as if they were the same:
 * a model's estimate of homes' worth, prices of completed sales, asking prices of listings, rents,
 * forecasts, and market activity (counts, days, ratios).
 */
export type MetricKind = 'estimated_value' | 'sale_price' | 'asking_price' | 'rent' | 'forecast' | 'activity';

/** `zip_code`, `city`, `county`, `metro_area`, `state`, `nation`. */
export type MarketLevel = 'zip_code' | 'city' | 'county' | 'metro_area' | 'state' | 'nation';

/** A source file's fingerprint when it was imported. */
export interface UpstreamFile {
  etag: string | null;
  lastModified: string | null;
  bytes: number | null;
  sha256?: string;
}

/** One imported source file (a table). */
export interface MarketTable {
  table: string;
  title: string | null;
  topic: string;
  level: MarketLevel;
  /** e.g. "Monthly", "Rolling 3 Months". */
  frequency: string | null;
  /** The source's download page. */
  url: string;
  file: string;
  areas: number;
  observations: number;
  firstDate: string;
  lastDate: string;
  upstream: UpstreamFile | null;
}

export interface MarketManifest extends StatisticsManifest {
  dataset: MarketDatasetId;
  title: string;
  currency: 'USD';
  paths: { geography: string; zips: string; cities: string };
  datasets: MarketTable[];
  metrics: Record<string, { label: string; unit: string; kind: MetricKind }>;
  topics: { topic: string; label: string }[];
  notes: string[];
  coverage: { areas: Partial<Record<MarketLevel, number>>; observations: number; firstDate: string; lastDate: string };
}

/** A series as published: monthly values from `start` ("YYYY-MM"), null for months without a value. */
export interface PublishedMarketSeries {
  metric: string;
  dimensions: Record<string, string>;
  unit: string;
  source: string;
  start: string;
  values: (number | null)[];
}

export interface PublishedMarketArea {
  id: string;
  level: MarketLevel;
  code: string;
  name: string;
  /** Containing areas with published figures, most local first. */
  parents: string[];
  series: PublishedMarketSeries[];
}

/** One entry of `cities/<state FIPS>.json`. `county` tells apart cities of the same name in a state. */
export interface MarketCity {
  id: string;
  name: string;
  county?: string;
}
