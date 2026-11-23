import type { CountryCode, GeoPolygon, LocationId, LocationType, SearchRadius } from './geo';
import type { ListingFilters } from '../listings/filters';

export const SAVED_SEARCH_SCHEMA_VERSION = 1;

/**
 * A saved search references a location by its standardized identifier and
 * country — the display name is only a snapshot for rendering the sidebar
 * before the location is re-fetched.
 */
export interface SavedSearch {
  id: string;
  schemaVersion: typeof SAVED_SEARCH_SCHEMA_VERSION;
  locationId: LocationId;
  countryCode: CountryCode;
  locationType: LocationType;
  /** Display snapshot, e.g. "Toronto" and "Ontario, Canada". */
  locationName: string;
  hierarchyLabel: string;
  /** User-supplied label; null → show the location name. */
  customLabel: string | null;
  /** Search radius for point-based locations. */
  radius: SearchRadius | null;
  /** Reserved: listing filters to restore with the search. */
  filters: ListingFilters | null;
  /** Reserved: a user-drawn boundary that overrides the location's own. */
  customBoundary: GeoPolygon | null;
  createdAt: string;
  updatedAt: string;
}

const COUNTRY_CODES: readonly CountryCode[] = ['CA', 'US'];

/** Keeps only well-formed stored entries, so a damaged record never breaks the sidebar. */
export function validateSavedSearches(value: unknown): SavedSearch[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is SavedSearch => typeof v === 'object' && v !== null
    && typeof v.id === 'string'
    && v.schemaVersion === SAVED_SEARCH_SCHEMA_VERSION
    && typeof v.locationId === 'string'
    && COUNTRY_CODES.includes(v.countryCode)
    && typeof v.locationType === 'string'
    && typeof v.locationName === 'string');
}
