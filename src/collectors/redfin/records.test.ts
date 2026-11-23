import { describe, expect, it } from 'vitest';
import { applyListingFilters, EMPTY_FILTERS, pricePerSqft, sortListings } from '@/domain/listings/filters';
import { connectedFeeds } from '@/domain/sources/connectedFeeds';
import { computeFeedStatistics, mergeSourceRecords } from '@/domain/sources/merge';
import type { LocationFeedState } from '@/domain/sources/models';
import { createGeographyProvider } from '@/services/geography/geographyProvider';
import { redfinRecords } from './records';
import type { RedfinHome } from './types';

const at = '2026-11-14T12:00:00Z';
const home = (id: string, overrides: Partial<RedfinHome> = {}): RedfinHome => ({ home_id: id, listing_url: `https://www.redfin.com/IL/Chicago/home/${id}`, street_address: `${id} Example St`, city: 'Chicago', state: 'IL', postal_code: '60657', price: 600000, currency: 'USD', beds: 2, baths: 2, square_feet: 1200, ...overrides });

describe('Redfin source mapping', () => {
  it('keeps missing metrics null and never invents comparables, status, coordinates, or dates', () => {
    const [record] = redfinRecords([home('1', { price: null, beds: null, baths: null, square_feet: null })], at);
    expect(record.listing).toMatchObject({ askingPrice: null, bedrooms: null, bathrooms: null, interiorAreaSqft: null, coordinates: null, propertyType: null, status: null, listedDate: null, daysOnMarket: null });
    expect(record.listing.unavailableReasons?.interiorAreaSqft).toBeTruthy();
    expect(pricePerSqft(record.listing)).toBeNull();
  });

  it('uses actual source metrics, timestamps, images, and listing links', () => {
    const [record] = redfinRecords([home('2', { beds: 0, property_type: 'condo', last_checked_at: '2026-11-14T12:10:00Z', latitude: 41.9, longitude: -87.6, images: [{ attribute: 'src', value: 'https://ssl.cdn-redfin.com/photo/1.jpg' }, { attribute: 'src', value: 'https://evil.example/tracker.jpg' }] })], at);
    expect(record.listing.bedrooms).toBe(0);
    expect(record.listing.propertyType).toBe('condo');
    expect(record.lastCheckedAt).toBe('2026-11-14T12:10:00Z');
    expect(record.listing.photos).toEqual(['https://ssl.cdn-redfin.com/photo/1.jpg']);
    expect(record.listing.coordinates).toEqual({ lat: 41.9, lng: -87.6 });
    expect(pricePerSqft(record.listing)).toBe(500);
  });

  it('excludes missing prices from averages, keeps the homes, and sorts missing values last', () => {
    const records = redfinRecords([home('1'), home('2', { price: null }), home('3', { price: 300000, square_feet: null })], at);
    const merged = mergeSourceRecords(records);
    expect(computeFeedStatistics(merged, records.length)).toMatchObject({ uniqueProperties: 3, averagePrice: 450000, medianPrice: 450000, averagePricePerSqft: 500 });
    expect(sortListings(records.map((r) => r.listing), { key: 'askingPrice', direction: 'desc' }).at(-1)?.id).toBe('redfin-2');
    expect(applyListingFilters(records.map((r) => r.listing), { ...EMPTY_FILTERS, minPrice: 1 })).toHaveLength(2);
  });

  it('maps redfin.ca homes as Canadian listings in CAD and never mixes currencies', () => {
    const canadian = { home_id: '9', listing_url: 'https://www.redfin.ca/on/london/200-Queens-Ave-N6A-1J3/home/9', street_address: '200 Queens Ave', city: 'London', state: 'ON', postal_code: 'N6A 1J3', price: 649000, currency: 'CAD' };
    const [record] = redfinRecords([canadian], at);
    expect(record).toMatchObject({ currency: 'CAD', askingPrice: 649000, listing: { countryCode: 'CA', currency: 'CAD', address: { countryCode: 'CA', postalCode: 'N6A 1J3', admin1Code: 'ON' } } });
    expect(redfinRecords([{ ...canadian, currency: 'USD' }], at)).toEqual([]);
    expect(redfinRecords([home('5', { currency: 'CAD' })], at)).toEqual([]);
  });

  it('does not combine unknown addresses or accept foreign URLs/currencies', () => {
    expect(mergeSourceRecords(redfinRecords([home('1', { street_address: null }), home('2', { street_address: null })], at))).toHaveLength(2);
    expect(redfinRecords([home('1', { currency: 'CAD' }), home('2', { listing_url: 'https://evil.example/home/2' })], at)).toEqual([]);
  });

  it('shows only the stored results of connected sources, without changing what is stored', () => {
    const [record] = redfinRecords([home('1')], at);
    const feed: LocationFeedState = { locationKey: 'us-zip-60657', locationId: 'us-zip-60657', countryCode: 'US', radius: null, label: '60657', lastSearchedAt: at, activity: [],
      sources: { redfin: { status: 'success', lastAttemptAt: at, lastSuccessAt: at, error: null, records: [record] }, retired: { status: 'success', lastAttemptAt: at, lastSuccessAt: at, error: null, records: [record] } } };
    const shown = connectedFeeds({ [feed.locationKey]: feed }, ['redfin', 'zillow'])[feed.locationKey];
    expect(Object.keys(shown.sources)).toEqual(['redfin']);
    expect(shown.sources.redfin.records).toEqual([record]);
    expect(Object.keys(feed.sources)).toEqual(['redfin', 'retired']);
    expect(connectedFeeds({ [feed.locationKey]: feed }, ['zillow'])).toEqual({});
  });
});

describe('real location provider', () => {
  const provider = createGeographyProvider();
  it('resolves any US ZIP without inventing a geographic boundary', async () => {
    const found = await provider.searchLocations({ query: '02108' });
    expect(found.data[0].locationId).toBe('us-zip-02108');
    expect((await provider.getLocation({ locationId: found.data[0].locationId })).data).toMatchObject({ center: null, bbox: null, postalCode: '02108' });
    expect((await provider.searchLocations({ query: 'a fictional city' })).data).toEqual([]);
  });
  it('offers Canadian codes with Redfin Canada coverage', async () => {
    expect((await provider.searchLocations({ query: 'M5V 3A8' })).data[0]).toMatchObject({ coverage: 'available', hierarchyLabel: 'Canada · Zillow, Redfin Canada' });
  });
});
