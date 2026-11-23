import { describe, expect, it } from 'vitest';
import { haversineKm, squareAround, toKilometres } from './geo/geometry';
import { applyListingFilters, EMPTY_FILTERS, sortListings } from './listings/filters';
import { daysBetween, mean, median } from './stats';
import type { PropertyListing } from './models/property';
import { formatCurrency, formatPercent } from '@/i18n/format';
import { validateSavedSearches } from '@/domain/models/savedSearch';

const toronto = { lat: 43.6532, lng: -79.3832 };

function listing(overrides: Partial<PropertyListing> = {}): PropertyListing {
  return {
    id: 'l1',
    countryCode: 'CA',
    currency: 'CAD',
    address: { line1: '10 King Street West', city: 'Toronto', admin1Code: 'ON', postalCode: 'M5V 2T6', countryCode: 'CA' },
    coordinates: toronto,
    propertyType: 'detached',
    bedrooms: 3,
    bathrooms: 2,
    interiorAreaSqft: 2000,
    yearBuilt: 1990,
    askingPrice: 900_000,
    originalAskingPrice: 1_000_000,
    listedDate: '2026-10-01',
    daysOnMarket: 30,
    status: 'active',
    ...overrides,
  };
}

describe('geometry', () => {
  it('measures great-circle distance', () => {
    expect(haversineKm(toronto, { lat: 45.5019, lng: -73.5674 })).toBeGreaterThan(495);
    expect(haversineKm(toronto, { lat: 45.5019, lng: -73.5674 })).toBeLessThan(510);
  });

  it('converts miles to kilometres', () => {
    expect(toKilometres({ value: 5, unit: 'mi' })).toBeCloseTo(8.047, 2);
    expect(toKilometres({ value: 5, unit: 'km' })).toBe(5);
  });

  it('builds squares of the chosen size around a point', () => {
    const box = squareAround(toronto, 2);
    expect(haversineKm({ lat: box.south, lng: toronto.lng }, { lat: box.north, lng: toronto.lng })).toBeCloseTo(2, 1);
    expect(haversineKm({ lat: toronto.lat, lng: box.west }, { lat: toronto.lat, lng: box.east })).toBeCloseTo(2, 1);
  });
});

describe('listing filters and sorting', () => {
  const a = listing({ id: 'a', askingPrice: 500_000, bedrooms: 2 });
  const b = listing({ id: 'b', askingPrice: 900_000, originalAskingPrice: 900_000, propertyType: 'condo' });
  const c = listing({ id: 'c', askingPrice: 700_000, originalAskingPrice: null, address: { ...listing().address, line1: '22 Queen Street' } });
  const all = [a, b, c];

  it('combines criteria', () => {
    expect(applyListingFilters(all, { ...EMPTY_FILTERS, minPrice: 600_000 }).map((l) => l.id)).toEqual(['b', 'c']);
    expect(applyListingFilters(all, { ...EMPTY_FILTERS, propertyTypes: ['condo'] }).map((l) => l.id)).toEqual(['b']);
    expect(applyListingFilters(all, { ...EMPTY_FILTERS, addressQuery: 'queen' }).map((l) => l.id)).toEqual(['c']);
    expect(applyListingFilters(all, { ...EMPTY_FILTERS, addressQuery: 'm5v2t6' })).toHaveLength(3);
  });

  it('sorts with unknown values last in either direction', () => {
    const d = listing({ id: 'd', askingPrice: 600_000, interiorAreaSqft: null as unknown as number });
    expect(sortListings([d, b, a], { key: 'pricePerSqft', direction: 'asc' }).map((l) => l.id)).toEqual(['a', 'b', 'd']);
    expect(sortListings([d, b, a], { key: 'pricePerSqft', direction: 'desc' }).map((l) => l.id)).toEqual(['b', 'a', 'd']);
  });
});

describe('statistics', () => {
  it('computes medians and means without inventing values', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBeNull();
    expect(mean([1, 2, 6])).toBe(3);
    expect(mean([])).toBeNull();
    expect(daysBetween('2026-10-01', '2026-11-01')).toBe(31);
  });
});

describe('formatting', () => {
  it('formats each country in its own currency without conversion', () => {
    expect(formatCurrency(1_250_000, 'CA')).toBe('$1,250,000');
    expect(formatCurrency(1_250_000, 'US')).toBe('$1,250,000');
    expect(formatCurrency(1_250_000, 'US', { compact: true })).toBe('$1.25M');
    expect(formatPercent(-12.34, 'CA', { signed: true })).toMatch(/^[-−]12\.3%$/);
  });
});

describe('saved search storage', () => {
  it('drops malformed entries instead of failing', () => {
    const valid = { id: '1', schemaVersion: 1, locationId: 'ca-on-toronto', countryCode: 'CA', locationType: 'city', locationName: 'Toronto' };
    const stored = [valid, { id: '2', locationName: 'Only a name' }, 'junk', { ...valid, id: '3', countryCode: 'FR' }];
    expect(validateSavedSearches(stored).map((s) => s.id)).toEqual(['1']);
    expect(validateSavedSearches('not an array')).toEqual([]);
    expect(validateSavedSearches(null)).toEqual([]);
  });
});
