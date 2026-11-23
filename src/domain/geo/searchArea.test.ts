import { describe, expect, it } from 'vitest';
import { createGeographyProvider } from '@/services/geography/geographyProvider';
import { effectiveSearchSize } from './geometry';
import { searchAreaKindOf, searchAreaKindOfText } from './searchArea';

describe('search area kinds', () => {
  it('uses the ZIP area only for a US ZIP code on its own', () => {
    expect(searchAreaKindOfText('48202')).toBe('zip');
    expect(searchAreaKindOfText(' 48202-1234 ')).toBe('zip');
    expect(searchAreaKindOfText('M5V 3A8')).toBe('square');
    expect(searchAreaKindOfText('5057 Woodward Ave, Detroit, MI 48202')).toBe('square');
    expect(searchAreaKindOf('us-zip-48202')).toBe('zip');
    expect(searchAreaKindOf('ca-postal-m5v3a8')).toBe('square');
    expect(searchAreaKindOf('us-pt-42.35914_-83.06622-48202')).toBe('square');
  });

  it('never searches a square for a US ZIP; Canadian postal codes and addresses default to 2 km', async () => {
    const provider = createGeographyProvider();
    const zip = (await provider.getLocation({ locationId: 'us-zip-48202' })).data;
    const canada = (await provider.getLocation({ locationId: 'ca-postal-m5v3a8' })).data;
    const address = (await provider.getLocation({ locationId: 'us-pt-42.35914_-83.06622-48202' })).data;
    expect(effectiveSearchSize(zip, { value: 3, unit: 'km' })).toBeNull();
    expect(effectiveSearchSize(canada, null)).toEqual({ value: 2, unit: 'km' });
    expect(effectiveSearchSize(canada, { value: 5, unit: 'km' })).toEqual({ value: 5, unit: 'km' });
    expect(effectiveSearchSize(address, { value: 1, unit: 'km' })).toEqual({ value: 1, unit: 'km' });
  });
});
