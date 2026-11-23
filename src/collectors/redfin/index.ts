import type { SourceCollector } from '../core/types';
import { extractRedfinPage, mergeRedfinHomes, parseRedfinResultsPath, redfinCanadaPageUrl, redfinCitySlug, redfinPageUrl } from './extract';
import { redfinRecords } from './records';
import type { RedfinHome } from './types';

/**
 * Redfin United States: a ZIP (https://www.redfin.com/zipcode/<ZIP>/, /page-<n>)
 * or a square in it (/zipcode/<ZIP>/filter/viewport=<N>:<S>:<E>:<W>[/page-<n>]).
 * Redfin Canada: a square in a city (https://www.redfin.ca/<province>/<city>/filter/viewport=…).
 */
export const redfinCollector: SourceCollector<RedfinHome> = {
  sourceId: 'redfin',
  name: 'Redfin',
  pageUrl({ country, zipcode, region, city, squareKm, bounds }, page) {
    if (country === 'CA') {
      if (!region || !city || !squareKm || !bounds) throw new Error('Redfin Canada needs the city, province and a square around the location.');
      return redfinCanadaPageUrl(region, city, page, bounds);
    }
    if (!zipcode) throw new Error('Redfin needs the ZIP code of this location, and the address search did not return one.');
    return redfinPageUrl(zipcode, page, squareKm && bounds ? bounds : null);
  },
  isExpectedDestination(url, { country, zipcode, region, city, squareKm, bounds }, page) {
    try {
      const actual = new URL(url);
      const results = parseRedfinResultsPath(actual.pathname);
      const host = country === 'CA' ? 'redfin.ca' : 'redfin.com';
      if (actual.protocol !== 'https:' || actual.hostname.replace(/^www\./, '') !== host || !results) return false;
      const area = country === 'CA' ? `${(region ?? '').toLowerCase()}/${redfinCitySlug(city ?? '')}` : `zipcode/${zipcode}`;
      // Redfin may round the viewport numbers, but a square search must keep its viewport filter.
      const square = Boolean(squareKm && bounds);
      return results.area === area && results.page === page && (square ? Boolean(results.filter?.startsWith('viewport=')) : results.filter === null);
    } catch { return false; }
  },
  extract: extractRedfinPage,
  homeKey: (home) => home.home_id,
  mergeHomes: mergeRedfinHomes,
  toRecords: redfinRecords,
};

export type { RedfinHome };
