/**
 * Contract between the UI and the geography provider (src/services/geography).
 * Listings do not come from a provider: they come from the collectors.
 */
import type { CountryCode, LocationId, LocationSuggestion, SourceLocation } from './geo';

export interface ResponseMeta {
  /** When the data was produced. */
  lastUpdated: string;
}

export interface ApiResponse<T> {
  data: T;
  meta: ResponseMeta;
}

export type DataErrorCode = 'NETWORK' | 'NOT_FOUND' | 'UNAVAILABLE';

export class DataProviderError extends Error {
  readonly code: DataErrorCode;
  constructor(code: DataErrorCode, message: string) {
    super(message);
    this.name = 'DataProviderError';
    this.code = code;
  }
}

export interface GeographyProvider {
  /** ZIP and postal codes, recognised as typed. */
  searchLocations(request: { query: string; limit?: number; countryCode?: CountryCode }): Promise<ApiResponse<LocationSuggestion[]>>;
  /** Geocodes an address (an explicit search; never per keystroke). */
  findAddresses(query: string, signal?: AbortSignal): Promise<LocationSuggestion[]>;
  getLocation(request: { locationId: LocationId }): Promise<ApiResponse<SourceLocation>>;
}
