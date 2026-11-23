import { describe, expect, it } from 'vitest';
import { COLLECTORS } from '@/collectors';
import { HOUSING_SOURCES, sourcesFor } from '@/config/sources';
import { createGeographyProvider } from '@/services/geography/geographyProvider';
import { detectPostalCode, postalCodeFromLocationId, postalLocationId } from './postal';

describe('postal code detection', () => {
  it('recognises Canadian postal codes and forward sortation areas', () => {
    expect(detectPostalCode('N6A 3K7')).toEqual({ countryCode: 'CA', normalized: 'N6A3K7', formatted: 'N6A 3K7', precision: 'full' });
    expect(detectPostalCode('m5v')).toEqual({ countryCode: 'CA', normalized: 'M5V', formatted: 'M5V', precision: 'partial' });
  });

  it('recognises U.S. ZIP and ZIP+4 codes', () => {
    expect(detectPostalCode('10001')).toEqual({ countryCode: 'US', normalized: '10001', formatted: '10001', precision: 'full' });
    expect(detectPostalCode('90210-1234')?.normalized).toBe('90210');
    expect(detectPostalCode(' 02134 ')?.normalized).toBe('02134');
  });

  it('normalises every spelling of a code to one location id', () => {
    const ids = ['N6A 3K7', 'n6a3k7', ' N6a-3K7 ', 'N6A  3K7'].map((text) => postalLocationId(detectPostalCode(text)!));
    expect(new Set(ids)).toEqual(new Set(['ca-postal-n6a3k7']));
    expect(postalLocationId(detectPostalCode('10001-0001')!)).toBe('us-zip-10001');
  });

  it('rejects invalid codes', () => {
    // D, F, I, O, Q, U are never used; W and Z cannot start a code.
    for (const text of ['D6A 3K7', 'N6O 3K7', 'W1A 1A1', 'Z9Z 9Z9', 'N6A 3K', 'N6A 3K77', '1234', '123456', '00000', 'ABCDE', '', 'London']) {
      expect(detectPostalCode(text), text).toBeNull();
    }
  });

  it('round-trips location ids and rejects mismatched prefixes', () => {
    expect(postalCodeFromLocationId('ca-postal-n6a3k7')?.formatted).toBe('N6A 3K7');
    expect(postalCodeFromLocationId('us-zip-10001')?.countryCode).toBe('US');
    expect(postalCodeFromLocationId('us-zip-n6a3k7')).toBeNull();
    expect(postalCodeFromLocationId('ca-postal-10001')).toBeNull();
    expect(postalCodeFromLocationId('ca-on-toronto')).toBeNull();
  });
});

describe('postal search in one field', () => {
  const provider = createGeographyProvider();
  const first = async (query: string) => (await provider.searchLocations({ query })).data[0];

  it('detects the country from the code, for any valid code', async () => {
    expect(await first('n6a3k7')).toMatchObject({ locationId: 'ca-postal-n6a3k7', countryCode: 'CA', type: 'postal_code' });
    expect(await first('10001')).toMatchObject({ locationId: 'us-zip-10001', countryCode: 'US', type: 'postal_code' });
    expect(await first('K1A 0B1')).toMatchObject({ locationId: 'ca-postal-k1a0b1', name: 'K1A 0B1', countryCode: 'CA' });
    expect((await provider.getLocation({ locationId: 'ca-postal-k1a0b1' })).data.countryCode).toBe('CA');
    expect(await first('not a code')).toBeUndefined();
  });
});

describe('country-specific sources', () => {
  const names = (target: Parameters<typeof sourcesFor>[0]) => sourcesFor(target).map((s) => s.name);

  it('offers Zillow and Redfin for U.S. locations', () => {
    expect(names({ countryCode: 'US', admin1Code: 'TX' })).toEqual(['Zillow', 'Redfin']);
  });

  it('offers Zillow and Redfin Canada for Canadian locations, in every province', () => {
    expect(names({ countryCode: 'CA', admin1Code: 'ON' })).toEqual(['Zillow', 'Redfin']);
    expect(names({ countryCode: 'CA', admin1Code: 'QC' })).toEqual(['Zillow', 'Redfin']);
    expect(names({ countryCode: 'CA', admin1Code: null })).toEqual(['Zillow', 'Redfin']);
  });

  it('lists only sources with a collector, each once', () => {
    expect(HOUSING_SOURCES.map((s) => s.id).sort()).toEqual(Object.keys(COLLECTORS).sort());
    expect(new Set(HOUSING_SOURCES.map((s) => s.id)).size).toBe(HOUSING_SOURCES.length);
  });
});
