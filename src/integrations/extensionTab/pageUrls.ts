/**
 * The only pages the extension opens: Zillow and Redfin result pages
 * whose page number matches the request. Square searches are rebuilt from the
 * checked values, so nothing else passes through to the browser tab.
 */
import type { SourceId } from '@/domain/sources/models';

export const SOURCE_HOSTS: Record<string, readonly string[]> = {
  zillow: ['www.zillow.com', 'zillow.com'],
  redfin: ['www.redfin.com', 'redfin.com', 'www.redfin.ca', 'redfin.ca'],
};

const REDFIN_US_HOSTS = ['www.redfin.com', 'redfin.com'];
const REDFIN_CA_HOSTS = ['www.redfin.ca', 'redfin.ca'];
const CA_PROVINCES = new Set(['ab', 'bc', 'mb', 'nb', 'nl', 'ns', 'nt', 'nu', 'on', 'pe', 'qc', 'sk', 'yt']);
const SQUARE_KEYS = new Set(['pagination', 'isMapVisible', 'isListVisible', 'mapBounds', 'mapZoom', 'filterState']);
/** Largest square accepted: a little over 5 km per side. */
const MAX_SPAN_DEGREES = 0.08;
const NUMBER = '(-?\\d{1,3}(?:\\.\\d{1,8})?)';

export class PageUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PageUrlError';
  }
}

/** Returns the address to open for `page` of `sourceId`, or throws `PageUrlError`. */
export function checkedPageUrl(sourceId: SourceId | string, url: string, page: number): string {
  if (!Number.isInteger(page) || page < 1 || page > 1000) throw new PageUrlError('Invalid page number.');
  if (!URL.canParse(url)) throw new PageUrlError('Invalid page address.');
  const parsed = new URL(url);
  switch (sourceId) {
    case 'zillow': return parsed.search ? zillowSquareUrl(parsed, page) : zipUrl(parsed, page, 'Zillow', SOURCE_HOSTS.zillow, /^\/(\d{5})\/(?:(\d+)_p\/)?$/);
    case 'redfin':
      if (REDFIN_CA_HOSTS.includes(parsed.hostname)) return redfinCanadaUrl(parsed, page);
      if (parsed.pathname.includes('/filter/')) return redfinViewportUrl(parsed, page);
      return zipUrl(parsed, page, 'Redfin', REDFIN_US_HOSTS, /^\/zipcode\/(\d{5})(?:\/page-(\d+))?\/?$/);
    default: throw new PageUrlError(`The extension has no collector for "${sourceId}".`);
  }
}

function zipUrl(url: URL, page: number, name: string, hosts: readonly string[], path: RegExp): string {
  const match = url.pathname.match(path);
  if (url.protocol !== 'https:' || !hosts.includes(url.hostname) || url.search || url.hash || !match || match[1] === '00000' || Number(match[2] ?? 1) !== page) {
    throw new PageUrlError(`Only ${name} ZIP result pages can be opened.`);
  }
  return url.href;
}

/** A small map box: north > south, east > west, at most about 5 km per side. */
function smallBox(north: number, south: number, east: number, west: number): boolean {
  return [north, south, east, west].every(Number.isFinite) && north > south && east > west && north - south <= MAX_SPAN_DEGREES
    && east - west <= MAX_SPAN_DEGREES * 2 && Math.abs(north) <= 90 && Math.abs(south) <= 90 && Math.abs(east) <= 180 && Math.abs(west) <= 180;
}

/** A Redfin square search: `/zipcode/<ZIP>/filter/viewport=N:S:E:W[/page-<n>]`. */
function redfinViewportUrl(url: URL, page: number): string {
  const invalid = () => new PageUrlError('Only Redfin ZIP results or a small square viewport search can be opened.');
  const match = url.pathname.match(new RegExp(`^/zipcode/(\\d{5})/filter/viewport=${NUMBER}:${NUMBER}:${NUMBER}:${NUMBER}(?:/page-(\\d+))?/?$`));
  if (url.protocol !== 'https:' || !REDFIN_US_HOSTS.includes(url.hostname) || url.search || url.hash || !match || match[1] === '00000' || Number(match[6] ?? 1) !== page) throw invalid();
  const [north, south, east, west] = match.slice(2, 6).map(Number);
  if (!smallBox(north, south, east, west)) throw invalid();
  return `https://www.redfin.com/zipcode/${match[1]}/filter/viewport=${match.slice(2, 6).join(':')}${page > 1 ? `/page-${page}` : ''}`;
}

/** A Redfin Canada square search: `/<province>/<city>/filter/viewport=N:S:E:W[/page-<n>]` on redfin.ca. */
function redfinCanadaUrl(url: URL, page: number): string {
  const invalid = () => new PageUrlError('Only a small square viewport search in a Canadian city can be opened on Redfin Canada.');
  const match = url.pathname.match(new RegExp(`^/([a-z]{2})/([a-z0-9]+(?:-[a-z0-9]+){0,6})/filter/viewport=${NUMBER}:${NUMBER}:${NUMBER}:${NUMBER}(?:/page-(\\d+))?/?$`));
  if (url.protocol !== 'https:' || !REDFIN_CA_HOSTS.includes(url.hostname) || url.search || url.hash || !match || !CA_PROVINCES.has(match[1]) || Number(match[7] ?? 1) !== page) throw invalid();
  const [north, south, east, west] = match.slice(3, 7).map(Number);
  if (!smallBox(north, south, east, west)) throw invalid();
  return `https://www.redfin.ca/${match[1]}/${match[2]}/filter/viewport=${match.slice(3, 7).join(':')}${page > 1 ? `/page-${page}` : ''}`;
}

/**
 * A Zillow square map search: `/homes/for_sale/[<n>_p/]?searchQueryState=…` in the US,
 * or a Canadian city path such as `/toronto-on/[<n>_p/]?searchQueryState=…`.
 */
function zillowSquareUrl(url: URL, page: number): string {
  const invalid = () => new PageUrlError('Only Zillow ZIP results or a small square map search can be opened.');
  const path = url.pathname.match(/^\/(homes\/for_sale|[a-z0-9]+(?:-[a-z0-9]+){0,6}-(?:ab|bc|mb|nb|nl|ns|nt|nu|on|pe|qc|sk|yt))\/(?:(\d+)_p\/)?$/);
  if (url.protocol !== 'https:' || !SOURCE_HOSTS.zillow.includes(url.hostname) || url.hash || !path || Number(path[2] ?? 1) !== page) throw invalid();
  if ([...url.searchParams.keys()].join() !== 'searchQueryState') throw invalid();
  let state: Record<string, unknown>;
  try { state = JSON.parse(url.searchParams.get('searchQueryState')!) as Record<string, unknown>; } catch { throw invalid(); }
  if (typeof state !== 'object' || state === null || Object.keys(state).some((key) => !SQUARE_KEYS.has(key))) throw invalid();
  const box = state.mapBounds as Record<string, unknown> | undefined;
  const values = box ? [box.north, box.south, box.east, box.west] : [];
  if (values.length !== 4 || !values.every((n) => typeof n === 'number' && Number.isFinite(n))) throw invalid();
  const [north, south, east, west] = values as number[];
  if (!smallBox(north, south, east, west)) throw invalid();
  const zoom = state.mapZoom;
  if (zoom !== undefined && !(Number.isInteger(zoom) && (zoom as number) >= 10 && (zoom as number) <= 20)) throw invalid();
  const currentPage = (state.pagination as { currentPage?: unknown } | undefined)?.currentPage;
  if ((currentPage ?? 1) !== page) throw invalid();
  const clean = {
    pagination: page > 1 ? { currentPage: page } : {}, isMapVisible: true, isListVisible: true, mapBounds: { north, south, east, west },
    ...(zoom !== undefined ? { mapZoom: zoom } : {}), filterState: { sort: { value: 'globalrelevanceex' } },
  };
  return `https://www.zillow.com/${path[1]}/${page > 1 ? `${page}_p/` : ''}?searchQueryState=${encodeURIComponent(JSON.stringify(clean))}`;
}
