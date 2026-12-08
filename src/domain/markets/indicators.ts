/**
 * Figures calculated from published market series: appreciation over 1, 5 and 10 years, price to
 * rent, gross rental yield, home value to income, and how a search's listings compare with area
 * benchmarks. Each figure uses published values only, for stated dates; when an input is missing the
 * figure is unavailable (null), never estimated. These describe areas, not any listed property.
 */
import type { CensusArea, StatSeries } from '@/domain/statistics/models';
import { latestPoint, observedPoints, type ObservedPoint } from '@/domain/statistics/series';
import type { MarketCity, MarketTable, PublishedMarketArea, PublishedMarketSeries } from './models';

/** "2026-10" + n months. */
export function shiftMonth(date: string, months: number): string {
  const index = Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1 + months;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}

/** Published compact series → the shared shape: one point per month, null where the source has no value. */
export function expandSeries(series: PublishedMarketSeries): StatSeries {
  return {
    metric: series.metric,
    dimensions: series.dimensions ?? {},
    unit: series.unit,
    source: series.source,
    boundaries: '',
    points: series.values.map((value, i) => [shiftMonth(series.start, i), value ?? null, null]),
  };
}

export function expandArea(area: PublishedMarketArea): CensusArea {
  return { id: area.id, level: area.level, code: area.code, name: area.name, parents: area.parents, series: area.series.map(expandSeries) };
}

export const isMarketCityList = (value: unknown): value is MarketCity[] =>
  Array.isArray(value) && value.every((entry) => entry && typeof entry.id === 'string' && typeof entry.name === 'string');

export function pointAt(series: StatSeries, date: string): ObservedPoint | null {
  const point = series.points.find(([d]) => d === date);
  return point && point[1] != null ? { date, value: point[1], status: point[2] } : null;
}

export interface Appreciation {
  years: number;
  from: ObservedPoint;
  to: ObservedPoint;
  /** Total change in percent. */
  change: number;
  /** Compound yearly rate in percent. */
  annualized: number;
}

/** Change from the same month `years` years before the newest value; null unless both months are published. */
export function appreciation(series: StatSeries, years: number): Appreciation | null {
  const to = latestPoint(series);
  if (!to || !/^\d{4}-\d{2}$/.test(to.date)) return null;
  const from = pointAt(series, shiftMonth(to.date, -12 * years));
  if (!from || from.value <= 0 || to.value <= 0) return null;
  return { years, from, to, change: (to.value / from.value - 1) * 100, annualized: ((to.value / from.value) ** (1 / years) - 1) * 100 };
}

/** The newest month both series publish. */
export function latestCommonMonth(a: StatSeries, b: StatSeries): string | null {
  const other = new Map(b.points.filter(([, value]) => value != null).map(([date]) => [date, true]));
  for (let i = a.points.length - 1; i >= 0; i--) {
    const [date, value] = a.points[i];
    if (value != null && other.has(date)) return date;
  }
  return null;
}

export interface PriceToRent {
  date: string;
  value: number;
  /** Monthly rent. */
  rent: number;
  /** Value ÷ a year of rent. */
  ratio: number;
  /** A year of rent ÷ value, in percent, before any costs (taxes, insurance, maintenance, vacancy). */
  grossYield: number;
}

/** Price to rent and gross yield from a value series and a rent series of the same area, for the newest month both publish. */
export function priceToRent(valueSeries: StatSeries, rentSeries: StatSeries): PriceToRent | null {
  const date = latestCommonMonth(valueSeries, rentSeries);
  const value = date && pointAt(valueSeries, date);
  const rent = date && pointAt(rentSeries, date);
  if (!date || !value || !rent || value.value <= 0 || rent.value <= 0) return null;
  return { date, value: value.value, rent: rent.value, ratio: value.value / (rent.value * 12), grossYield: ((rent.value * 12) / value.value) * 100 };
}

/** A price series of its own: value ÷ yearly rent for every month both publish (for the history chart). */
export function priceToRentSeries(valueSeries: StatSeries, rentSeries: StatSeries): ObservedPoint[] {
  const rents = new Map(observedPoints(rentSeries).map((point) => [point.date, point.value]));
  return observedPoints(valueSeries).flatMap((point) => {
    const rent = rents.get(point.date);
    return rent && rent > 0 ? [{ date: point.date, value: point.value / (rent * 12), status: null }] : [];
  });
}

/** How far `value` is above (+) or below (−) `benchmark`, in percent. */
export function differenceFrom(value: number, benchmark: number): number | null {
  return benchmark > 0 ? ((value - benchmark) / benchmark) * 100 : null;
}

/** Median of the numbers, or null when there are none. */
export function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export interface ListingSummary {
  /** Homes with an asking price (lots and land excluded). */
  count: number;
  medianPrice: number | null;
  /** Homes with an asking price and living area. */
  sizedCount: number;
  medianPricePerSqft: number | null;
}

/** Median asking price and price per square foot of a search's homes (canonical asking prices, each property once). */
export function summarizeListings(homes: { askingPrice: number | null; interiorAreaSqft: number | null }[]): ListingSummary {
  const prices = homes.flatMap((home) => (home.askingPrice != null && home.askingPrice > 0 ? [home.askingPrice] : []));
  const perSqft = homes.flatMap((home) => (home.askingPrice != null && home.askingPrice > 0 && home.interiorAreaSqft != null && home.interiorAreaSqft > 0
    ? [home.askingPrice / home.interiorAreaSqft] : []));
  return { count: prices.length, medianPrice: median(prices), sizedCount: perSqft.length, medianPricePerSqft: median(perSqft) };
}

/**
 * The newest month with observed values ("YYYY-MM"), for freshness notes. Forecast tables run ahead of
 * the data (Zillow's reach a year past the newest month), so they are left out.
 */
export function newestObservedMonth(tables: Pick<MarketTable, 'topic' | 'lastDate'>[]): string | null {
  const dates = tables.filter((table) => table.topic !== 'forecast' && table.lastDate).map((table) => table.lastDate);
  return dates.length ? dates.reduce((a, b) => (b > a ? b : a)) : null;
}
