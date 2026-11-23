/**
 * Location ids for geocoded points (street addresses). The id carries the
 * coordinates (5 decimals, about 1 m) and, when known, the postal code, so a
 * point search can be resolved and collected without any stored lookup.
 *
 *   us-pt-42.38192_-83.08108-48202
 */
import type { Coordinates, CountryCode } from '../models/geo';
import { detectPostalCode } from './postal';

export interface PointLocation {
  countryCode: CountryCode;
  center: Coordinates;
  /** Normalised postal code (`48202`, `N6A3K7`), when known. */
  postalCode: string | null;
}

const PATTERN = /^(us|ca)-pt-(-?\d{1,2}\.\d{5})_(-?\d{1,3}\.\d{5})(?:-([0-9a-z]{5,6}))?$/;

export function pointLocationId(countryCode: CountryCode, center: Coordinates, postalCode?: string | null): string {
  const code = postalCode ? detectPostalCode(postalCode) : null;
  const suffix = code && code.countryCode === countryCode && code.precision === 'full' ? `-${code.normalized.toLowerCase()}` : '';
  return `${countryCode.toLowerCase()}-pt-${center.lat.toFixed(5)}_${center.lng.toFixed(5)}${suffix}`;
}

export function parsePointLocationId(id: string): PointLocation | null {
  const match = id.match(PATTERN);
  if (!match) return null;
  const lat = Number(match[2]);
  const lng = Number(match[3]);
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  const countryCode = match[1].toUpperCase() as CountryCode;
  const code = match[4] ? detectPostalCode(match[4]) : null;
  if (match[4] && code?.countryCode !== countryCode) return null;
  return { countryCode, center: { lat, lng }, postalCode: code?.normalized ?? null };
}
