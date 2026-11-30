/**
 * What the listings map draws, as plain GeoJSON: one point per unique property of the unified feed
 * (the same list the cards show), its price band against the area's average asking price, and the
 * extent that frames the search area and its listings. No map library here.
 */
import type { Feature, FeatureCollection, Point, Polygon } from 'geojson';
import { squareAround, toKilometres } from '../geo/geometry';
import type { BoundingBox, Coordinates } from '../models/geo';
import type { AggregatedProperty, FeedStatistics, SourceQuery } from '../sources/models';

/** How a listing's asking price compares with the area's average asking price. */
export type PriceBand = 'far-below' | 'below' | 'near' | 'above' | 'far-above' | 'unknown';

/** Low to high, then listings without a price or without an average to compare with. */
export const PRICE_BANDS: readonly PriceBand[] = ['far-below', 'below', 'near', 'above', 'far-above', 'unknown'];

/** Within this many percent of the average counts as "near the average". */
export const NEAR_AVERAGE_PCT = 5;
/** At least this many percent away from the average counts as "far" from it. */
export const FAR_FROM_AVERAGE_PCT = 20;

export function priceBand(differencePct: number | null): PriceBand {
  if (differencePct == null || !Number.isFinite(differencePct)) return 'unknown';
  if (differencePct <= -FAR_FROM_AVERAGE_PCT) return 'far-below';
  if (differencePct < -NEAR_AVERAGE_PCT) return 'below';
  if (differencePct <= NEAR_AVERAGE_PCT) return 'near';
  if (differencePct < FAR_FROM_AVERAGE_PCT) return 'above';
  return 'far-above';
}

/**
 * How far an asking price sits from the average asking price, in percent (negative = below).
 * Context only, not a valuation.
 */
export function differenceFromAveragePrice(price: number | null, statistics: Pick<FeedStatistics, 'averagePrice'>): number | null {
  const average = statistics.averagePrice;
  if (price == null || !average) return null;
  return ((price - average) / average) * 100;
}

export interface ListingFeatureProperties {
  /** The property's deduplication key (`AggregatedProperty.key`). */
  key: string;
  price: number | null;
  /** Short price for the marker, e.g. "$1.2M"; empty when the price is unavailable. */
  label: string;
  band: PriceBand;
  /** 0–1: the price's rank among the mapped listings with a price (heatmap weight); 0 without a price. */
  weight: number;
}

export type ListingFeatureCollection = FeatureCollection<Point, ListingFeatureProperties>;

export interface ListingFeatureOptions {
  /** The listing's position: the source's coordinates, or a remembered geocoded position. */
  positionOf: (property: AggregatedProperty) => Coordinates | null;
  /** The figures the cards compare with, so map and list agree. */
  statistics: Pick<FeedStatistics, 'averagePrice'>;
  formatPrice: (price: number) => string;
}

export interface ListingFeatures {
  collection: ListingFeatureCollection;
  /** Properties without a usable position; they stay in the list but are not on the map. */
  unplaced: AggregatedProperty[];
}

export const isUsablePosition = (point: Coordinates | null | undefined): point is Coordinates =>
  point != null && Number.isFinite(point.lat) && Number.isFinite(point.lng) && Math.abs(point.lat) <= 90 && Math.abs(point.lng) <= 180 && !(point.lat === 0 && point.lng === 0);

export function listingFeatures(properties: readonly AggregatedProperty[], options: ListingFeatureOptions): ListingFeatures {
  const placed: { property: AggregatedProperty; position: Coordinates }[] = [];
  const unplaced: AggregatedProperty[] = [];
  for (const property of properties) {
    const position = options.positionOf(property);
    if (isUsablePosition(position)) placed.push({ property, position });
    else unplaced.push(property);
  }

  // Percentile rank of each price, so a few very expensive homes do not wash out the heatmap.
  const prices = placed.flatMap(({ property }) => (property.listing.askingPrice == null ? [] : [property.listing.askingPrice])).sort((a, b) => a - b);
  const rank = (price: number) => {
    if (prices.length < 2) return 1;
    let below = 0;
    while (below < prices.length && prices[below] < price) below++;
    return below / (prices.length - 1);
  };

  const features = placed.map(({ property, position }): Feature<Point, ListingFeatureProperties> => {
    const price = property.listing.askingPrice;
    return {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [position.lng, position.lat] },
      properties: {
        key: property.key,
        price,
        label: price == null ? '' : options.formatPrice(price),
        band: priceBand(differenceFromAveragePrice(price, options.statistics)),
        weight: price == null ? 0 : Math.min(1, rank(price)),
      },
    };
  });
  return { collection: { type: 'FeatureCollection', features }, unplaced };
}

/** The square that was searched (addresses and Canadian postal codes); null for a ZIP code's own area. */
export function searchAreaBounds(query: Pick<SourceQuery, 'radius' | 'center'>): BoundingBox | null {
  return query.radius && query.center ? squareAround(query.center, toKilometres(query.radius)) : null;
}

/** The searched square as a polygon, for its outline on the map. */
export function boundsPolygon(bounds: BoundingBox): Feature<Polygon> {
  const { south, west, north, east } = bounds;
  return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]] } };
}

/**
 * The extent that shows the search area and every mapped listing. A single point gets a small
 * area around it so the map does not zoom in all the way.
 */
export function mapExtent(area: BoundingBox | null, points: readonly Coordinates[], minimumSizeKm = 1): BoundingBox | null {
  const all = [...points.filter(isUsablePosition)];
  if (area) all.push({ lat: area.south, lng: area.west }, { lat: area.north, lng: area.east });
  if (all.length === 0) return null;
  const box: BoundingBox = {
    south: Math.min(...all.map((p) => p.lat)), north: Math.max(...all.map((p) => p.lat)),
    west: Math.min(...all.map((p) => p.lng)), east: Math.max(...all.map((p) => p.lng)),
  };
  const centre = { lat: (box.south + box.north) / 2, lng: (box.west + box.east) / 2 };
  const minimum = squareAround(centre, minimumSizeKm);
  return {
    south: Math.min(box.south, minimum.south), north: Math.max(box.north, minimum.north),
    west: Math.min(box.west, minimum.west), east: Math.max(box.east, minimum.east),
  };
}
