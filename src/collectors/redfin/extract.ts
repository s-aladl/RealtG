/**
 * Redfin results-page extraction from the rendered DOM: table rows, home
 * cards, and property-specific JSON-LD, merged by Redfin home id.
 */
import { coordinate, isRecord, isVerificationPage, jsonObjects, jsonScripts, selfAndDescendants, visibleText } from '../core/dom';
import type { BoundingBox } from '@/domain/models/geo';
import type { CapturedPage, ExtractionContext, PageExtraction } from '../core/types';
import type { RedfinHome } from './types';

/** Redfin United States and Redfin Canada. */
const HOSTS = new Set(['www.redfin.com', 'redfin.com', 'www.redfin.ca', 'redfin.ca']);
export const REDFIN_CA_PROVINCES = ['ab', 'bc', 'mb', 'nb', 'nl', 'ns', 'nt', 'nu', 'on', 'pe', 'qc', 'sk', 'yt'];
const CA_POSTAL = /^([A-Z]\d[A-Z])\s?(\d[A-Z]\d)$/i;
const CARD_CLASSES = ['bp-Homecard', 'HomeCard', 'HomeCardContainer'];
const EMPTY = /\b(?:0 homes?|no (?:homes|results|listings) (?:found|match))\b/i;
const FIELDS = ['address', 'street_address', 'city', 'state', 'postal_code', 'price', 'currency', 'beds', 'baths', 'square_feet', 'price_per_square_foot',
  'days_on_redfin', 'neighborhood', 'property_type', 'latitude', 'longitude', 'description'] as const;
const RESIDENCE_TYPES = ['SingleFamilyResidence', 'Residence', 'Apartment', 'House', 'Product'];

/** A single unambiguous number ("$600,000", "2 beds", "107 days"); ranges and locked values give null. */
export function redfinNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const match = value.trim().replace(/,/g, '').match(/^\$?\s*(\d+(?:\.\d+)?)\s*(?:beds?|baths?|sq\.?\s*ft\.?|days?)?$/i);
  if (!match) return null;
  const number = Number(match[1]);
  return Number.isFinite(number) ? number : null;
}

/** A canonical https://www.redfin.com/…/home/<id> (or www.redfin.ca) link, or null. */
export function redfinListingUrl(value: unknown, base: string): string | null {
  if (typeof value !== 'string') return null;
  let url: URL;
  try { url = new URL(value, base); } catch { return null; }
  if (url.protocol !== 'https:' || !HOSTS.has(url.hostname) || !/\/home\/\d+\/?$/.test(url.pathname)) return null;
  return `https://www.${url.hostname.replace(/^www\./, '')}${url.pathname.replace(/\/+$/, '')}`;
}

/** Redfin Canada's search pages are per city: `/on/london`. */
export function redfinCitySlug(city: string): string {
  return city.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** A Redfin Canada square search: `https://www.redfin.ca/<province>/<city>/filter/viewport=N:S:E:W[/page-<n>]`. */
export function redfinCanadaPageUrl(province: string, city: string, page: number, bounds: BoundingBox): string {
  return `https://www.redfin.ca/${province.toLowerCase()}/${redfinCitySlug(city)}/filter/${redfinViewport(bounds)}${page > 1 ? `/page-${page}` : ''}`;
}

/** Redfin's map viewport filter: `viewport=<north>:<south>:<east>:<west>`. */
export const redfinViewport = (bounds: BoundingBox) => `viewport=${[bounds.north, bounds.south, bounds.east, bounds.west].map((n) => n.toFixed(5)).join(':')}`;

/**
 * Results page for a ZIP (`/zipcode/<ZIP>/`, `/zipcode/<ZIP>/page-<n>`), or for a
 * square map area (`/zipcode/<ZIP>/filter/viewport=N:S:E:W[/page-<n>]`).
 */
export function redfinPageUrl(zipcode: string, page: number, bounds?: BoundingBox | null): string {
  const filter = bounds ? `/filter/${redfinViewport(bounds)}` : '';
  return `https://www.redfin.com/zipcode/${zipcode}${filter}${page > 1 ? `/page-${page}` : bounds ? '' : '/'}`;
}

/**
 * The searched area (`zipcode/48202` or `on/london`), filter and page number
 * of a Redfin results path, or null for other pages.
 */
export function parseRedfinResultsPath(pathname: string): { area: string; filter: string | null; page: number } | null {
  const zip = pathname.match(/^\/zipcode\/(\d{5})(?:\/filter\/([^/]+))?(?:\/page-(\d+))?\/?$/);
  if (zip) return { area: `zipcode/${zip[1]}`, filter: zip[2] ?? null, page: Number(zip[3] ?? 1) };
  const city = pathname.match(/^\/([a-z]{2})\/([a-z0-9-]+)(?:\/filter\/([^/]+))?(?:\/page-(\d+))?\/?$/i);
  if (city && REDFIN_CA_PROVINCES.includes(city[1].toLowerCase())) {
    return { area: `${city[1].toLowerCase()}/${city[2].toLowerCase()}`, filter: city[3] ?? null, page: Number(city[4] ?? 1) };
  }
  return null;
}

/** The area part of a results address, for comparing pages of the same search. */
export function redfinSearchArea(url: string): string | null {
  try { return parseRedfinResultsPath(new URL(url).pathname)?.area ?? null; } catch { return null; }
}

function newHome(url: string): RedfinHome {
  return { home_id: url.slice(url.lastIndexOf('/') + 1), listing_url: url, ...Object.fromEntries(FIELDS.map((key) => [key, null])), images: [], raw_fields: {} };
}

export function mergeRedfinHomes(target: RedfinHome, incoming: RedfinHome): RedfinHome {
  const seen = new Set((target.images ?? []).map((image) => `${image.attribute}\n${image.value}`));
  const merged: RedfinHome = {
    ...target,
    raw_fields: { ...target.raw_fields, ...incoming.raw_fields },
    images: [...(target.images ?? []), ...(incoming.images ?? []).filter((image) => !seen.has(`${image.attribute}\n${image.value}`))],
  };
  for (const key of [...FIELDS, 'last_checked_at'] as const) {
    if (merged[key] == null && incoming[key] != null) (merged as unknown as Record<string, unknown>)[key] = incoming[key];
  }
  return merged;
}

/** `N6A1A1` / `n6a 1a1` → `N6A 1A1`; US ZIP codes unchanged. */
function normalizePostal(value: string): string {
  const canadian = value.trim().match(CA_POSTAL);
  return canadian ? `${canadian[1]} ${canadian[2]}`.toUpperCase() : value.trim();
}

/** Redfin shows "$" on both sites: US dollars on redfin.com, Canadian dollars on redfin.ca. */
const currencyFor = (url: string) => (new URL(url).hostname.endsWith('redfin.ca') ? 'CAD' : 'USD');

function enrichAddress(home: RedfinHome, title: string | null | undefined) {
  if (!title) return;
  home.address = title;
  // "1 Main St, London, ON N6A 1A1" or "1 Main St, Boston, MA 02108".
  const match = title.match(/^(.+),\s*([^,]+),\s*([A-Z]{2})(?:\s+(\d{5}|[A-Z]\d[A-Z]\s?\d[A-Z]\d))?$/i);
  if (match) Object.assign(home, { street_address: match[1], city: match[2], state: match[3].toUpperCase(), postal_code: match[4] ? normalizePostal(match[4]) : null });
  const path = new URL(home.listing_url).pathname;
  const fromPath = path.match(/-(\d{5})(?:\/|$)/)?.[1] ?? path.match(/-([A-Z]\d[A-Z])-?(\d[A-Z]\d)(?:\/|$)/i)?.slice(1, 3).join(' ');
  if (home.postal_code == null && fromPath) home.postal_code = normalizePostal(fromPath);
}

const firstLink = (root: Element, base: string) => [...root.querySelectorAll('a')].find((a) => redfinListingUrl(a.getAttribute('href'), base));

/** Card wrappers, innermost only, so a nested wrapper never counts as another home. */
function homeCards(root: ParentNode): Element[] {
  const candidates = [...root.querySelectorAll(`${CARD_CLASSES.map((c) => `.${c}`).join(', ')}, [data-rf-test-name="basicNode-homeCard"]`)];
  const set = new Set(candidates);
  return candidates.filter((card) => ![...card.querySelectorAll('*')].some((child) => set.has(child)));
}

function fieldText(card: Element, classes: readonly string[], testNames: readonly string[]): string {
  for (const name of classes) {
    const value = visibleText(selfAndDescendants(card).find((node) => node.classList.contains(name)));
    if (value) return value;
  }
  return visibleText(selfAndDescendants(card).find((node) => testNames.includes(node.getAttribute('data-rf-test-name') ?? '') && visibleText(node)));
}

const METRIC_CLASSES = {
  price: ['bp-Homecard__Price--value', 'bp-Homecard__Price', 'homecardV2Price', 'homecardPrice'],
  beds: ['bp-Homecard__Stats--beds'],
  baths: ['bp-Homecard__Stats--baths'],
  sqft: ['bp-Homecard__Stats--sqft'],
} as const;
const METRIC_UNITS = { beds: /^(?:\d[\d,]*(?:\.\d+)?\s+beds?|Studio)$/i, baths: /^\d[\d,]*(?:\.\d+)?\s+baths?$/i, sqft: /^\d[\d,]*(?:\.\d+)?\s+sq\.?\s*ft\.?$/i } as const;

function cardMetric(card: Element, name: keyof typeof METRIC_CLASSES): string {
  const value = fieldText(card, METRIC_CLASSES[name], [`homecard-${name}`]);
  if (value || name === 'price') return value;
  // Legacy cards have one generic stats element per metric, identified by its unit.
  return visibleText(selfAndDescendants(card).find((node) => METRIC_UNITS[name].test(visibleText(node))));
}

function fromTableRow(row: Element, base: string): RedfinHome | null {
  const link = firstLink(row, base);
  if (!link) return null;
  const home = newHome(redfinListingUrl(link.getAttribute('href'), base)!);
  const columns: Record<string, string> = {};
  for (const cell of row.querySelectorAll('td')) {
    for (const name of cell.classList) if (name.startsWith('col_')) columns[name.slice(4)] = visibleText(cell);
  }
  Object.assign(home.raw_fields!, columns);
  enrichAddress(home, link.getAttribute('title') || visibleText(link));
  home.price = redfinNumber(columns.price);
  home.beds = (columns.beds ?? '').toLowerCase() === 'studio' ? 0 : redfinNumber(columns.beds);
  home.baths = redfinNumber(columns.baths);
  home.square_feet = redfinNumber(columns.sqft);
  home.price_per_square_foot = redfinNumber(columns.ppsqft);
  home.days_on_redfin = redfinNumber(columns.days);
  home.currency = (columns.price ?? '').startsWith('$') ? currencyFor(home.listing_url) : null;
  home.neighborhood = columns.location || null;
  const icon = row.querySelector('.property-icon');
  home.property_type = icon ? [...icon.classList].find((c) => c !== 'property-icon' && !c.startsWith('bp-')) ?? null : null;
  return home;
}

function fromCard(card: Element, base: string): RedfinHome | null {
  const link = firstLink(card, base);
  if (!link) return null;
  const home = newHome(redfinListingUrl(link.getAttribute('href'), base)!);
  enrichAddress(home, fieldText(card, ['bp-Homecard__Address', 'homeAddressV2', 'homeAddress'], ['homecard-address']) || link.getAttribute('title') || visibleText(link));
  const raw = home.raw_fields!;
  for (const [metric, key] of [['price', 'price'], ['beds', 'beds'], ['baths', 'baths'], ['sqft', 'square_feet']] as const) {
    const value = cardMetric(card, metric);
    raw[`card_${metric}`] = value;
    home[key] = key === 'beds' && value.toLowerCase() === 'studio' ? 0 : redfinNumber(value);
  }
  home.currency = cardMetric(card, 'price').startsWith('$') ? currencyFor(home.listing_url) : null;
  // The expanded card beside the table keeps remarks and amenities in its section.
  const section = card.closest('.TableViewHomecardSection') ?? card;
  home.description = visibleText(section.querySelector('.TableViewHomecardContent__ListingRemarks')) || null;
  for (const item of selfAndDescendants(section)) {
    const name = item.getAttribute('data-rf-test-name');
    const value = name ? visibleText(item) : '';
    if (name && value) raw[name] = value;
  }
  for (const image of card.querySelectorAll('img')) {
    for (const attribute of ['src', 'data-src', 'srcset']) {
      const value = image.getAttribute(attribute);
      if (value) home.images!.push({ attribute, value });
    }
  }
  return home;
}

function fromStructuredData(object: Record<string, unknown>, base: string): RedfinHome | null {
  const url = redfinListingUrl(object.url ?? object.URL ?? object['@id'], base);
  if (!url) return null;
  const home = newHome(url);
  let kind = object['@type'];
  if (Array.isArray(kind)) kind = kind.find((value) => value === 'Event' || RESIDENCE_TYPES.includes(value));
  if (typeof kind !== 'string') kind = null;
  const place = kind === 'Event' ? (isRecord(object.location) ? object.location : {}) : object;
  if (isRecord(place.address)) {
    const address = place.address;
    const text = (value: unknown) => (value == null ? null : String(value));
    home.street_address = text(address.streetAddress);
    home.city = text(address.addressLocality);
    home.state = text(address.addressRegion);
    home.postal_code = text(address.postalCode);
  }
  if (isRecord(place.geo)) {
    home.latitude = coordinate(place.geo.latitude, 90);
    home.longitude = coordinate(place.geo.longitude, 180);
  }
  if (typeof kind === 'string' && RESIDENCE_TYPES.includes(kind)) {
    enrichAddress(home, typeof object.name === 'string' ? object.name : null);
    // numberOfRooms is not the number of bedrooms.
    home.beds = redfinNumber(object.numberOfBedrooms);
    home.baths = redfinNumber(object.numberOfBathroomsTotal);
    home.description = typeof object.description === 'string' ? object.description : null;
    home.property_type = kind !== 'Product' ? kind : null;
    if (isRecord(object.floorSize) && ['FTK', 'SQF'].includes(String(object.floorSize.unitCode))) home.square_feet = redfinNumber(object.floorSize.value);
  }
  if (isRecord(object.offers)) {
    home.price = redfinNumber(object.offers.price);
    home.currency = typeof object.offers.priceCurrency === 'string' ? object.offers.priceCurrency : null;
  }
  return home;
}

/** Page numbers this page links to for the same ZIP, plus the next page when the Next arrow is usable. */
function linkedPages(root: ParentNode, area: string | null, page: number, base: string): Set<number> {
  const pages = new Set<number>();
  for (const link of root.querySelectorAll('a[href]')) {
    let url: URL;
    try { url = new URL(link.getAttribute('href')!, base); } catch { continue; }
    const results = HOSTS.has(url.hostname) ? parseRedfinResultsPath(url.pathname) : null;
    if (results && results.area === area) pages.add(results.page);
  }
  for (const button of root.querySelectorAll('button')) {
    const label = (button.getAttribute('aria-label') ?? '').toLowerCase();
    const next = button.classList.contains('PageArrow__direction--next') || label === 'next' || label === 'next page';
    // Redfin keeps a hidden Next arrow on the last page.
    const unavailable = button.hasAttribute('disabled') || button.hasAttribute('hidden') || button.getAttribute('aria-disabled') === 'true'
      || button.getAttribute('aria-hidden') === 'true' || button.classList.contains('PageArrow--hidden');
    if (next && !unavailable) pages.add(page + 1);
  }
  for (const pagination of root.querySelectorAll('.Pagination')) {
    const match = visibleText(pagination).match(/\bpage\s+\d+\s+of\s+(\d+)\b/i);
    if (match) pages.add(Number(match[1]));
  }
  pages.delete(page);
  return pages;
}

export function extractRedfinPage(captured: CapturedPage, context: ExtractionContext): PageExtraction<RedfinHome> {
  const homes = new Map<string, RedfinHome>();
  const warnings: string[] = [];
  const store = (home: RedfinHome | null) => {
    if (!home) return;
    home.last_checked_at = context.observedAt;
    const existing = homes.get(home.home_id);
    homes.set(home.home_id, existing ? mergeRedfinHomes(existing, home) : home);
  };
  const pages = new Set<number>();
  let empty = false;
  let verification = false;

  for (const root of captured.documents) {
    for (const row of root.querySelectorAll('tr.tableRow')) store(fromTableRow(row, captured.url));
    for (const card of homeCards(root)) store(fromCard(card, captured.url));
    const { values, failures } = jsonScripts(root, 'application/ld+json');
    if (failures) warnings.push('A JSON-LD block could not be decoded.');
    for (const object of values.flatMap((value) => [...jsonObjects(value)])) store(fromStructuredData(object, captured.url));
    linkedPages(root, redfinSearchArea(captured.url), context.page, captured.url).forEach((page) => pages.add(page));
    empty ||= EMPTY.test(visibleText(root as unknown as Node));
    verification ||= isVerificationPage(root);
  }

  const found = [...homes.values()];
  const outcome = found.length ? 'results' : verification ? 'verification' : empty ? 'empty' : 'unrecognized';
  const lastPage = pages.size ? Math.max(...pages) : null;
  if (lastPage != null && lastPage > 10_000) throw new Error(`Unexpected Redfin page count (${lastPage}).`);
  return { outcome, homes: found, hasNextPage: outcome === 'results' && pages.has(context.page + 1), lastPage, warnings,
    totalResults: reportedRedfinTotal(captured.documents) };
}

const SUMMARY = '.homes.summary, [data-rf-test-id="homes-description"], [data-rf-test-name="homes-description"]';

/**
 * The number of homes Redfin reports for the whole search: its results summary
 * ("4 homes"), else "Showing 1-40 of 120 homes" or the pagination's "(120 homes)".
 * Homes beyond it are Redfin's "nearby"/recommended padding. Null when not shown.
 */
export function reportedRedfinTotal(roots: ParentNode[]): number | null {
  const count = (value: string) => Number(value.replace(/,/g, ''));
  for (const root of roots) {
    for (const summary of root.querySelectorAll(SUMMARY)) {
      const match = visibleText(summary).match(/^([\d,]+)\s+homes?\b/i);
      if (match) return count(match[1]);
    }
  }
  for (const root of roots) {
    const text = visibleText(root as unknown as Node);
    const match = text.match(/\bShowing\s+[\d,]+(?:\s*[-–]\s*[\d,]+)?\s+of\s+([\d,]+)\s+homes?\b/i) ?? text.match(/\bpage\s+\d+\s+of\s+\d+\s*\(\s*([\d,]+)\s+homes?\s*\)/i);
    if (match) return count(match[1]);
  }
  return null;
}
