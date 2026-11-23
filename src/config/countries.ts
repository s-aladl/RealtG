/**
 * Country-specific display rules: name, locale and currency for formatting, and the labels for
 * location and property types. React components read these instead of hardcoding geographic
 * assumptions. Postal and ZIP code rules live in `src/domain/geo/postal.ts`.
 */
import type { CountryCode, LocationType } from '@/domain/models/geo';
import type { CurrencyCode, PropertyType } from '@/domain/models/property';

interface CountryConfig {
  code: CountryCode;
  name: string;
  locale: string;
  currency: CurrencyCode;
  postalCodeLabel: string;
  locationTypeLabels: Record<LocationType, string>;
  propertyTypeLabels: Record<PropertyType, string>;
}

const baseLocationLabels: Record<LocationType, string> = {
  country: 'Country',
  admin1: 'Region',
  county: 'County',
  metro: 'Metro region',
  city: 'City',
  neighborhood: 'Neighbourhood',
  postal_code: 'Postal code',
  address: 'Address',
};

export const COUNTRIES: Record<CountryCode, CountryConfig> = {
  CA: {
    code: 'CA',
    name: 'Canada',
    locale: 'en-CA',
    currency: 'CAD',
    postalCodeLabel: 'Postal code',
    locationTypeLabels: { ...baseLocationLabels, admin1: 'Province', county: 'County / region' },
    propertyTypeLabels: {
      detached: 'Detached',
      semi_detached: 'Semi-detached',
      townhouse: 'Townhouse',
      condo: 'Condo apartment',
      multi_family: 'Duplex / triplex',
    },
  },
  US: {
    code: 'US',
    name: 'United States',
    locale: 'en-US',
    currency: 'USD',
    postalCodeLabel: 'ZIP code',
    locationTypeLabels: { ...baseLocationLabels, admin1: 'State', neighborhood: 'Neighborhood', postal_code: 'ZIP code' },
    propertyTypeLabels: {
      detached: 'Single-family',
      semi_detached: 'Twin / half-duplex',
      townhouse: 'Townhouse',
      condo: 'Condo / co-op',
      multi_family: 'Multi-family (2–4)',
    },
  },
};


export function locationTypeLabel(type: LocationType, country: CountryCode): string {
  return COUNTRIES[country].locationTypeLabels[type];
}
