/**
 * Which Zillow and Redfin areas describe a U.S. location. The rules match `lookup` in
 * statistics-server/shared/markets.py:
 * - a 5-digit ZIP code is looked up in the dataset's ZIP code index (`zips/<first 3 digits>.json`),
 *   which lists the published areas containing it, most local first: the ZIP code itself when the
 *   source publishes it, else its county (the county holding most of its land), metro area, state, nation;
 * - the geocoder's city is matched by name (`citySlug`) to the dataset's cities of the state; a name
 *   shared by several cities of the state is matched only when the location's county tells them apart;
 * - the state and the nation are always included.
 */
import { ABBREVIATIONS, stateFipsOf, zipOf } from '@/domain/acs/areas';
import type { CensusArea } from '@/domain/statistics/models';
import { nameKey } from '@/domain/statistics/series';
import type { MarketCity, MarketLevel } from './models';

/** Most local first. */
export const MARKET_LEVEL_ORDER: MarketLevel[] = ['zip_code', 'city', 'county', 'metro_area', 'state', 'nation'];

const LEVEL_LABELS: Record<MarketLevel, string> = {
  zip_code: 'ZIP code',
  city: 'City',
  county: 'County',
  metro_area: 'Metro area',
  state: 'State',
  nation: 'Country',
};

export const marketLevelLabel = (level: string) => LEVEL_LABELS[level as MarketLevel] ?? level.replace(/_/g, ' ');

export const marketZipId = (zip: string) => `us-zip-${zip}`;
export const marketStateId = (fips: string) => `us-state-${fips}`;
export const MARKET_NATION_ID = 'us-nation';

/** "St. Louis" → "saint-louis": the city part of an area id (as city_slug in statistics-server/shared/usgeo.py). */
export function citySlug(name: string): string {
  let text = name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim() + ' ';
  for (const [pattern, replacement] of ABBREVIATIONS) text = text.replace(pattern, replacement);
  return text.replace(/[^a-z0-9]+/g, ' ').trim().replace(/ /g, '-');
}

export interface MarketAreaQuery {
  postalCode: string | null;
  city: string | null;
  /** The location's county, e.g. "Travis County", when the geocoder gives one. */
  county: string | null;
  admin1Code: string | null;
}

export { stateFipsOf, zipOf };

/** The city a location names; several cities of that name need the county to choose. */
export function matchMarketCity(city: string, county: string | null, cities: MarketCity[]): { city: MarketCity | null; ambiguous: boolean } {
  const slug = citySlug(city);
  const found = cities.filter((entry) => citySlug(entry.name) === slug);
  if (found.length <= 1) return { city: found[0] ?? null, ambiguous: false };
  const inCounty = county ? found.filter((entry) => entry.county && nameKey(entry.county) === nameKey(county)) : [];
  return inCounty.length === 1 ? { city: inCounty[0], ambiguous: false } : { city: null, ambiguous: true };
}

/** Orders loaded areas most local first and drops duplicates. */
export function orderMarketAreas(areas: CensusArea[]): CensusArea[] {
  const seen = new Set<string>();
  const rank = (area: CensusArea) => {
    const index = MARKET_LEVEL_ORDER.indexOf(area.level as MarketLevel);
    return index < 0 ? MARKET_LEVEL_ORDER.length : index;
  };
  return areas.filter((area) => (seen.has(area.id) ? false : (seen.add(area.id), true))).sort((a, b) => rank(a) - rank(b));
}

/** The state is compared with the nation; every other area with its state. */
export function marketComparisonArea(area: CensusArea, areas: CensusArea[]): CensusArea | null {
  if (area.level === 'nation') return null;
  return areas.find((a) => a.level === (area.level === 'state' ? 'nation' : 'state')) ?? null;
}

/**
 * The ACS area with the same boundaries as a market area, for figures that combine both (home value
 * to income): ZIP code ↔ ZIP Code Tabulation Area, county, metro area (Redfin's OMB code ↔ CBSA),
 * state, nation. Cities are not paired: Census places and the sources' cities are matched differently.
 */
export function acsAreaIdFor(area: Pick<CensusArea, 'id' | 'level' | 'code'>, dataset: 'zillow' | 'redfin'): string | null {
  switch (area.level) {
    case 'zip_code': return `us-zcta-${area.code}`;
    case 'county': return `us-county-${area.code}`;
    case 'state': return `us-state-${area.code}`;
    case 'nation': return 'us-nation';
    // Zillow's metro areas carry Zillow's own region ids; Redfin's are OMB codes, which the ACS uses too.
    case 'metro_area': return dataset === 'redfin' && /^\d{5}$/.test(area.code) ? `us-cbsa-${area.code}` : null;
    default: return null;
  }
}
