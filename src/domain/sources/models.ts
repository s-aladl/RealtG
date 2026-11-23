/**
 * Multi-source listing models.
 *
 * Several housing websites and data providers are searched for one location;
 * their records are kept per source and merged into unique properties.
 */
import type { Coordinates, CountryCode, LocationId, SearchRadius } from '../models/geo';
import type { CurrencyCode, PropertyListing } from '../models/property';

export type SourceId = string;

export interface HousingDataSource {
  id: SourceId;
  name: string;
  websiteUrl: string;
  /** Monogram and colour used for the source badge (not an official logo). */
  monogram: string;
  brandColor: string;
  description: string;
  /** Countries the service covers. */
  countries: CountryCode[];
  /** The source's results page for a US ZIP code. */
  zipUrl?: (zipcode: string) => string;
  /** The source's site per country, when it differs (e.g. Redfin Canada). */
  countryWebsites?: Partial<Record<CountryCode, string>>;
}

/** What a source must cover to be relevant to a location. */
export interface SourceCoverageTarget {
  countryCode: CountryCode;
  /** Province/state code when the location lies in one; null for country-wide areas. */
  admin1Code?: string | null;
}

export function sourceCovers(source: HousingDataSource, target: SourceCoverageTarget): boolean {
  return source.countries.includes(target.countryCode);
}

export type SourceSearchStatus = 'idle' | 'loading' | 'success' | 'error';

/** Search-result fields may be absent or locked at the provider. Never fill them with zeroes. */
export interface SourcePropertyListing extends Omit<PropertyListing,
  'askingPrice' | 'bedrooms' | 'bathrooms' | 'interiorAreaSqft' | 'daysOnMarket' | 'listedDate' | 'coordinates' | 'propertyType' | 'status'> {
  askingPrice: number | null;
  bedrooms: number | null;
  bathrooms: number | null;
  interiorAreaSqft: number | null;
  daysOnMarket: number | null;
  listedDate: string | null;
  coordinates: PropertyListing['coordinates'] | null;
  propertyType: PropertyListing['propertyType'] | null;
  status: PropertyListing['status'] | null;
  /** Home (a building) or lot / vacant land. Absent on records stored before it existed (treated as a home). */
  kind?: 'home' | 'land';
  /** Lot area in square feet, when the source shows it. */
  lotSizeSqft?: number | null;
  photos?: string[];
  description?: string | null;
  listingUrl?: string;
  unavailableReasons?: Record<string, string>;
}

/** One source's record of a property — the unit a provider returns. */
export interface SourceListingRecord {
  sourceId: SourceId;
  /** The provider's own listing identifier. */
  sourceListingId: string;
  /** Link to the original listing on the source website. */
  listingUrl: string;
  askingPrice: number | null;
  currency: CurrencyCode;
  /** When this source last confirmed the record (ISO). */
  lastCheckedAt: string;
  /** The property as described by this source. */
  listing: SourcePropertyListing;
}

/** A source's contribution to a merged property card. */
export interface ListingSourceReference {
  sourceId: SourceId;
  sourceListingId: string;
  listingUrl: string;
  askingPrice: number | null;
  currency: CurrencyCode;
  lastCheckedAt: string;
  daysOnMarket: number | null;
}

/**
 * A unique property assembled from every source that lists it.
 * (`PropertyListing` in `models/property.ts` is the per-property shape; this
 * wraps it with source attribution.)
 */
export interface AggregatedProperty {
  /** Deduplication key from the normalised address. */
  key: string;
  /** Merged view; `askingPrice` is the canonical price. */
  listing: SourcePropertyListing;
  /** Every source record for this property, canonical first. */
  sources: ListingSourceReference[];
  /** The source whose price is used for comparisons. */
  canonicalSourceId: SourceId;
  /** True when sources report different asking prices. */
  hasPriceConflict: boolean;
  lastCheckedAt: string;
}

/** Identifies what a source should search. */
export interface SourceQuery {
  /** Storage key: location id plus search size. */
  locationKey: string;
  locationId: LocationId;
  /** Square search size (side length); null = the location's own area (a ZIP code). */
  radius: SearchRadius | null;
  /** Centre of the location, needed for square searches. */
  center?: Coordinates | null;
  /** Normalised postal code of the location (an address's ZIP), when known. */
  postalCode?: string | null;
  /** City of the location, when known (Redfin Canada searches per city). */
  city?: string | null;
  countryCode: CountryCode;
  admin1Code: string | null;
  label: string;
}

export interface SourceState {
  status: SourceSearchStatus;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  error: string | null;
  /** Records from the last successful search; kept when a later refresh fails. */
  records: SourceListingRecord[];
}

export interface SourceActivityEntry {
  id: string;
  sourceId: SourceId;
  at: string;
  status: 'success' | 'error';
  recordCount: number;
  error?: string;
}

/** Everything known about one location: per-source results, statuses, and history. */
export interface LocationFeedState {
  locationKey: string;
  locationId: LocationId;
  radius: SearchRadius | null;
  countryCode: CountryCode;
  /** Absent on results stored before sources became region-aware. */
  admin1Code?: string | null;
  label: string;
  sources: Record<SourceId, SourceState>;
  activity: SourceActivityEntry[];
  lastSearchedAt: string | null;
}

export interface FeedStatistics {
  uniqueProperties: number;
  totalRecords: number;
  averagePrice: number | null;
  medianPrice: number | null;
  averagePricePerSqft: number | null;
}

export const EMPTY_SOURCE_STATE: SourceState = { status: 'idle', lastAttemptAt: null, lastSuccessAt: null, error: null, records: [] };

export function locationKeyFor(locationId: LocationId, radius: SearchRadius | null): string {
  return radius ? `${locationId}|${radius.value}${radius.unit}` : locationId;
}
