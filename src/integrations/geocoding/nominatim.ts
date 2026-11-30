/**
 * Geocoding with OpenStreetMap Nominatim (https://nominatim.org). Free, no
 * key, US and Canada coverage, and it allows requests from browsers and
 * extensions. Its usage policy allows at most one request per second and no
 * search-as-you-type, so the app only geocodes on an explicit search, caches
 * results, and spaces requests out.
 */
import type { Coordinates, CountryCode } from '@/domain/models/geo';
import { detectPostalCode, type DetectedPostalCode } from '@/domain/geo/postal';

export interface GeocodedPlace {
  kind: 'address' | 'postal_code';
  /** Short name, e.g. "5057 Woodward Ave" or "48202". */
  name: string;
  /** Full description from the geocoder. */
  label: string;
  center: Coordinates;
  countryCode: CountryCode;
  /** Normalised postal code, when the geocoder knows it. */
  postalCode: string | null;
  admin1Code: string | null;
  admin1Name: string | null;
  city: string | null;
}

/** A listing's address, for placing a listing that its source published without coordinates. */
export interface StructuredAddress {
  street: string;
  city: string;
  /** Province or state code. */
  region: string;
  postalCode: string;
  countryCode: CountryCode;
}

export interface Geocoder {
  searchAddress(query: string, signal?: AbortSignal): Promise<GeocodedPlace[]>;
  /** The centre the geocoder uses for a postal code. */
  postalCode(code: DetectedPostalCode, signal?: AbortSignal): Promise<GeocodedPlace | null>;
  /** The position of one known address, or null when the geocoder does not know it. */
  locateAddress(address: StructuredAddress, signal?: AbortSignal): Promise<GeocodedPlace | null>;
}

export const GEOCODER_ATTRIBUTION = 'Geocoding © OpenStreetMap contributors (Nominatim)';

interface NominatimResult {
  lat: string;
  lon: string;
  name?: string;
  display_name: string;
  addresstype?: string;
  address?: Record<string, string>;
}

export interface NominatimOptions {
  baseUrl?: string;
  fetch?: typeof fetch;
  minIntervalMs?: number;
}

function toPlace(result: NominatimResult, kind: GeocodedPlace['kind']): GeocodedPlace | null {
  const address = result.address ?? {};
  const countryCode = (address.country_code ?? '').toUpperCase();
  const lat = Number(result.lat);
  const lng = Number(result.lon);
  if ((countryCode !== 'US' && countryCode !== 'CA') || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const postal = address.postcode ? detectPostalCode(address.postcode) : null;
  const street = [address.house_number, address.road].filter(Boolean).join(' ');
  const iso = address['ISO3166-2-lvl4']?.split('-')[1] ?? null;
  return {
    kind,
    name: kind === 'postal_code' ? (postal?.formatted ?? result.name ?? '') : street || result.name || result.display_name.split(',')[0],
    label: result.display_name,
    center: { lat, lng },
    countryCode,
    postalCode: postal && postal.countryCode === countryCode ? postal.normalized : null,
    admin1Code: iso,
    admin1Name: address.state ?? address.province ?? null,
    city: address.city ?? address.town ?? address.village ?? address.hamlet ?? null,
  };
}

export function createNominatimGeocoder(options: NominatimOptions = {}): Geocoder {
  const base = options.baseUrl ?? 'https://nominatim.openstreetmap.org';
  const request = options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const interval = options.minIntervalMs ?? 1100;
  let queue: Promise<unknown> = Promise.resolve();
  let last = 0;

  /** One request at a time, at least `interval` apart. */
  function get(params: Record<string, string>, signal?: AbortSignal): Promise<NominatimResult[]> {
    const run = queue.catch(() => undefined).then(async () => {
      const wait = last + interval - Date.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      if (signal?.aborted) throw new DOMException('Cancelled.', 'AbortError');
      last = Date.now();
      const url = `${base}/search?${new URLSearchParams({ format: 'jsonv2', addressdetails: '1', countrycodes: 'us,ca', ...params })}`;
      let response: Response;
      try { response = await request(url, { signal, headers: { Accept: 'application/json' } }); } catch (error) {
        if (signal?.aborted) throw error;
        throw new Error('The address search service could not be reached.', { cause: error });
      }
      if (!response.ok) throw new Error(`The address search service failed (HTTP ${response.status}).`);
      const body: unknown = await response.json();
      return Array.isArray(body) ? (body as NominatimResult[]) : [];
    });
    queue = run;
    return run;
  }

  return {
    async searchAddress(query, signal) {
      const text = query.trim().slice(0, 200);
      if (!text) return [];
      const results = await get({ q: text, limit: '6' }, signal);
      return results.flatMap((result) => toPlace(result, 'address') ?? []);
    },
    async postalCode(code, signal) {
      const results = await get({ postalcode: code.formatted, countrycodes: code.countryCode.toLowerCase(), limit: '1' }, signal);
      const place = results[0] ? toPlace(results[0], 'postal_code') : null;
      return place && place.countryCode === code.countryCode ? { ...place, name: code.formatted, postalCode: place.postalCode ?? code.normalized } : null;
    },
    async locateAddress(address, signal) {
      const countrycodes = address.countryCode.toLowerCase();
      const structured = Object.fromEntries(Object.entries({ street: address.street, city: address.city, state: address.region, postalcode: address.postalCode })
        .map(([key, value]) => [key, value.trim().slice(0, 120)]).filter(([, value]) => value));
      if (!structured.street) return null;
      // A structured search first; one free-text search when it finds nothing (postal codes often trip it up).
      let results = await get({ ...structured, countrycodes, limit: '1' }, signal);
      if (!results.length) results = await get({ q: [address.street, address.city, address.region, address.postalCode].filter((part) => part.trim()).join(', '), countrycodes, limit: '1' }, signal);
      const place = results[0] ? toPlace(results[0], 'address') : null;
      return place && place.countryCode === address.countryCode ? place : null;
    },
  };
}
