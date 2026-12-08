/**
 * Which ACS areas describe a U.S. location. The rules match `lookup` in statistics-server/sources/acs/importer.py:
 * - a 5-digit ZIP code is looked up as the ZIP Code Tabulation Area (ZCTA) with the same code;
 *   its published `parents` give the county holding most of its land, that county's metro or
 *   micro area, the state and the nation;
 * - the geocoder's city is matched by name to a Census place in the state;
 * - the state comes from the location's state code.
 * Census tracts are not used: matching an address to a tract needs a tract lookup that is not
 * part of the published files.
 */
import type { CensusArea } from '@/domain/statistics/models';
import { nameKey } from '@/domain/statistics/series';
import type { AcsLevel, AcsPlace } from './models';

export const STATE_FIPS: Record<string, string> = {
  AL: '01', AK: '02', AZ: '04', AR: '05', CA: '06', CO: '08', CT: '09', DE: '10', DC: '11', FL: '12', GA: '13', HI: '15', ID: '16',
  IL: '17', IN: '18', IA: '19', KS: '20', KY: '21', LA: '22', ME: '23', MD: '24', MA: '25', MI: '26', MN: '27', MS: '28', MO: '29',
  MT: '30', NE: '31', NV: '32', NH: '33', NJ: '34', NM: '35', NY: '36', NC: '37', ND: '38', OH: '39', OK: '40', OR: '41', PA: '42',
  RI: '44', SC: '45', SD: '46', TN: '47', TX: '48', UT: '49', VT: '50', VA: '51', WA: '53', WV: '54', WI: '55', WY: '56', PR: '72',
};

/** Most local first. */
export const ACS_LEVEL_ORDER: AcsLevel[] = ['zip_code_area', 'place', 'county', 'metro_area', 'state', 'nation'];

const LEVEL_LABELS: Record<string, string> = {
  zip_code_area: 'ZIP code area',
  place: 'City or town',
  county: 'County',
  metro_area: 'Metro or micro area',
  state: 'State',
  nation: 'Country',
};

export function acsLevelLabel(level: string): string {
  return LEVEL_LABELS[level] ?? level.replace(/_/g, ' ');
}

export interface AcsAreaQuery {
  postalCode: string | null;
  city: string | null;
  admin1Code: string | null;
}

export const zctaId = (zip: string) => `us-zcta-${zip}`;
export const stateId = (fips: string) => `us-state-${fips}`;
export const NATION_ID = 'us-nation';

/** The 5-digit ZIP code of a location ("78701-1234" → "78701"), or null. */
export function zipOf(postalCode: string | null): string | null {
  const match = /^(\d{5})(?:-?\d{4})?$/.exec((postalCode ?? '').trim());
  return match ? match[1] : null;
}

export function stateFipsOf(admin1Code: string | null): string | null {
  return STATE_FIPS[(admin1Code ?? '').toUpperCase()] ?? null;
}

/** The type Census place names end with: "Austin city", "Kansas City city", "Hilo CDP". */
const PLACE_TYPE = /\s+(city and borough|city|town|village|borough|CDP|municipality|plantation|township|zona urbana|comunidad|urban county|(unified|metropolitan|consolidated) government.*)$/i;
/** St., Ste., Ft. and Mt. as words (as ABBREVIATIONS in statistics-server/shared/usgeo.py). */
export const ABBREVIATIONS: [RegExp, string][] = [[/\bst\.?\s/g, 'saint '], [/\bste\.?\s/g, 'sainte '], [/\bft\.?\s/g, 'fort '], [/\bmt\.?\s/g, 'mount ']];

/** Case, accents, punctuation and abbreviations do not matter: "St. Louis" = "Saint Louis". */
export function cityKey(name: string): string {
  let text = name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim() + ' ';
  for (const [pattern, replacement] of ABBREVIATIONS) text = text.replace(pattern, replacement);
  return nameKey(text);
}

/** A Census place name without its type: "Kansas City city" → "Kansas City". */
export const placeBaseName = (name: string) => name.trim().replace(PLACE_TYPE, '');

/** The place matching a city name; incorporated places win over census-designated places (CDPs) of the same name. */
export function matchPlace(city: string, places: AcsPlace[]): { place: AcsPlace | null; ambiguous: boolean } {
  const wanted = cityKey(city);
  const found = places.filter((place) => cityKey(placeBaseName(place.name)) === wanted);
  if (found.length <= 1) return { place: found[0] ?? null, ambiguous: false };
  const incorporated = found.filter((place) => !/\bCDP$/.test(place.name));
  return incorporated.length === 1 ? { place: incorporated[0], ambiguous: false } : { place: null, ambiguous: true };
}

/** Orders loaded areas most local first and drops duplicates. */
export function orderAcsAreas(areas: CensusArea[]): CensusArea[] {
  const seen = new Set<string>();
  return areas
    .filter((area) => (seen.has(area.id) ? false : (seen.add(area.id), true)))
    .sort((a, b) => ACS_LEVEL_ORDER.indexOf(a.level as AcsLevel) - ACS_LEVEL_ORDER.indexOf(b.level as AcsLevel));
}

/** The state is compared with the nation; every other area with its state. */
export function acsComparisonArea(area: CensusArea, areas: CensusArea[]): CensusArea | null {
  if (area.level === 'nation') return null;
  return areas.find((a) => a.level === (area.level === 'state' ? 'nation' : 'state')) ?? null;
}
