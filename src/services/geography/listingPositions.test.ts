import { describe, expect, it, vi } from 'vitest';
import type { StoredPlace } from '@/domain/models/workspace';
import type { AggregatedProperty } from '@/domain/sources/models';
import { createNominatimGeocoder, type GeocodedPlace } from '@/integrations/geocoding/nominatim';
import { createListingPositions, listingPlaceId } from './listingPositions';

const json = (body: unknown, status = 200) => ({ ok: status < 300, status, json: async () => body }) as Response;
const woodward: GeocodedPlace = { kind: 'address', name: '5057 Woodward Ave', label: '5057 Woodward Ave, Detroit, Michigan 48202, United States', center: { lat: 42.35914, lng: -83.06622 },
  countryCode: 'US', postalCode: '48202', admin1Code: 'MI', admin1Name: 'Michigan', city: 'Detroit' };

describe('Nominatim address lookup for listings', () => {
  const detroitResult = { lat: '42.35914', lon: '-83.06622', display_name: '5057, Woodward Avenue, Detroit, Michigan, 48202, United States',
    address: { house_number: '5057', road: 'Woodward Avenue', city: 'Detroit', state: 'Michigan', 'ISO3166-2-lvl4': 'US-MI', postcode: '48202', country_code: 'us' } };
  const address = { street: '5057 Woodward Ave', city: 'Detroit', region: 'MI', postalCode: '48202', countryCode: 'US' as const };

  it('searches the structured address, then free text once, in the listing’s country', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(json([])).mockResolvedValueOnce(json([detroitResult]));
    const place = await createNominatimGeocoder({ fetch: fetcher, minIntervalMs: 0 }).locateAddress(address);
    expect(place).toMatchObject({ center: { lat: 42.35914, lng: -83.06622 }, countryCode: 'US' });
    const [structured, text] = fetcher.mock.calls.map(([url]) => new URL(String(url)).searchParams);
    expect(Object.fromEntries(structured)).toMatchObject({ street: '5057 Woodward Ave', city: 'Detroit', state: 'MI', postalcode: '48202', countrycodes: 'us', limit: '1' });
    expect(structured.has('q')).toBe(false);
    expect(text.get('q')).toBe('5057 Woodward Ave, Detroit, MI, 48202');
  });

  it('returns nothing for another country or an address without a street', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(json([detroitResult]));
    const geocoder = createNominatimGeocoder({ fetch: fetcher, minIntervalMs: 0 });
    expect(await geocoder.locateAddress({ ...address, countryCode: 'CA' })).toBeNull();
    expect(await geocoder.locateAddress({ ...address, street: ' ' })).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe('listing positions', () => {
  const property = (line1: string, coordinates: { lat: number; lng: number } | null): AggregatedProperty => ({
    key: `us|48202|${line1.toLowerCase()}|`, canonicalSourceId: 'zillow', hasPriceConflict: false, lastCheckedAt: '2026-11-20T10:00:00.000Z',
    sources: [{ sourceId: 'zillow', sourceListingId: line1, listingUrl: `https://www.zillow.com/homedetails/${encodeURIComponent(line1)}`, askingPrice: 300_000, currency: 'USD', lastCheckedAt: '2026-11-20T10:00:00.000Z', daysOnMarket: null }],
    listing: { id: line1, countryCode: 'US', currency: 'USD', address: { line1, city: 'Detroit', admin1Code: 'MI', postalCode: '48202', countryCode: 'US' }, coordinates, askingPrice: 300_000,
      propertyType: null, bedrooms: null, bathrooms: null, interiorAreaSqft: null, yearBuilt: null, originalAskingPrice: null, listedDate: null, daysOnMarket: null, status: null },
  });
  const directory = () => {
    const map = new Map<string, StoredPlace>();
    return { map, get: (id: string) => map.get(id), put: (place: StoredPlace) => void map.set(place.id, place) };
  };
  const at = (center: { lat: number; lng: number }): GeocodedPlace => ({ ...woodward, center });

  it('prefers the source’s coordinates, geocodes only listings without them, and remembers the result', async () => {
    const places = directory();
    const locateAddress = vi.fn(async () => at({ lat: 42.36, lng: -83.07 }));
    const positions = createListingPositions({ geocoder: { locateAddress }, places });
    const withCoordinates = property('1 Woodward Ave', { lat: 42.35, lng: -83.06 });
    const without = property('2 Woodward Ave', null);

    expect(positions.positionOf(withCoordinates)).toEqual({ lat: 42.35, lng: -83.06 });
    expect(positions.locatable([withCoordinates, without])).toEqual([without]);
    await positions.locate([withCoordinates, without], { near: woodward.center });

    expect(locateAddress).toHaveBeenCalledTimes(1);
    expect(locateAddress).toHaveBeenCalledWith(expect.objectContaining({ street: '2 Woodward Ave', city: 'Detroit', region: 'MI', postalCode: '48202', countryCode: 'US' }), expect.any(AbortSignal));
    expect(places.map.get(listingPlaceId(without.key))).toMatchObject({ center: { lat: 42.36, lng: -83.07 }, source: 'OpenStreetMap Nominatim' });
    expect(positions.positionOf(without)).toEqual({ lat: 42.36, lng: -83.07 });
    expect(positions.getSnapshot()).toMatchObject({ running: false, done: 1, total: 1, located: 1, notFound: 0, version: 1 });
    // Remembered now, so a second request asks for nothing.
    await positions.locate([without]);
    expect(locateAddress).toHaveBeenCalledTimes(1);
  });

  it('rejects positions far from the search and does not ask for them again', async () => {
    const places = directory();
    const locateAddress = vi.fn(async () => at({ lat: 40.71, lng: -74.0 })); // New York, not Detroit
    const positions = createListingPositions({ geocoder: { locateAddress }, places });
    const listing = property('3 Woodward Ave', null);
    await positions.locate([listing], { near: woodward.center });
    expect(positions.positionOf(listing)).toBeNull();
    expect(places.map.size).toBe(0);
    expect(positions.getSnapshot()).toMatchObject({ located: 0, notFound: 1 });
    await positions.locate([listing], { near: woodward.center });
    expect(locateAddress).toHaveBeenCalledTimes(1);
  });

  it('looks up at most the limit, and stops when the service fails', async () => {
    const locateAddress = vi.fn<(address: unknown) => Promise<GeocodedPlace | null>>()
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error('The address search service failed (HTTP 429).'));
    const positions = createListingPositions({ geocoder: { locateAddress }, places: directory() });
    const listings = ['4', '5', '6', '7'].map((n) => property(`${n} Woodward Ave`, null));
    await positions.locate(listings, { limit: 3 });
    expect(locateAddress).toHaveBeenCalledTimes(2);
    expect(positions.getSnapshot()).toMatchObject({ running: false, total: 3, done: 1, error: 'The address search service failed (HTTP 429).' });
  });

  it('stops after the current address when cancelled', async () => {
    let release!: () => void;
    const locateAddress = vi.fn(() => new Promise<GeocodedPlace | null>((resolve) => { release = () => resolve(at(woodward.center)); }));
    const places = directory();
    const positions = createListingPositions({ geocoder: { locateAddress }, places });
    const running = positions.locate([property('8 Woodward Ave', null), property('9 Woodward Ave', null)]);
    expect(positions.getSnapshot().running).toBe(true);
    positions.cancel();
    release();
    await running;
    expect(locateAddress).toHaveBeenCalledTimes(1);
    expect(places.map.size).toBe(0);
    expect(positions.getSnapshot().running).toBe(false);
  });
});
