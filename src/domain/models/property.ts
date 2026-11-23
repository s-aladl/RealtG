import type { Coordinates, CountryCode } from './geo';

export type CurrencyCode = 'CAD' | 'USD';

/**
 * Canonical property classes shared by both countries. Country-specific
 * display labels live in `config/countries.ts`.
 */
export type PropertyType = 'detached' | 'semi_detached' | 'townhouse' | 'condo' | 'multi_family';

export const PROPERTY_TYPES: PropertyType[] = ['detached', 'semi_detached', 'townhouse', 'condo', 'multi_family'];

export type ListingStatus = 'active' | 'pending';

export interface PropertyAddress {
  line1: string;
  unit?: string;
  city: string;
  admin1Code: string;
  postalCode: string;
  countryCode: CountryCode;
  neighborhood?: string;
}

/** A row in the listings table and a marker on the map. */
export interface PropertyListing {
  id: string;
  countryCode: CountryCode;
  currency: CurrencyCode;
  address: PropertyAddress;
  coordinates: Coordinates;
  propertyType: PropertyType;
  bedrooms: number;
  bathrooms: number;
  /** Interior living area in square feet (canonical unit). */
  interiorAreaSqft: number;
  yearBuilt: number | null;
  askingPrice: number;
  /** Null when the provider does not report the original asking price. */
  originalAskingPrice: number | null;
  /** ISO date the listing went live. */
  listedDate: string;
  daysOnMarket: number;
  status: ListingStatus;
}
