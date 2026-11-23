/**
 * Pure geographic helpers. No React, no data access.
 */
import type { BoundingBox, Coordinates, GeoLocation, SearchRadius } from '../models/geo';

const EARTH_RADIUS_KM = 6371.0088;
const KM_PER_MILE = 1.609344;
const toRad = (deg: number) => (deg * Math.PI) / 180;

export function toKilometres(radius: SearchRadius): number {
  return radius.unit === 'mi' ? radius.value * KM_PER_MILE : radius.value;
}

/** Great-circle distance in kilometres. */
export function haversineKm(a: Coordinates, b: Coordinates): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

/** Moves `origin` by the given east/north offsets in kilometres. */
export function offsetKm(origin: Coordinates, eastKm: number, northKm: number): Coordinates {
  return {
    lat: origin.lat + northKm / 110.574,
    lng: origin.lng + eastKm / (111.32 * Math.cos(toRad(origin.lat))),
  };
}

export function bboxAround(center: Coordinates, radiusKm: number): BoundingBox {
  const sw = offsetKm(center, -radiusKm, -radiusKm);
  const ne = offsetKm(center, radiusKm, radiusKm);
  return { south: sw.lat, west: sw.lng, north: ne.lat, east: ne.lng };
}

/** A square with sides of `sizeKm`, centred on `center`. */
export function squareAround(center: Coordinates, sizeKm: number): BoundingBox {
  return bboxAround(center, sizeKm / 2);
}

/**
 * The search size that applies to a location. Point searches (addresses,
 * Canadian postal codes) use the chosen square or their default square; area
 * locations such as a US ZIP code always search their own area (null).
 */
export function effectiveSearchSize(location: Pick<GeoLocation, 'geometry'>, size: SearchRadius | null): SearchRadius | null {
  return location.geometry.kind === 'point' ? (size ?? location.geometry.defaultRadius) : null;
}

