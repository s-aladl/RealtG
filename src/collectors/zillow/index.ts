import type { SourceCollector } from '../core/types';
import { zillowCanadaCityPath, zillowSquareUrl } from './area';
import { extractZillowPage, mergeZillowHomes } from './extract';
import { zillowRecords } from './records';
import type { ZillowHome } from './types';

/**
 * Zillow results for a ZIP (https://www.zillow.com/<ZIP>/, then /<ZIP>/<n>_p/),
 * or for a square map area (`target.bounds`) around a ZIP or an address; in
 * Canada a square inside the location's city (`/toronto-on/?searchQueryState=…`).
 */
export const zillowCollector: SourceCollector<ZillowHome> = {
  sourceId: 'zillow',
  name: 'Zillow',
  pageDelayMs: 5000,
  pageUrl({ country, zipcode, region, city, squareKm, bounds }, page) {
    if (country === 'CA') {
      // Canada: a square inside the city, e.g. https://www.zillow.com/toronto-on/?searchQueryState={mapBounds…}
      if (!region || !city || !squareKm || !bounds) throw new Error('Zillow needs the city, province and a square around this Canadian location.');
      return zillowSquareUrl(bounds, squareKm, page, zillowCanadaCityPath(city, region));
    }
    if (squareKm && bounds) return zillowSquareUrl(bounds, squareKm, page);
    if (!zipcode) throw new Error('Choose a search size: this location has no ZIP code area to search.');
    return `https://www.zillow.com/${zipcode}/${page > 1 ? `${page}_p/` : ''}`;
  },
  isExpectedDestination(url) {
    try {
      const { protocol, hostname, pathname } = new URL(url);
      // A redirect to the homepage would show recommendations, not search results.
      return protocol === 'https:' && (hostname === 'www.zillow.com' || hostname === 'zillow.com') && pathname !== '/';
    } catch { return false; }
  },
  extract: extractZillowPage,
  homeKey: (home) => home.zpid ?? home.listing_url ?? '',
  mergeHomes: mergeZillowHomes,
  toRecords: zillowRecords,
};

export type { ZillowHome };
