/** Listing filtering and sorting for the feed: pure functions over the listings already collected. */
import type { PropertyListing, PropertyType } from '../models/property';
import type { SourcePropertyListing } from '../sources/models';
import { normalizeText } from '../geo/search';

export interface ListingFilters {
  addressQuery: string;
  minPrice: number | null;
  maxPrice: number | null;
  minBedrooms: number | null;
  minBathrooms: number | null;
  minAreaSqft: number | null;
  maxAreaSqft: number | null;
  /** Empty → all types. */
  propertyTypes: PropertyType[];
  maxDaysOnMarket: number | null;
}

export const EMPTY_FILTERS: ListingFilters = {
  addressQuery: '',
  minPrice: null,
  maxPrice: null,
  minBedrooms: null,
  minBathrooms: null,
  minAreaSqft: null,
  maxAreaSqft: null,
  propertyTypes: [],
  maxDaysOnMarket: null,
};

export type ListingSortKey =
  | 'askingPrice'
  | 'interiorAreaSqft'
  | 'pricePerSqft'
  | 'daysOnMarket'
  | 'bedrooms'
  | 'bathrooms';

export interface ListingSort {
  key: ListingSortKey;
  direction: 'asc' | 'desc';
}

export function pricePerSqft(listing: PropertyListing | SourcePropertyListing): number | null {
  return listing.askingPrice != null && listing.interiorAreaSqft != null && listing.interiorAreaSqft > 0 ? listing.askingPrice / listing.interiorAreaSqft : null;
}

export function countActiveFilters(filters: ListingFilters): number {
  return (
    Number(filters.addressQuery.trim() !== '') +
    Number(filters.minPrice != null || filters.maxPrice != null) +
    Number(filters.minBedrooms != null) +
    Number(filters.minBathrooms != null) +
    Number(filters.minAreaSqft != null || filters.maxAreaSqft != null) +
    Number(filters.propertyTypes.length > 0) +
    Number(filters.maxDaysOnMarket != null)
  );
}

export function applyListingFilters<T extends PropertyListing | SourcePropertyListing>(listings: T[], f: ListingFilters): T[] {
  const tokens = normalizeText(f.addressQuery).split(' ').filter(Boolean);
  return listings.filter((l) => {
    if (tokens.length) {
      const a = l.address;
      const haystack = normalizeText(`${a.unit ?? ''} ${a.line1} ${a.neighborhood ?? ''} ${a.city} ${a.postalCode}`);
      const compact = haystack.replace(/ /g, '');
      if (!tokens.every((t) => haystack.includes(t) || compact.includes(t))) return false;
    }
    if (f.minPrice != null && (l.askingPrice == null || l.askingPrice < f.minPrice)) return false;
    if (f.maxPrice != null && (l.askingPrice == null || l.askingPrice > f.maxPrice)) return false;
    if (f.minBedrooms != null && (l.bedrooms == null || l.bedrooms < f.minBedrooms)) return false;
    if (f.minBathrooms != null && (l.bathrooms == null || l.bathrooms < f.minBathrooms)) return false;
    if (f.minAreaSqft != null && (l.interiorAreaSqft == null || l.interiorAreaSqft < f.minAreaSqft)) return false;
    if (f.maxAreaSqft != null && (l.interiorAreaSqft == null || l.interiorAreaSqft > f.maxAreaSqft)) return false;
    if (f.propertyTypes.length && (l.propertyType == null || !f.propertyTypes.includes(l.propertyType))) return false;
    if (f.maxDaysOnMarket != null && (l.daysOnMarket == null || l.daysOnMarket > f.maxDaysOnMarket)) return false;
    return true;
  });
}

function sortValue(listing: PropertyListing | SourcePropertyListing, key: ListingSortKey): number | null {
  return key === 'pricePerSqft' ? pricePerSqft(listing) : listing[key];
}

/** Stable sort; listings without a value for the key always sort last. */
export function sortListings<T extends PropertyListing | SourcePropertyListing>(listings: T[], sort: ListingSort): T[] {
  const sign = sort.direction === 'asc' ? 1 : -1;
  return [...listings].sort((a, b) => {
    const av = sortValue(a, sort.key);
    const bv = sortValue(b, sort.key);
    if (av == null && bv == null) return a.id.localeCompare(b.id);
    if (av == null) return 1;
    if (bv == null) return -1;
    return (av - bv) * sign || a.id.localeCompare(b.id);
  });
}

