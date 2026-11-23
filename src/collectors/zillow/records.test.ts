import { describe, expect, it } from 'vitest';
import { computeFeedStatistics, mergeSourceRecords } from '@/domain/sources/merge';
import { redfinRecords } from '../redfin/records';
import { zillowRecords } from './records';
import type { ZillowHome } from './types';

const at = '2026-11-15T12:00:00Z';
const home = (zpid: string, overrides: Partial<ZillowHome> = {}): ZillowHome => ({
  zpid, listing_url: `https://www.zillow.com/homedetails/${zpid}-Example-St-Chicago-IL-60657/${zpid}_zpid/`,
  street_address: `${zpid} Example St`, city: 'Chicago', state: 'IL', postal_code: '60657', price: 600000, currency: 'USD', beds: 2, baths: 2, square_feet: 1200, ...overrides,
});

describe('Zillow source mapping', () => {
  it('maps collected homes into live source records without inventing missing values', () => {
    const [record] = zillowRecords([home('1', { price: null, beds: 0, square_feet: null, property_type: 'SINGLE_FAMILY', year_built: 1925, days_on_zillow: 4,
      images: ['https://photos.zillowstatic.com/fp/1.jpg', 'https://evil.example/tracker.jpg'], last_checked_at: '2026-11-15T12:05:00Z' })], at);
    expect(record).toMatchObject({ sourceId: 'zillow', sourceListingId: '1', askingPrice: null, currency: 'USD', lastCheckedAt: '2026-11-15T12:05:00Z' });
    expect(record.listing).toMatchObject({ bedrooms: 0, interiorAreaSqft: null, propertyType: 'detached', yearBuilt: 1925, daysOnMarket: 4, coordinates: null });
    expect(record.listing.photos).toEqual(['https://photos.zillowstatic.com/fp/1.jpg']);
  });

  it('rejects foreign links, other currencies, and invalid observation times', () => {
    expect(zillowRecords([home('1', { listing_url: 'https://evil.example/homedetails/1_zpid/' }), home('2', { currency: 'CAD' }), home('3', { listing_url: null })], at)).toEqual([]);
    expect(() => zillowRecords([], 'not a date')).toThrow('observation time');
  });

  it('uses the collection time when a home has no observation time of its own', () => {
    expect(zillowRecords([home('4')], at)[0].lastCheckedAt).toBe(at);
  });

  it('maps Canadian homes as CA listings in CAD and never mixes currencies', () => {
    const toronto = home('9', { street_address: '301 Front St W', city: 'Toronto', state: 'ON', postal_code: 'M5V 2X3', price: 899000, currency: 'CAD' });
    const [record] = zillowRecords([toronto], at);
    expect(record).toMatchObject({ currency: 'CAD', listing: { countryCode: 'CA', currency: 'CAD', address: { countryCode: 'CA', postalCode: 'M5V 2X3' } } });
    expect(zillowRecords([{ ...toronto, currency: 'USD' }], at)).toEqual([]);
    expect(zillowRecords([home('10', { currency: 'USD' })], at)[0]).toMatchObject({ currency: 'USD', listing: { countryCode: 'US' } });
  });

  it('keeps building pages without a zpid, identified by their path', () => {
    const [record] = zillowRecords([home('x', { zpid: null, listing_url: 'https://www.zillow.com/b/the-example-chicago-il-5XjKHx/' })], at);
    expect(record.sourceListingId).toBe('/b/the-example-chicago-il-5XjKHx/');
  });

  it('merges with Redfin into one property per address, keeping both sources and prices', () => {
    const zillow = zillowRecords([home('7', { street_address: '7 Example Street', price: 599000 })], at);
    const redfin = redfinRecords([{ home_id: '99', listing_url: 'https://www.redfin.com/IL/Chicago/home/99', street_address: '7 Example St', city: 'Chicago', state: 'IL', postal_code: '60657', price: 600000, currency: 'USD', beds: 2, baths: 2, square_feet: 1200 }], at);
    const properties = mergeSourceRecords([...redfin, ...zillow], ['zillow', 'redfin']);
    expect(properties).toHaveLength(1);
    expect(properties[0].sources.map((s) => [s.sourceId, s.askingPrice]).sort()).toEqual([['redfin', 600000], ['zillow', 599000]]);
    expect(computeFeedStatistics(properties, 2)).toMatchObject({ uniqueProperties: 1, totalRecords: 2 });
  });
});
