import { describe, expect, it, vi } from 'vitest';
import { parsePointLocationId, pointLocationId } from '@/domain/geo/point';
import { createNominatimGeocoder, type GeocodedPlace, type Geocoder } from '@/integrations/geocoding/nominatim';
import { createGeographyProvider } from './geographyProvider';

const json = (body: unknown, status = 200) => ({ ok: status < 300, status, json: async () => body }) as Response;
const woodward: GeocodedPlace = { kind: 'address', name: '5057 Woodward Ave', label: '5057 Woodward Ave, Detroit, Michigan 48202, United States', center: { lat: 42.35914, lng: -83.06622 },
  countryCode: 'US', postalCode: '48202', admin1Code: 'MI', admin1Name: 'Michigan', city: 'Detroit' };

describe('point location ids', () => {
  it('encode coordinates and the ZIP, and reject anything else', () => {
    const id = pointLocationId('US', { lat: 42.359141, lng: -83.066219 }, '48202-1234');
    expect(id).toBe('us-pt-42.35914_-83.06622-48202');
    expect(parsePointLocationId(id)).toEqual({ countryCode: 'US', center: { lat: 42.35914, lng: -83.06622 }, postalCode: '48202' });
    expect(parsePointLocationId(pointLocationId('CA', { lat: 43.6, lng: -79.4 }, 'M5V 3A8'))).toMatchObject({ countryCode: 'CA', postalCode: 'M5V3A8' });
    expect(parsePointLocationId(pointLocationId('US', { lat: 1, lng: 2 }))).toMatchObject({ postalCode: null });
    for (const bad of ['us-zip-48202', 'us-pt-95.00000_1.00000', 'us-pt-1.0_2.0', 'us-pt-1.00000_2.00000-m5v3a8']) expect(parsePointLocationId(bad)).toBeNull();
  });
});

describe('Nominatim geocoder', () => {
  it('maps US and Canadian results, drops others, and spaces requests out', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(json([
      { lat: '42.35914', lon: '-83.06622', display_name: '5057, Woodward Avenue, Detroit, Michigan, 48202, United States',
        address: { house_number: '5057', road: 'Woodward Avenue', city: 'Detroit', state: 'Michigan', 'ISO3166-2-lvl4': 'US-MI', postcode: '48202', country_code: 'us' } },
      { lat: '48.85', lon: '2.35', display_name: 'Paris', address: { country_code: 'fr' } },
    ]));
    const geocoder = createNominatimGeocoder({ fetch: fetcher, minIntervalMs: 30 });
    const started = Date.now();
    const [first] = await geocoder.searchAddress('5057 Woodward Ave Detroit');
    await geocoder.searchAddress('again');
    expect(Date.now() - started).toBeGreaterThanOrEqual(25);
    expect(first).toEqual({ kind: 'address', name: '5057 Woodward Avenue', label: expect.stringContaining('Detroit'), center: { lat: 42.35914, lng: -83.06622 },
      countryCode: 'US', postalCode: '48202', admin1Code: 'MI', admin1Name: 'Michigan', city: 'Detroit' });
    const url = new URL(String(fetcher.mock.calls[0][0]));
    expect(url.searchParams.get('countrycodes')).toBe('us,ca');
    expect(url.searchParams.get('q')).toBe('5057 Woodward Ave Detroit');
  });

  it('reports a failing service clearly', async () => {
    const geocoder = createNominatimGeocoder({ fetch: vi.fn<typeof fetch>().mockResolvedValue(json({}, 503)), minIntervalMs: 0 });
    await expect(geocoder.searchAddress('x')).rejects.toThrow('HTTP 503');
  });
});

describe('location provider', () => {
  const geocoder: Geocoder = {
    searchAddress: vi.fn(async () => [woodward]),
    postalCode: vi.fn(async (code) => ({ ...woodward, kind: 'postal_code' as const, name: code.formatted, center: { lat: 42.3753, lng: -83.08018 } })),
    locateAddress: vi.fn(async () => null),
  };

  it('finds addresses on request and resolves them as point locations that default to a 2 km square', async () => {
    const provider = createGeographyProvider({ geocoder });
    const [suggestion] = await provider.findAddresses('5057 Woodward');
    expect(suggestion).toMatchObject({ locationId: 'us-pt-42.35914_-83.06622-48202', name: '5057 Woodward Ave', type: 'address',
      hierarchyLabel: 'Detroit, MI, United States', coverage: 'available' });
    const { data } = await provider.getLocation({ locationId: suggestion.locationId });
    expect(data).toMatchObject({ type: 'address', name: '5057 Woodward Ave', center: { lat: 42.35914, lng: -83.06622 }, postalCode: '48202',
      geometry: { kind: 'point', defaultRadius: { value: 2, unit: 'km' } }, admin1: { code: 'MI' } });
    // Without a remembered name (e.g. a shared link), the coordinates are the name.
    expect((await createGeographyProvider().getLocation({ locationId: suggestion.locationId })).data.name).toBe('42.35914, -83.06622');
  });

  it('keeps the full geocoder description when the city is unavailable', async () => {
    const provider = createGeographyProvider({ geocoder: { ...geocoder, searchAddress: async () => [{ ...woodward, city: null }] } });
    const [suggestion] = await provider.findAddresses('5057 Woodward');
    expect(suggestion.hierarchyLabel).toBe(woodward.label);
  });

  it('uses the published region name when its code is unavailable', async () => {
    const provider = createGeographyProvider({ geocoder: { ...geocoder, searchAddress: async () => [{ ...woodward, admin1Code: null }] } });
    const [suggestion] = await provider.findAddresses('5057 Woodward');
    expect(suggestion.hierarchyLabel).toBe('Detroit, Michigan, United States');
  });

  it.each([
    ['48202', 'United States'],
    ['N0L 1G2', 'Canada'],
  ])('shows only the country beneath postal suggestion %s', async (query, country) => {
    const provider = createGeographyProvider();
    const { data } = await provider.searchLocations({ query });
    expect(data).toHaveLength(1);
    expect(data[0].hierarchyLabel).toBe(country);
  });

  it('adds the geocoded centre to a ZIP code once, and still works without it', async () => {
    const provider = createGeographyProvider({ geocoder });
    expect((await provider.getLocation({ locationId: 'us-zip-48202' })).data).toMatchObject({ center: { lat: 42.3753, lng: -83.08018 }, postalCode: '48202', geometry: { kind: 'area' } });
    await provider.getLocation({ locationId: 'us-zip-48202' });
    expect(geocoder.postalCode).toHaveBeenCalledTimes(1);
    const offline = createGeographyProvider({ geocoder: { ...geocoder, postalCode: async () => { throw new Error('offline'); } } });
    expect((await offline.getLocation({ locationId: 'us-zip-02108' })).data.center).toBeNull();
    await expect(offline.getLocation({ locationId: 'not-a-location' })).rejects.toThrow('ZIP code, postal code or address');
  });
});
