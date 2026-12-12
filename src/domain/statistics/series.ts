/**
 * Reading published area series (Statistics Canada and U.S. ACS): latest value, the value to
 * compare it with, and the dashboard's key figures ("highlights"). Highlights may combine
 * published values (shares, ratios, 12-month totals) and list every table they use. Nothing is
 * filled in: a figure whose inputs are not all published stays unavailable.
 */
import type { CensusArea, StatPoint, StatSeries, StatisticsManifest } from './models';

export type TopicOrder = { topic: string; label: string }[];

export interface ObservedPoint {
  date: string;
  value: number;
  status: string | null;
  /** 90% margin of error of a survey estimate, when published. */
  moe?: number | null;
}

const observed = (point: StatPoint): ObservedPoint | null =>
  point[1] == null ? null : { date: point[0], value: point[1], status: point[2], ...(point[3] != null ? { moe: point[3] } : {}) };

export function observedPoints(series: StatSeries): ObservedPoint[] {
  return series.points.map(observed).filter((point): point is ObservedPoint => point !== null);
}

export function latestPoint(series: StatSeries): ObservedPoint | null {
  for (let i = series.points.length - 1; i >= 0; i--) {
    const point = observed(series.points[i]);
    if (point) return point;
  }
  return null;
}

/** The status of the newest reference date, used to explain a missing value. */
export function latestStatus(series: StatSeries): string | null {
  return series.points.at(-1)?.[2] ?? null;
}

/** Monthly and quarterly series compare with the same period a year earlier; others with the previous published value. */
export function comparisonPoint(series: StatSeries, latest: ObservedPoint): ObservedPoint | null {
  const monthly = /^\d{4}-\d{2}$/.test(latest.date);
  const points = observedPoints(series).filter((point) => point.date < latest.date);
  if (!monthly) return points.at(-1) ?? null;
  const yearEarlier = `${Number(latest.date.slice(0, 4)) - 1}${latest.date.slice(4)}`;
  return points.find((point) => point.date === yearEarlier) ?? null;
}

/** Relative change in percent, or null when the earlier value is zero. */
export function percentChange(from: number, to: number): number | null {
  return from === 0 ? null : ((to - from) / Math.abs(from)) * 100;
}

/** Units in percent are compared in percentage points, not as a relative change. */
export const isPercentUnit = (unit: string) => /^(percent|rate)$/i.test(unit.trim());

export function sameDimensions(series: StatSeries, dimensions: Record<string, string> = {}): boolean {
  const keys = Object.keys(series.dimensions);
  return keys.length === Object.keys(dimensions).length && keys.every((key) => series.dimensions[key] === dimensions[key]);
}

/** Matching series of an area; several tables can publish one metric (e.g. population estimates and census counts). */
export function findSeries(area: CensusArea, metric: string, dimensions?: Record<string, string>, source?: string): StatSeries[] {
  return area.series.filter((series) => series.metric === metric && sameDimensions(series, dimensions) && (!source || series.source === source));
}

/** Among matching series, the one with the newest published value. */
export function newestSeries(candidates: StatSeries[]): StatSeries | null {
  let best: StatSeries | null = null;
  let bestDate = '';
  for (const series of candidates) {
    const date = latestPoint(series)?.date ?? '';
    if (date > bestDate) [best, bestDate] = [series, date];
  }
  return best;
}

export interface Highlight {
  id: string;
  label: string;
  metric: string;
  dimensions?: Record<string, string>;
  source?: string;
  /**
   * How the figure is calculated from published values (always citing every table used):
   * - `share`: `metric` with `dimensions` as a percentage of the same metric with `of` (one table, same date);
   * - `ratio`: `metric` divided by another metric of the same area;
   * - `sum12`: the latest 12 consecutive monthly values added up.
   */
  calculation?: { kind: 'share'; of: Record<string, string> } | { kind: 'ratio'; divideBy: string; divideByDimensions?: Record<string, string> } | { kind: 'sum12' };
  /** Use the newest published value among the matched areas instead of the most local one. */
  newest?: boolean;
  /** A related published value of the same area shown on the same tile. */
  alongside?: { label: string; metric: string; dimensions?: Record<string, string> };
  note?: string;
}

export interface HighlightValue {
  highlight: Highlight;
  area: CensusArea;
  /** The published series shown as the trend line. */
  series: StatSeries;
  latest: ObservedPoint;
  /** The earlier value it is compared with, when one exists. */
  previous: ObservedPoint | null;
  /** `share`: percent; `ratio`: times; `sum12`: total of the 12 months ending at `latest.date`; `value`: as published. */
  kind: 'value' | 'share' | 'ratio' | 'sum12';
  /** Every table the figure uses. */
  sources: string[];
  /** For a ratio: the reference date of the divisor. */
  divisorDate?: string;
  /** The `alongside` value, when the area publishes it. */
  alongside?: { label: string; unit: string; point: ObservedPoint; series: StatSeries };
}

/** The figure for one area, or null when the area does not publish everything it needs. */
export function highlightFor(highlight: Highlight, area: CensusArea): HighlightValue | null {
  const value = calculateHighlight(highlight, area);
  const extra = value && highlight.alongside && newestSeries(findSeries(area, highlight.alongside.metric, highlight.alongside.dimensions));
  const point = extra && latestPoint(extra);
  if (!value || !extra || !point) return value;
  return { ...value, sources: [...new Set([...value.sources, extra.source])], alongside: { label: highlight.alongside!.label, unit: extra.unit, point, series: extra } };
}

function calculateHighlight(highlight: Highlight, area: CensusArea): HighlightValue | null {
  const series = newestSeries(findSeries(area, highlight.metric, highlight.dimensions, highlight.source));
  const latest = series && latestPoint(series);
  if (!series || !latest) return null;
  const calculation = highlight.calculation;
  const base = { highlight, area, series, sources: [series.source] };
  if (!calculation) return { ...base, latest, previous: comparisonPoint(series, latest), kind: 'value' };
  if (calculation.kind === 'share') {
    const total = findSeries(area, highlight.metric, calculation.of, series.source)[0];
    const share = total && shareSeries(series, total);
    const shareLatest = share && latestPoint(share);
    return share && shareLatest ? { ...base, series: share, latest: shareLatest, previous: comparisonPoint(share, shareLatest), kind: 'share' } : null;
  }
  if (calculation.kind === 'ratio') {
    const divisor = newestSeries(findSeries(area, calculation.divideBy, calculation.divideByDimensions));
    const divisorLatest = divisor && latestPoint(divisor);
    if (!divisor || !divisorLatest || divisorLatest.value === 0) return null;
    return { ...base, latest: { ...latest, value: latest.value / divisorLatest.value }, previous: null, kind: 'ratio',
      sources: [series.source, divisor.source], divisorDate: divisorLatest.date };
  }
  const total = sumOfMonths(series, 12);
  return total ? { ...base, latest: total.latest, previous: total.previous, kind: 'sum12' } : null;
}

/**
 * The most local area's figure; for `newest` highlights the newest one, ties going to the
 * more local area. `areas` are ordered most local first.
 */
export function pickHighlight(highlight: Highlight, areas: CensusArea[]): HighlightValue | null {
  const values = areas.map((area) => highlightFor(highlight, area)).filter((value): value is HighlightValue => value !== null);
  if (!highlight.newest) return values[0] ?? null;
  return values.reduce<HighlightValue | null>((best, value) => (!best || value.latest.date > best.latest.date ? value : best), null);
}

const shiftMonth = (date: string, months: number) => {
  const index = Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1 + months;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
};

/** Totals of the latest `months` consecutive monthly values and of the same months a year earlier; null when any month is unpublished. */
export function sumOfMonths(series: StatSeries, months: number): { latest: ObservedPoint; previous: ObservedPoint | null } | null {
  const values = new Map(series.points.map(([date, value]) => [date, value]));
  const end = latestPoint(series)?.date;
  if (!end || !/^\d{4}-\d{2}$/.test(end)) return null;
  const total = (last: string): number | null => {
    let sum = 0;
    for (let i = months - 1; i >= 0; i--) {
      const value = values.get(shiftMonth(last, -i));
      if (value == null) return null;
      sum += value;
    }
    return sum;
  };
  const current = total(end);
  if (current == null) return null;
  const earlierEnd = shiftMonth(end, -12);
  const earlier = total(earlierEnd);
  return { latest: { date: end, value: current, status: null }, previous: earlier == null ? null : { date: earlierEnd, value: earlier, status: null } };
}

/** `part / whole` in percent for the dates both publish; dates missing either count stay unavailable. */
export function shareSeries(part: StatSeries, whole: StatSeries): StatSeries {
  const totals = new Map(whole.points.map(([date, value]) => [date, value]));
  return {
    ...part, unit: 'Percent',
    points: part.points.map(([date, value, status]): StatPoint => {
      const total = totals.get(date);
      return value == null || !total ? [date, null, status ?? '..'] : [date, (value / total) * 100, status];
    }),
  };
}

/**
 * Every date a series has something published for, newest first: each value, and each unpublished
 * date the agency gave a status (e.g. `x` suppressed). Months a source simply has no value for are left out.
 */
export function publishedEntries(series: StatSeries): { date: string; value: number | null; status: string | null; moe: number | null }[] {
  return series.points
    .filter(([, value, status]) => value != null || status != null)
    .map(([date, value, status, moe]) => ({ date, value, status, moe: moe ?? null }))
    .reverse();
}

/** The areas with only the series of the given tables (one source's figures); areas left without series are dropped. */
export function seriesFromTables(areas: CensusArea[], tables: ReadonlySet<string>): CensusArea[] {
  return areas.flatMap((area) => {
    const series = area.series.filter((s) => tables.has(s.source));
    return series.length ? [{ ...area, series }] : [];
  });
}

/** Topic of each source table, from the manifest. */
export function topicsBySource(manifest: Pick<StatisticsManifest, 'datasets'>): Map<string, string> {
  return new Map(manifest.datasets.map((dataset) => [dataset.table, dataset.topic]));
}

export interface MetricGroup {
  metric: string;
  source: string;
  series: StatSeries[];
}

/** An area's series grouped by topic, then by metric and table, in the catalogue order. */
export function groupAreaSeries(area: CensusArea, manifest: Pick<StatisticsManifest, 'datasets'>, topicOrder: TopicOrder): { topic: string; label: string; groups: MetricGroup[] }[] {
  const topics = topicsBySource(manifest);
  const known = new Set(topicOrder.map((entry) => entry.topic));
  const order = [...topicOrder, { topic: 'other', label: 'Other' }];
  return order.map(({ topic, label }) => {
    const groups = new Map<string, MetricGroup>();
    for (const series of area.series) {
      const seriesTopic = topics.get(series.source) ?? 'other';
      if ((known.has(seriesTopic) ? seriesTopic : 'other') !== topic) continue;
      const key = `${series.metric}|${series.source}`;
      if (!groups.has(key)) groups.set(key, { metric: series.metric, source: series.source, series: [] });
      groups.get(key)!.series.push(series);
    }
    return { topic, label, groups: [...groups.values()] };
  }).filter((entry) => entry.groups.length > 0);
}

/** The agency's own labels, e.g. "Row and apartment structures… · Two bedroom units". */
export function dimensionsLabel(dimensions: Record<string, string>): string {
  return Object.values(dimensions).join(' · ');
}

/** Case, accents and punctuation do not matter: "Montréal" = "montreal". */
export function nameKey(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}
