/**
 * Zillow results-page extraction from the rendered DOM. Reads the page's
 * result JSON when present and the visible property cards, and merges them
 * by zpid.
 */
import { coordinate, first, isRecord, isVerificationPage, jsonObjects, jsonScripts, selfAndDescendants, visibleText } from '../core/dom';
import type { CapturedPage, ExtractionContext, PageExtraction } from '../core/types';
import type { ZillowHome } from './types';

const HOSTS = new Set(['zillow.com', 'www.zillow.com']);
const CARDS = '[data-test="property-card"], [data-testid="property-card"], article.property-card, .list-card';
const PAGINATION = 'nav[role="navigation"], nav[aria-label*="agination"], .search-pagination, [class*="Pagination"]';
const EMPTY = /\b(?:0 (?:homes|results)|no (?:matching )?(?:homes|results) (?:found|match))\b/i;
const FIELDS = ['address', 'street_address', 'city', 'state', 'postal_code', 'price', 'currency', 'beds', 'baths', 'square_feet', 'lot_size', 'lot_size_unit',
  'property_type', 'status', 'latitude', 'longitude', 'days_on_zillow', 'year_built', 'description'] as const;

/** A non-negative number, or a single unambiguous value like "$600K", "2 bds", "1,200 sqft". Ranges and locked values give null. */
export function zillowMetric(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : null;
  if (typeof value !== 'string') return null;
  const match = value.trim().replace(/,/g, '').match(/^(?:C\$|\$)?\s*(\d+(?:\.\d+)?)\s*([KM])?\s*(?:bds?|beds?|ba|baths?|sq\.?\s*ft\.?)?$/i);
  if (!match) return null;
  const number = Number(match[1]) * ({ K: 1000, M: 1_000_000 }[(match[2] ?? '').toUpperCase()] ?? 1);
  return Number.isFinite(number) ? number : null;
}

/** A canonical https://www.zillow.com/homedetails/… or /b/… link, or null. */
export function zillowPropertyUrl(value: unknown, base: string): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  let url: URL;
  try { url = new URL(value, base); } catch { return null; }
  if (url.protocol !== 'https:' || !HOSTS.has(url.hostname)) return null;
  if (!url.pathname.startsWith('/homedetails/') && !url.pathname.startsWith('/b/')) return null;
  return `https://www.zillow.com${url.pathname}`;
}

const zpidFromUrl = (url: string | null) => (url ? new URL(url).pathname.match(/\/(\d+)_zpid\/?$/)?.[1] ?? null : null);

function newHome(zpid: unknown, url: string | null): ZillowHome {
  const id = zpid != null && /^\d+$/.test(String(zpid)) ? String(zpid) : null;
  return { zpid: id, listing_url: url, ...Object.fromEntries(FIELDS.map((key) => [key, null])), images: [], raw_fields: {} };
}

export function mergeZillowHomes(target: ZillowHome, incoming: ZillowHome): ZillowHome {
  const merged: ZillowHome = { ...target, raw_fields: { ...target.raw_fields, ...incoming.raw_fields }, images: [...new Set([...(target.images ?? []), ...(incoming.images ?? [])])] };
  for (const key of [...FIELDS, 'zpid', 'listing_url', 'last_checked_at'] as const) {
    if (merged[key] == null && incoming[key] != null) (merged as unknown as Record<string, unknown>)[key] = incoming[key];
  }
  return merged;
}

function fillAddress(home: ZillowHome, address: unknown) {
  if (typeof address === 'string') {
    home.address = address.trim() || null;
    // "1 Main St, Boston, MA 02108" or "1 Main St, Toronto, ON M5V 2X3".
    const match = address.trim().match(/^(.+),\s*([^,]+),\s*([A-Z]{2})\s+(\d{5}(?:-\d{4})?|[A-Z]\d[A-Z]\s?\d[A-Z]\d)$/i);
    if (match) Object.assign(home, { street_address: match[1], city: match[2], state: match[3].toUpperCase(), postal_code: postalCode(match[4]) });
  } else if (isRecord(address)) {
    const candidates = {
      street_address: ['streetAddress', 'addressStreet'], city: ['addressLocality', 'city', 'addressCity'],
      state: ['addressRegion', 'state', 'addressState'], postal_code: ['postalCode', 'zipcode', 'addressZipcode'],
    } as const;
    for (const [key, names] of Object.entries(candidates) as [keyof typeof candidates, readonly string[]][]) {
      const value = first(...names.map((name) => address[name]), home[key]);
      home[key] = value == null ? null : String(value);
    }
  }
}

/** `M5V2X3` → `M5V 2X3`; `02108-1234` → `02108`. */
function postalCode(value: string): string {
  const canadian = value.trim().toUpperCase().match(/^([A-Z]\d[A-Z])\s?(\d[A-Z]\d)$/);
  return canadian ? `${canadian[1]} ${canadian[2]}` : value.trim().slice(0, 5);
}

/**
 * The currency of a price label. "C$" is always Canadian dollars; a plain "$"
 * is the search's local currency (US dollars, or Canadian dollars on a Canadian search).
 */
const labelCurrency = (label: string, local: 'USD' | 'CAD') => (label.startsWith('C$') ? 'CAD' : label.startsWith('$') ? local : null);

/** One entry of Zillow's rendered `listResults` array. */
export function zillowHomeFromResult(result: Record<string, unknown>, base: string, local: 'USD' | 'CAD' = 'USD'): ZillowHome {
  const hdp = result.hdpData;
  const info = isRecord(hdp) && isRecord(hdp.homeInfo) ? hdp.homeInfo : {};
  const url = zillowPropertyUrl(first(result.detailUrl, result.hdpUrl, result.url, info.hdpUrl), base);
  const home = newHome(first(result.zpid, info.zpid) ?? zpidFromUrl(url), url);
  fillAddress(home, result.address);
  fillAddress(home, { ...info, ...Object.fromEntries(Object.entries(result).filter(([, value]) => value != null)) });
  home.price = zillowMetric(first(result.unformattedPrice, info.price, result.price));
  const currency = first(result.currency, info.currency);
  const label = String(result.price ?? '');
  home.currency = currency != null ? String(currency) : labelCurrency(label, local);
  const pick = (...names: string[]) => zillowMetric(first(...names.map((n) => result[n]), ...names.map((n) => info[n])));
  home.beds = pick('beds', 'bedrooms');
  home.baths = pick('baths', 'bathrooms');
  home.square_feet = pick('area', 'livingArea');
  home.days_on_zillow = pick('daysOnZillow');
  home.year_built = pick('yearBuilt');
  home.lot_size = pick('lotAreaValue');
  const position = isRecord(result.latLong) ? result.latLong : {};
  home.latitude = coordinate(first(position.latitude, result.latitude, info.latitude), 90);
  home.longitude = coordinate(first(position.longitude, result.longitude, info.longitude), 180);
  const unit = first(result.lotAreaUnit, info.lotAreaUnit);
  home.lot_size_unit = unit == null ? null : String(unit);
  // Zillow uses zero in these fields for "unavailable"; a zero bed count is a real studio.
  for (const key of ['price', 'square_feet', 'year_built'] as const) if (home[key] === 0) home[key] = null;
  if (home.latitude === 0 && home.longitude === 0) home.latitude = home.longitude = null;
  const type = first(result.homeType, info.homeType);
  home.property_type = type == null ? null : String(type);
  const status = first(result.statusText, result.homeStatus, info.homeStatus);
  home.status = status == null ? null : String(status);
  home.description = typeof result.description === 'string' ? result.description : null;
  const image = first(result.imgSrc, result.image);
  if (typeof image === 'string' && image.startsWith('https://')) home.images = [image];
  return home;
}

const STAT_PATTERNS = {
  beds: /^(?:\d+(?:\.\d+)?\s+(?:bds?|beds?)|Studio)$/i,
  baths: /^\d+(?:\.\d+)?\s+(?:ba|baths?)$/i,
  square_feet: /^[\d,]+\s+sq\.?\s*ft\.?$/i,
} as const;

function homeFromCard(card: Element, base: string, warnings: string[], local: 'USD' | 'CAD'): ZillowHome | null {
  const link = [...card.querySelectorAll('a')].find((a) => zillowPropertyUrl(a.getAttribute('href'), base));
  if (!link) return null;
  const url = zillowPropertyUrl(link.getAttribute('href'), base);
  const home = newHome(zpidFromUrl(url) ?? card.getAttribute('data-zpid'), url);
  const raw = home.raw_fields!;
  raw.card_text = visibleText(card);
  const address = card.querySelector('address');
  if (address) fillAddress(home, visibleText(address));
  for (const node of selfAndDescendants(card)) {
    const name = first(node.getAttribute('data-test'), node.getAttribute('data-testid'));
    const value = visibleText(node);
    if (name && value) {
      raw[name] = value;
      if (name === 'property-card-price') {
        home.price = zillowMetric(value);
        home.currency = labelCurrency(value, local);
      } else if (name === 'property-card-addr') fillAddress(home, value);
    }
    for (const [key, pattern] of Object.entries(STAT_PATTERNS) as [keyof typeof STAT_PATTERNS, RegExp][]) {
      if (home[key] == null && pattern.test(value)) home[key] = value.toLowerCase() === 'studio' ? 0 : zillowMetric(value);
    }
  }
  for (const image of card.querySelectorAll('img')) {
    const value = first(image.getAttribute('src'), image.getAttribute('data-src'));
    if (value?.startsWith('https://')) home.images!.push(value);
  }
  // Card-local JSON-LD can carry address and offer details that are not visible.
  const { values, failures } = jsonScripts(card, 'application/ld+json');
  if (failures) warnings.push('A card JSON-LD block could not be decoded.');
  for (const object of values.flatMap((value) => [...jsonObjects(value)])) {
    fillAddress(home, object.address);
    if (isRecord(object.offers)) {
      home.price = home.price ?? zillowMetric(object.offers.price);
      home.currency = home.currency ?? (typeof object.offers.priceCurrency === 'string' ? object.offers.priceCurrency : null);
    }
  }
  return home;
}

function isResultCard(card: Element): boolean {
  const test = first(card.getAttribute('data-test'), card.getAttribute('data-testid')) ?? '';
  if (test.startsWith('home-rec-card')) return false;
  if (!(test === 'property-card' || card.classList.contains('list-card') || (card.tagName === 'ARTICLE' && card.classList.contains('property-card')))) return false;
  // Homepage recommendations are not ZIP search results.
  return !(card.parentElement?.getAttribute('data-testid') ?? '').startsWith('home-rec-card');
}

/** Page numbers linked from the results pagination (never the recommendation carousels). */
function paginationPages(root: ParentNode, current: number): { pages: Set<number>; found: boolean } {
  const pages = new Set<number>();
  const navs = [...root.querySelectorAll(PAGINATION)];
  for (const nav of navs) {
    for (const link of nav.querySelectorAll('a')) {
      if (link.getAttribute('aria-disabled') === 'true' || link.getAttribute('aria-current') === 'page') continue;
      const label = visibleText(link) || link.getAttribute('title') || link.getAttribute('aria-label') || '';
      const number = Number(label.replace(/^page\s+/i, '').trim());
      if (Number.isInteger(number) && number > 0 && number !== current) pages.add(number);
    }
  }
  return { pages, found: navs.length > 0 };
}

/**
 * The number of results Zillow reports for the whole search: `totalResultCount`
 * in the page data, else the visible "4 results" label. Null when not shown.
 */
function reportedTotal(values: unknown[], roots: ParentNode[]): number | null {
  for (const object of values.flatMap((value) => [...jsonObjects(value)])) {
    const list = object.searchList;
    if (isRecord(list) && typeof list.totalResultCount === 'number' && Number.isInteger(list.totalResultCount) && list.totalResultCount >= 0) return list.totalResultCount;
  }
  for (const root of roots) {
    for (const label of root.querySelectorAll('.result-count, [class*="result-count"], [data-test*="result-count"], [data-testid*="result-count"]')) {
      const match = visibleText(label).match(/^([\d,]+)\s+(?:results?|homes?)\b/i);
      if (match) return Number(match[1].replace(/,/g, ''));
    }
  }
  return null;
}

function totalPages(values: unknown[]): number | null {
  for (const object of values.flatMap((value) => [...jsonObjects(value)])) {
    const list = object.searchList;
    if (isRecord(list) && typeof list.totalPages === 'number' && Number.isInteger(list.totalPages) && list.totalPages > 0) return list.totalPages;
  }
  return null;
}

export function extractZillowPage(captured: CapturedPage, context: ExtractionContext): PageExtraction<ZillowHome> {
  const homes = new Map<string, ZillowHome>();
  const warnings: string[] = [];
  const local = context.target.country === 'CA' ? 'CAD' : 'USD';
  const store = (home: ZillowHome | null) => {
    const key = home?.zpid ?? home?.listing_url;
    if (!home || !key) return;
    home.last_checked_at = context.observedAt;
    const existing = homes.get(key);
    homes.set(key, existing ? mergeZillowHomes(existing, home) : home);
  };
  let empty = false;
  let verification = false;
  const pages = new Set<number>();
  let paginationFound = false;
  let total: number | null = null;

  // Real results first, in Zillow's order: the result data, then the cards in list order
  // (scroll snapshots top to bottom, then the whole page). Zillow's "nearby"/recommended
  // padding comes after them and is cut off at the reported result count.
  const allValues: unknown[] = [];
  for (const root of captured.documents) {
    // Only result arrays (`listResults`): never `relaxedResults`, homepage recommendations or cached homes.
    const { values, failures } = jsonScripts(root, 'application/json');
    if (failures) warnings.push('A rendered JSON block could not be decoded.');
    allValues.push(...values);
    for (const object of values.flatMap((value) => [...jsonObjects(value)])) {
      if (!Array.isArray(object.listResults)) continue;
      for (const result of object.listResults) if (isRecord(result)) store(zillowHomeFromResult(result, captured.url, local));
    }
    total = total ?? totalPages(values);
  }
  const [wholePage, ...snapshots] = captured.documents;
  for (const root of [...snapshots, ...(wholePage ? [wholePage] : [])]) {
    // Visible cards also work when the site does not expose a rendered result array.
    for (const card of root.querySelectorAll(CARDS)) {
      if (isResultCard(card)) store(homeFromCard(card, captured.url, warnings, local));
    }
  }
  for (const root of captured.documents) {
    const pagination = paginationPages(root, context.page);
    pagination.pages.forEach((page) => pages.add(page));
    paginationFound ||= pagination.found;
    empty ||= EMPTY.test(visibleText(root as unknown as Node));
    verification ||= isVerificationPage(root);
  }

  const found = [...homes.values()];
  const outcome = found.length ? 'results' : verification ? 'verification' : empty ? 'empty' : 'unrecognized';
  const linkedLast = pages.size ? Math.max(...pages) : null;
  // Without pagination controls in the snapshot, fall back to the result data's page count.
  const lastPage = paginationFound ? linkedLast : total;
  return { outcome, homes: found, hasNextPage: outcome === 'results' && (paginationFound ? pages.has(context.page + 1) : (total ?? 0) > context.page), lastPage, warnings,
    totalResults: reportedTotal(allValues, captured.documents) };
}
