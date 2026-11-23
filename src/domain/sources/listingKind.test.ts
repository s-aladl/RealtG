import { describe, expect, it } from 'vitest';
import { classifyListingKind, lotSizeFromText, lotSizeToSqft } from './listingKind';
import { computeFeedStatistics, mergeSourceRecords } from './merge';
import { redfinRecords } from '@/collectors/redfin/records';
import { zillowRecords } from '@/collectors/zillow/records';
import type { ZillowHome } from '@/collectors/zillow/types';
import type { RedfinHome } from '@/collectors/redfin/types';

const none = { bedrooms: null, bathrooms: null, interiorAreaSqft: null, lotSizeSqft: null };
const at = '2026-11-15T12:00:00Z';

const zillow = (homes: ZillowHome[]) => zillowRecords(homes, at);
const redfin = (homes: RedfinHome[]) => redfinRecords(homes, at);
const zHome = (zpid: string, overrides: Partial<ZillowHome> = {}): ZillowHome => ({
  zpid, listing_url: `https://www.zillow.com/homedetails/${zpid}-Example-St-Detroit-MI-48202/${zpid}_zpid/`,
  street_address: `${zpid} Example St`, city: 'Detroit', state: 'MI', postal_code: '48202', currency: 'USD', ...overrides,
});

describe('home vs lot classification', () => {
  it('uses explicit land types from either source', () => {
    expect(classifyListingKind({ ...none, propertyType: 'LOT' })).toBe('land');
    expect(classifyListingKind({ ...none, propertyType: 'Lot / Land' })).toBe('land');
    expect(classifyListingKind({ ...none, propertyType: 'VACANT_LAND' })).toBe('land');
    expect(classifyListingKind({ ...none, propertyType: 'SINGLE_FAMILY' })).toBe('home');
    // "Lofts" or "Highland" must not count as land.
    expect(classifyListingKind({ ...none, bedrooms: 2, propertyType: 'Highland Lofts' })).toBe('home');
  });

  it('reads card text only for listings without rooms, so descriptions cannot misclassify a house', () => {
    expect(classifyListingKind({ ...none, cardText: '$15,000 -- bds -- ba Lot / Land for sale 1 Example St' })).toBe('land');
    expect(classifyListingKind({ ...none, bedrooms: 3, bathrooms: 1, cardText: 'Charming house next to vacant land' })).toBe('home');
  });

  it('treats a listing with only a lot size as land, and an unknown listing as a home', () => {
    expect(classifyListingKind({ ...none, lotSizeSqft: 4356 })).toBe('land');
    expect(classifyListingKind({ ...none, interiorAreaSqft: 900, lotSizeSqft: 4356 })).toBe('home');
    expect(classifyListingKind(none)).toBe('home');
  });

  it('converts lot sizes from square feet and acres', () => {
    expect(lotSizeToSqft(0.1, 'acres')).toBe(4356);
    expect(lotSizeToSqft(3049, 'sqft')).toBe(3049);
    expect(lotSizeToSqft(0, 'sqft')).toBeNull();
    expect(lotSizeFromText('$929,000 4 beds 3 baths 2,474 sq ft lot • Garage')).toBe(2474);
    expect(lotSizeFromText('— beds — baths 0.12 acres (lot)')).toBe(5227);
    expect(lotSizeFromText('2,474 sq ft')).toBeNull();
  });
});

describe('lots from the sources', () => {
  it('reads Zillow lots from homeType or, when absent, the card label', () => {
    const [byType, byCard, house] = zillow([
      zHome('1', { property_type: 'LOT', price: 9000, lot_size: 0.1, lot_size_unit: 'acres' }),
      zHome('2', { price: 12000, raw_fields: { card_text: '$12,000 -- bds -- ba -- sqft Lot / Land for sale 2 Example St, Detroit, MI 48202' } }),
      zHome('3', { price: 150000, beds: 3, baths: 1, square_feet: 1100, raw_fields: { card_text: '$150,000 3 bds 1 ba 1,100 sqft House for sale' } }),
    ]);
    expect(byType.listing).toMatchObject({ kind: 'land', lotSizeSqft: 4356, propertyType: null });
    expect(byCard.listing).toMatchObject({ kind: 'land', propertyType: null });
    expect(house.listing).toMatchObject({ kind: 'home', propertyType: 'detached' });
  });

  it('reads Redfin lots from a card that shows only a lot size', () => {
    const [lot] = redfin([{ home_id: '9', listing_url: 'https://www.redfin.com/MI/Detroit/9-Example-St-48202/home/9', street_address: '9 Example St', postal_code: '48202',
      price: 8000, currency: 'USD', property_type: 'SingleFamilyResidence', raw_fields: { card_text: '$8,000 — beds — baths 3,485 sq ft lot' } }]);
    expect(lot.listing).toMatchObject({ kind: 'land', lotSizeSqft: 3485, propertyType: null });
  });

  it('marks a merged property as land when any source does, and keeps lot prices out of home statistics', () => {
    const records = [
      ...zillow([zHome('1', { street_address: '1 Example Street', property_type: 'LOT', price: 10000 }), zHome('5', { price: 200000, beds: 3, baths: 2, square_feet: 1000 })]),
      ...redfin([{ home_id: '11', listing_url: 'https://www.redfin.com/MI/Detroit/1-Example-St-48202/home/11', street_address: '1 Example St', postal_code: '48202', price: 10000, currency: 'USD' }]),
    ];
    const properties = mergeSourceRecords(records);
    expect(properties).toHaveLength(2);
    const lot = properties.find((p) => p.listing.kind === 'land')!;
    expect(lot.sources.map((s) => s.sourceId).sort()).toEqual(['redfin', 'zillow']);
    const homes = properties.filter((p) => p.listing.kind !== 'land');
    expect(computeFeedStatistics(homes, 1)).toMatchObject({ uniqueProperties: 1, averagePrice: 200000 });
    expect(computeFeedStatistics(properties, 3).averagePrice).toBe(105000);
  });
});
