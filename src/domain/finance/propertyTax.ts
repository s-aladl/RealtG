/**
 * Property tax for the Market tab's calculator, from published figures only:
 * - Canada: the municipality's residential rate from MKTIQ Research's table (each rate copied from the
 *   municipality's or province's own publication), applied to an assessed value;
 * - United States: no rate table is published nationally, so the area's typical effective rate is the ACS
 *   median real estate taxes paid divided by the median home value, for the same area and 5-year period.
 * Nothing is filled in: without a published rate the calculator says so.
 */
import type { MunicipalTaxRate } from '@/domain/mktiq/models';
import type { CensusArea } from '@/domain/statistics/models';
import { findSeries, nameKey, type ObservedPoint } from '@/domain/statistics/series';

/** The yearly tax on an assessed value at a rate published per $100,000 of assessment. */
export const taxFromRate = (assessedValue: number, per100k: number) => (assessedValue * per100k) / 100_000;

/** A municipality's name without MKTIQ's qualifier, e.g. `North Vancouver (District)` → `North Vancouver`. */
export const municipalityName = (name: string) => name.replace(/\s*\([^()]*\)\s*$/, '').trim();

export interface MunicipalityMatch {
  /** The one municipality with the location's name, when exactly one has it. */
  match: MunicipalTaxRate | null;
  /** Several municipalities share the name (e.g. a district and a city): the person chooses. */
  candidates: MunicipalTaxRate[];
}

/**
 * The municipality of a location, by name within its province. `names` are tried in order (the
 * location's city, then its census subdivision); a name is never guessed or approximated.
 */
export function matchMunicipality(names: (string | null | undefined)[], rows: MunicipalTaxRate[]): MunicipalityMatch {
  const tried = new Set<string>();
  for (const name of names) {
    const key = name ? nameKey(name) : '';
    if (!key || tried.has(key)) continue;
    tried.add(key);
    const found = rows.filter((row) => nameKey(municipalityName(row.name)) === key || nameKey(row.name) === key);
    if (found.length === 1) return { match: found[0], candidates: [] };
    if (found.length > 1) return { match: null, candidates: found };
  }
  return { match: null, candidates: [] };
}

/** Open-ended medians are bounds ("this amount or more"), not values, so they are never divided. */
const OPEN_ENDED = new Set(['+', '-']);
export const ACS_TAX_TABLES = ['B25103', 'B25077'] as const;

export interface AcsTaxRatio {
  area: CensusArea;
  /** Median real estate taxes paid (yearly), B25103. */
  taxes: ObservedPoint;
  /** Median home value, B25077, same period. */
  value: ObservedPoint;
  /** taxes ÷ value, in percent. */
  percent: number;
}

/**
 * The typical effective property tax rate of the matched areas (most local first): the newest 5-year
 * period whose median taxes and median home value are both published as values, ties going to the
 * more local area.
 */
export function acsTaxRatio(areas: CensusArea[]): AcsTaxRatio | null {
  let best: AcsTaxRatio | null = null;
  for (const area of areas) {
    const taxes = findSeries(area, 'median_real_estate_taxes', { 'Mortgage status': 'Total' }, 'B25103')[0];
    const values = findSeries(area, 'median_home_value', {}, 'B25077')[0];
    if (!taxes || !values) continue;
    const valueOn = new Map(values.points.map((point) => [point[0], point]));
    for (let i = taxes.points.length - 1; i >= 0; i--) {
      const [date, tax, status, moe] = taxes.points[i];
      const value = valueOn.get(date);
      if (tax == null) continue;
      if (!value || value[1] == null || value[1] <= 0 || OPEN_ENDED.has(status ?? '') || OPEN_ENDED.has(value[2] ?? '')) break;
      if (!best || date > best.taxes.date) {
        best = {
          area,
          taxes: { date, value: tax, status, moe: moe ?? null },
          value: { date, value: value[1], status: value[2], moe: value[3] ?? null },
          percent: (tax / value[1]) * 100,
        };
      }
      break;
    }
  }
  return best;
}
