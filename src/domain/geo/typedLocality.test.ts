import { describe, expect, it } from 'vitest';
import type { Geocoder } from '@/integrations/geocoding/nominatim';
import { createGeographyProvider } from '@/services/geography/geographyProvider';
import { redfinCollector } from '@/collectors/redfin';
import { collectionTarget } from '@/services/collection/coordinator';
import { preferTypedCity, typedLocality } from './typedLocality';

describe('typed city', () => {
  it('reads the city or town from common ways of typing a location', () => {
    expect(typedLocality('2156 Dorchester Road, Dorchester, ON')).toBe('Dorchester');
    expect(typedLocality('2156 Dorchester Road, Dorchester, ON N0L 1G0')).toBe('Dorchester');
    expect(typedLocality('Dorchester, Ontario, Canada')).toBe('Dorchester');
    expect(typedLocality('Dorchester ON')).toBe('Dorchester');
    expect(typedLocality('Dorchester on')).toBe('Dorchester');
    expect(typedLocality('Halifax Nova Scotia')).toBe('Halifax');
    expect(typedLocality('St. Thomas, ON')).toBe('St. Thomas');
    expect(typedLocality('5057 Woodward Ave, Detroit, MI 48202')).toBe('Detroit');
    for (const text of ['N0L 1G0', '48202', '2156 Dorchester Road', 'Dorchester St', '12 Main St, ON']) expect(typedLocality(text)).toBeNull();
  });

  it('prefers the typed city only when the match is really in it', () => {
    expect(preferTypedCity('Dorchester', 'Thames Centre', 'Dorchester, Thames Centre, Middlesex County, Ontario')).toBe('Dorchester');
    expect(preferTypedCity('Montreal', 'Montréal', 'Montréal, Québec, Canada')).toBe('Montreal');
    expect(preferTypedCity('London', 'Thames Centre', 'Dorchester, Thames Centre, Ontario')).toBe('Thames Centre');
    expect(preferTypedCity(null, 'London', 'x')).toBe('London');
  });

  it('opens Redfin Canada for the town as typed, not the municipality the geocoder returns', async () => {
    const geocoder: Geocoder = {
      searchAddress: async () => [{ kind: 'address', name: '2156 Dorchester Road', label: '2156, Dorchester Road, Dorchester, Thames Centre, Middlesex County, Ontario, N0L 1G2, Canada',
        center: { lat: 43.0, lng: -81.03 }, countryCode: 'CA', postalCode: 'N0L1G2', admin1Code: 'ON', admin1Name: 'Ontario', city: 'Thames Centre' }],
      postalCode: async () => null,
      locateAddress: async () => null,
    };
    const provider = createGeographyProvider({ geocoder });
    const [suggestion] = await provider.findAddresses('2156 Dorchester Road, Dorchester, ON');
    expect(suggestion.hierarchyLabel).toBe('Dorchester, ON, Canada');
    const location = (await provider.getLocation({ locationId: suggestion.locationId })).data;
    const city = location.hierarchy.find((ref) => ref.type === 'city')?.name ?? null;
    expect(city).toBe('Dorchester');
    const target = collectionTarget({ locationKey: 'k', locationId: location.id, radius: { value: 2, unit: 'km' }, countryCode: 'CA', admin1Code: 'ON', label: 'x', center: location.center, city }, 'Redfin');
    expect(redfinCollector.pageUrl(target, 1)).toMatch(/^https:\/\/www\.redfin\.ca\/on\/dorchester\/filter\/viewport=/);
  });
});
