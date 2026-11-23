/**
 * Merging source records into unique properties.
 *
 * DUPLICATES: records are the same property when their normalised street
 * address, unit, postal code, and country match (`propertyKey`).
 *
 * CANONICAL PRICE RULE (freshness first, then data quality):
 *   1. Find the most recently checked record for the property.
 *   2. Records checked within `FRESHNESS_WINDOW_MS` (24 h) of it count as
 *      equally fresh; older records are treated as stale.
 *   3. Among the fresh records, the source ranked highest in `sourceOrder`
 *      (the catalogue's data-quality order) supplies the price.
 * That price is used for sorting, statistics, and comparisons. Prices are
 * never averaged, and every source's own price stays on the property for
 * inspection — nothing is discarded.
 */
import { normalizeText } from '../geo/search';
import { mean, median } from '../stats';
import type { PropertyAddress } from '../models/property';
import type { AggregatedProperty, FeedStatistics, ListingSourceReference, SourceId, SourceListingRecord } from './models';

const STREET_WORDS: Record<string, string> = {
  st: 'street', ave: 'avenue', av: 'avenue', rd: 'road', blvd: 'boulevard', dr: 'drive', ln: 'lane', ct: 'court',
  hwy: 'highway', pkwy: 'parkway', pl: 'place', sq: 'square', ter: 'terrace', trl: 'trail',
  n: 'north', s: 'south', e: 'east', w: 'west', ne: 'northeast', nw: 'northwest', se: 'southeast', sw: 'southwest',
};
/** Records checked within this window of the newest one are considered equally fresh. */
const FRESHNESS_WINDOW_MS = 24 * 60 * 60 * 1000;

const UNIT_MARKERS = new Set(['apt', 'apartment', 'unit', 'suite', 'ste']);

/** Lower-cases, strips punctuation, and expands common abbreviations. */
function normalizeStreet(line: string): string {
  return normalizeText(line)
    .split(' ')
    .filter((word) => !UNIT_MARKERS.has(word))
    .map((word) => STREET_WORDS[word] ?? word)
    .join(' ');
}

export function propertyKey(address: PropertyAddress): string {
  const unit = normalizeText(address.unit ?? '').replace(/ /g, '');
  const postal = address.postalCode.replace(/\s/g, '').toLowerCase();
  return [address.countryCode.toLowerCase(), postal, normalizeStreet(address.line1), unit].join('|');
}

export function mergeSourceRecords(records: SourceListingRecord[], sourceOrder: SourceId[] = []): AggregatedProperty[] {
  const rank = (id: SourceId) => {
    const index = sourceOrder.indexOf(id);
    return index === -1 ? sourceOrder.length : index;
  };
  const groups = new Map<string, SourceListingRecord[]>();
  for (const record of records) {
    const address = record.listing.address;
    const key = address.line1.trim() && address.postalCode.trim() ? propertyKey(address) : `${address.countryCode}|${record.sourceId}|${record.sourceListingId}`;
    const group = groups.get(key);
    if (group) group.push(record);
    else groups.set(key, [record]);
  }

  return [...groups.entries()].map(([key, group]) => {
    const checked = (r: SourceListingRecord) => new Date(r.lastCheckedAt).getTime();
    const newest = Math.max(...group.map(checked));
    const canonical = group
      .filter((r) => checked(r) >= newest - FRESHNESS_WINDOW_MS)
      .sort((a, b) => rank(a.sourceId) - rank(b.sourceId) || checked(b) - checked(a))[0];
    const ordered = [canonical, ...group.filter((r) => r !== canonical).sort((a, b) => checked(b) - checked(a) || rank(a.sourceId) - rank(b.sourceId))];
    const sources: ListingSourceReference[] = ordered.map((r) => ({
      sourceId: r.sourceId,
      sourceListingId: r.sourceListingId,
      listingUrl: r.listingUrl,
      askingPrice: r.askingPrice,
      currency: r.currency,
      lastCheckedAt: r.lastCheckedAt,
      daysOnMarket: r.listing.daysOnMarket,
    }));

    return {
      key,
      listing: {
        ...canonical.listing,
        askingPrice: canonical.askingPrice,
        // One source may only show a lot where another shows land explicitly.
        kind: group.some((r) => r.listing.kind === 'land') ? 'land' : canonical.listing.kind,
        lotSizeSqft: canonical.listing.lotSizeSqft ?? group.find((r) => r.listing.lotSizeSqft != null)?.listing.lotSizeSqft ?? null,
      },
      sources,
      canonicalSourceId: canonical.sourceId,
      hasPriceConflict: new Set(group.flatMap((r) => r.askingPrice == null ? [] : [r.askingPrice])).size > 1,
      lastCheckedAt: canonical.lastCheckedAt,
    };
  });
}

/**
 * How far a property's price per sq ft sits from the area average, in percent
 * (negative = cheaper than average). The average comes from unique properties.
 */
export function differenceFromAreaAverage(property: AggregatedProperty, statistics: FeedStatistics): number | null {
  const average = statistics.averagePricePerSqft;
  if (!average || property.listing.askingPrice == null || property.listing.interiorAreaSqft == null || property.listing.interiorAreaSqft <= 0) return null;
  return ((property.listing.askingPrice / property.listing.interiorAreaSqft - average) / average) * 100;
}

/** Statistics over UNIQUE properties, so a home on three sites counts once. */
export function computeFeedStatistics(properties: AggregatedProperty[], totalRecords: number): FeedStatistics {
  const prices = properties.flatMap((p) => p.listing.askingPrice == null ? [] : [p.listing.askingPrice]);
  const perSqft = properties
    .flatMap((p) => p.listing.askingPrice != null && p.listing.interiorAreaSqft != null && p.listing.interiorAreaSqft > 0
      ? [p.listing.askingPrice / p.listing.interiorAreaSqft] : []);
  return {
    uniqueProperties: properties.length,
    totalRecords,
    averagePrice: mean(prices),
    medianPrice: median(prices),
    averagePricePerSqft: mean(perSqft),
  };
}
