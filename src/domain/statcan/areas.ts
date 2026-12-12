/**
 * Which census areas describe a Canadian location. The rules match
 * `lookup` in statistics-server/sources/statcan/importer.py:
 * - a postal code's first three characters are its forward sortation area (exact);
 * - the geocoder's city is matched by name to a census subdivision in the province,
 *   whose census hierarchy gives the census division, CMA/CA and province.
 * Census tracts and dissemination areas need a postal-code or boundary file that is
 * not published freely, so they are never guessed.
 */
import type { CensusGeography } from '@/domain/statistics/models';
import { nameKey } from '@/domain/statistics/series';

export const PROVINCE_CODES: Record<string, string> = {
  NL: '10', PE: '11', NS: '12', NB: '13', QC: '24', ON: '35', MB: '46', SK: '47', AB: '48', BC: '59', YT: '60', NT: '61', NU: '62',
};
/** First letter of a postal code → province code, where the letter belongs to one province. */
const FSA_PROVINCE: Record<string, string> = {
  A: '10', B: '12', C: '11', E: '13', G: '24', H: '24', J: '24', K: '35', L: '35', M: '35', N: '35', P: '35', R: '46', S: '47', T: '48', V: '59', Y: '60',
};
const FSA_PATTERN = /^[ABCEGHJ-NPRSTVXY]\d[A-Z]/;

/** Most local first. */
const LEVEL_ORDER = ['forward_sortation_area', 'census_subdivision', 'cma_part', 'ca_part', 'census_metropolitan_area', 'census_agglomeration', 'census_division', 'province', 'country'];

export const CENSUS_LEVEL_LABELS: Record<string, string> = {
  forward_sortation_area: 'Postal area (FSA)',
  census_subdivision: 'Municipality',
  cma_part: 'Metro area part',
  ca_part: 'Agglomeration part',
  census_metropolitan_area: 'Metro area (CMA)',
  census_agglomeration: 'Agglomeration (CA)',
  census_division: 'Census division',
  province: 'Province',
  country: 'Country',
  census_tract: 'Census tract',
  dissemination_area: 'Dissemination area',
};


export interface CensusAreaQuery {
  postalCode?: string | null;
  city?: string | null;
  /** Province code, e.g. `ON`. */
  admin1Code?: string | null;
}

export interface CensusAreaMatch {
  /** Areas with published statistics, most local first. */
  areas: CensusGeography[];
  subdivision: CensusGeography | null;
  /** Other subdivisions with the same name in the province. */
  otherSubdivisions: CensusGeography[];
  /** Why some areas could not be matched. */
  notes: string[];
}

const fsaOf = (postalCode: string | null | undefined) => {
  const compact = (postalCode ?? '').replace(/[\s-]/g, '').toUpperCase();
  return FSA_PATTERN.test(compact) ? compact.slice(0, 3) : null;
};

/** The location's province code (e.g. `35`), from its province, else its postal code's first letter. */
export function provinceCodeOf({ postalCode, admin1Code }: Pick<CensusAreaQuery, 'postalCode' | 'admin1Code'>): string | null {
  const fsa = fsaOf(postalCode);
  return (admin1Code && PROVINCE_CODES[admin1Code.toUpperCase()]) || (fsa ? FSA_PROVINCE[fsa[0]] : undefined) || null;
}

export function matchCensusAreas(query: CensusAreaQuery, geographies: CensusGeography[]): CensusAreaMatch {
  const byId = new Map(geographies.map((geography) => [geography.id, geography]));
  const notes: string[] = [];
  const fsa = fsaOf(query.postalCode);
  const province = provinceCodeOf(query);
  const found = new Map<string, CensusGeography>();
  const add = (id: string | null | undefined) => {
    const geography = id ? byId.get(id) : undefined;
    if (geography) found.set(geography.id, geography);
    return geography;
  };

  if (fsa && !add(`ca-fsa-${fsa}`)) notes.push(`No census statistics for postal area ${fsa}.`);
  if (!fsa) notes.push('No postal code for this location, so postal-area (FSA) statistics are not shown.');

  let subdivision: CensusGeography | null = null;
  let otherSubdivisions: CensusGeography[] = [];
  const city = query.city?.trim();
  if (city && province) {
    const wanted = nameKey(city);
    const matches = geographies.filter((g) => g.level === 'census_subdivision' && g.code.startsWith(province)
      && [g.name, ...g.name.split('/')].some((name) => nameKey(name) === wanted));
    // Prefer a subdivision inside a metro area or agglomeration (where most statistics are published).
    matches.sort((a, b) => Number(hasMetroParent(b, byId)) - Number(hasMetroParent(a, byId)));
    [subdivision = null, ...otherSubdivisions] = matches;
    if (!subdivision) notes.push(`No census subdivision named “${city}” was found in this province; municipal and metro-area statistics are not shown.`);
    else if (otherSubdivisions.length) notes.push(`“${city}” names ${matches.length} census subdivisions in this province; showing ${subdivision.name} (${subdivision.code}).`);
  } else if (!city) {
    notes.push('The geocoder returned no city, so municipal and metro-area statistics are not shown.');
  }

  if (subdivision) {
    const queue = [subdivision.id];
    while (queue.length) {
      const geography = add(queue.shift());
      for (const parent of geography?.parents ?? []) if (!found.has(parent)) queue.push(parent);
      // Some tables publish a metro area by its part in each province (province + CMA code).
      if (geography && province && (geography.level === 'census_metropolitan_area' || geography.level === 'census_agglomeration')) add(`ca-cmapart-${province}${geography.code}`);
    }
  }
  if (province) add(`ca-pr-${province}`);
  add('ca-country');
  notes.push('Census tract and dissemination-area statistics need a postal-code or boundary file that is not freely published, so they are not matched to addresses.');

  const rank = (level: string) => (LEVEL_ORDER.includes(level) ? LEVEL_ORDER.indexOf(level) : LEVEL_ORDER.length);
  const areas = [...found.values()].sort((a, b) => rank(a.level) - rank(b.level));
  return { areas, subdivision, otherSubdivisions, notes };
}

function hasMetroParent(geography: CensusGeography, byId: Map<string, CensusGeography>): boolean {
  return geography.parents.some((id) => ['census_metropolitan_area', 'census_agglomeration'].includes(byId.get(id)?.level ?? ''));
}

export function censusLevelLabel(level: string): string {
  return CENSUS_LEVEL_LABELS[level] ?? level.replace(/_/g, ' ');
}
