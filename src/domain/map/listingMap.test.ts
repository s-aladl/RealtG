import { describe, expect, it } from 'vitest';
import { haversineKm } from '../geo/geometry';
import type { Coordinates } from '../models/geo';
import { computeFeedStatistics, mergeSourceRecords } from '../sources/merge';
import type { AggregatedProperty, SourceListingRecord, SourcePropertyListing } from '../sources/models';
import { formatPriceShort } from '@/i18n/format';
import { boundsPolygon, differenceFromAveragePrice, listingFeatures, mapExtent, priceBand, searchAreaBounds } from './listingMap';

const detroit = { lat: 42.35914, lng: -83.06622 };
const toronto = { lat: 43.6532, lng: -79.3832 };

function record(sourceId: string, line1: string, askingPrice: number | null, coordinates: Coordinates | null, country: 'US' | 'CA' = 'US'): SourceListingRecord {
  const listing: SourcePropertyListing = {
    id: `${sourceId}-${line1}`, countryCode: country, currency: country === 'US' ? 'USD' : 'CAD',
    address: country === 'US'
      ? { line1, city: 'Detroit', admin1Code: 'MI', postalCode: '48202', countryCode: 'US' }
      : { line1, city: 'Toronto', admin1Code: 'ON', postalCode: 'M5V 2T6', countryCode: 'CA' },
    coordinates, askingPrice, propertyType: 'detached', bedrooms: 3, bathrooms: 2, interiorAreaSqft: 1500, yearBuilt: null,
    originalAskingPrice: null, listedDate: null, daysOnMarket: 10, status: 'active',
  };
  return { sourceId, sourceListingId: listing.id, listingUrl: `https://www.${sourceId}.com/homes/${encodeURIComponent(line1)}`, askingPrice, currency: listing.currency, lastCheckedAt: '2026-11-20T10:00:00.000Z', listing };
}

const merged = (records: SourceListingRecord[]): AggregatedProperty[] => mergeSourceRecords(records, ['zillow', 'redfin']);
const near = (point: Coordinates, eastM: number) => ({ lat: point.lat, lng: point.lng + eastM / 82_000 });

describe('price bands', () => {
  it('compare the asking price with the average asking price', () => {
    expect(differenceFromAveragePrice(450_000, { averagePrice: 500_000 })).toBeCloseTo(-10);
    expect(differenceFromAveragePrice(null, { averagePrice: 500_000 })).toBeNull();
    expect(differenceFromAveragePrice(450_000, { averagePrice: null })).toBeNull();
  });

  it('split into below, near and above the average', () => {
    expect([-35, -20, -12, -5, 0, 5, 12, 20, 60].map(priceBand)).toEqual(['far-below', 'far-below', 'below', 'near', 'near', 'near', 'above', 'far-above', 'far-above']);
    expect(priceBand(null)).toBe('unknown');
    expect(priceBand(Number.NaN)).toBe('unknown');
  });
});

describe('listing features', () => {
  it('map each unique property once, at its own coordinates, with its band and price rank', () => {
    const properties = merged([
      record('zillow', '1 Woodward Ave', 300_000, detroit),
      record('redfin', '1 Woodward Ave', 310_000, near(detroit, 2)), // same property on two sites
      record('zillow', '2 Woodward Ave', 500_000, near(detroit, 200)),
      record('zillow', '3 Woodward Ave', 700_000, near(detroit, 400)),
      record('redfin', '4 Woodward Ave', null, near(detroit, 600)),
    ]);
    const statistics = computeFeedStatistics(properties, 5);
    const { collection, unplaced } = listingFeatures(properties, { positionOf: (p) => p.listing.coordinates, statistics, formatPrice: (v) => formatPriceShort(v, 'US') });

    expect(unplaced).toEqual([]);
    expect(collection.features).toHaveLength(4);
    const byLine = Object.fromEntries(collection.features.map((f) => [properties.find((p) => p.key === f.properties.key)!.listing.address.line1, f.properties]));
    expect(byLine['1 Woodward Ave']).toMatchObject({ label: '$300K', band: 'far-below', weight: 0 });
    expect(byLine['2 Woodward Ave']).toMatchObject({ label: '$500K', band: 'near', weight: 0.5 });
    expect(byLine['3 Woodward Ave']).toMatchObject({ label: '$700K', band: 'far-above', weight: 1 });
    expect(byLine['4 Woodward Ave']).toMatchObject({ label: '', band: 'unknown', price: null, weight: 0 });
    // GeoJSON is longitude first.
    expect(collection.features[0].geometry.coordinates).toEqual([detroit.lng, detroit.lat]);
  });

  it('keep listings without a usable position off the map, and use a resolved position when given one', () => {
    const properties = merged([
      record('zillow', '10 King Street West', 900_000, toronto, 'CA'),
      record('redfin', '20 King Street West', 800_000, null, 'CA'),
      record('redfin', '30 King Street West', 800_000, { lat: 0, lng: 0 }, 'CA'),
    ]);
    const statistics = computeFeedStatistics(properties, 3);
    const located = near(toronto, 300);
    const { collection, unplaced } = listingFeatures(properties, {
      positionOf: (p) => p.listing.coordinates ?? (p.listing.address.line1 === '20 King Street West' ? located : null),
      statistics, formatPrice: (v) => formatPriceShort(v, 'CA'),
    });
    expect(collection.features.map((f) => f.geometry.coordinates)).toEqual([[toronto.lng, toronto.lat], [located.lng, located.lat]]);
    expect(unplaced.map((p) => p.listing.address.line1)).toEqual(['30 King Street West']);
    expect(collection.features[0].properties.label).toBe('$900K');
  });
});

describe('map extent', () => {
  it('frames the searched square and every listing', () => {
    const area = searchAreaBounds({ radius: { value: 2, unit: 'km' }, center: toronto })!;
    expect(haversineKm({ lat: area.south, lng: toronto.lng }, { lat: area.north, lng: toronto.lng })).toBeCloseTo(2, 1);
    const outside = { lat: area.north + 0.01, lng: toronto.lng };
    const extent = mapExtent(area, [toronto, outside])!;
    expect(extent.north).toBeCloseTo(outside.lat);
    expect(extent.south).toBeCloseTo(area.south);
    expect(boundsPolygon(area).geometry.coordinates[0]).toHaveLength(5);
  });

  it('uses the listings alone for a ZIP code, and never zooms to a single point', () => {
    expect(searchAreaBounds({ radius: null, center: detroit })).toBeNull();
    const single = mapExtent(null, [detroit])!;
    expect(haversineKm({ lat: single.south, lng: detroit.lng }, { lat: single.north, lng: detroit.lng })).toBeCloseTo(1, 1);
    expect(mapExtent(null, [])).toBeNull();
    expect(mapExtent(null, [{ lat: Number.NaN, lng: 1 }])).toBeNull();
  });
});
