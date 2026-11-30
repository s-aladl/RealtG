import { DataProviderError, type GeographyProvider, type ResponseMeta } from '@/domain/models/api';

export type { GeographyProvider };
import { DEFAULT_ADDRESS_SQUARE_KM, type CountryCode, type SourceLocation } from '@/domain/models/geo';
import type { StoredPlace } from '@/domain/models/workspace';
import { parsePointLocationId, pointLocationId } from '@/domain/geo/point';
import { preferTypedCity, typedLocality } from '@/domain/geo/typedLocality';
import { detectPostalCode, postalCodeFromLocationId, postalLocationId } from '@/domain/geo/postal';
import type { GeocodedPlace, Geocoder } from '@/integrations/geocoding/nominatim';

const meta = (): ResponseMeta => ({ lastUpdated: new Date().toISOString() });
const COUNTRY_NAMES: Record<CountryCode, string> = { CA: 'Canada', US: 'United States' };

/** Remembered geocoded places (the local workspace in the app). */
export interface PlaceDirectory {
  get(id: string): StoredPlace | undefined;
  put(place: StoredPlace): void;
}

export interface GeographyProviderDeps {
  geocoder?: Geocoder;
  places?: PlaceDirectory;
  geocoderName?: string;
}

function memoryPlaces(): PlaceDirectory {
  const map = new Map<string, StoredPlace>();
  return { get: (id) => map.get(id), put: (place) => void map.set(place.id, place) };
}

/** ZIP and postal codes resolve instantly; addresses are geocoded. No invented coordinates or housing data. */
export function createGeographyProvider(deps: GeographyProviderDeps = {}): GeographyProvider {
  const places = deps.places ?? memoryPlaces();
  const source = deps.geocoderName ?? 'OpenStreetMap Nominatim';
  const remember = (id: string, place: GeocodedPlace): StoredPlace => {
    const stored: StoredPlace = { id, ...place, source, storedAt: new Date().toISOString() };
    places.put(stored);
    return stored;
  };

  async function postalLocation(id: string): Promise<SourceLocation | null> {
    const code = postalCodeFromLocationId(id);
    if (!code) return null;
    let place = places.get(id);
    if (!place && deps.geocoder) {
      // The centre is only needed for square searches; without it the whole ZIP can still be searched.
      const found = await deps.geocoder.postalCode(code, AbortSignal.timeout(6000)).catch(() => null);
      if (found) place = remember(id, found);
    }
    const country = code.countryCode;
    return {
      id: postalLocationId(code), type: 'postal_code', name: code.formatted, countryCode: country,
      admin1: place?.admin1Code ? { code: place.admin1Code, name: place.admin1Name ?? place.admin1Code, countryCode: country } : null,
      hierarchy: [...(place?.city ? [{ id: `${id}-city`, name: place.city, type: 'city' as const }] : []), { id: country.toLowerCase(), name: COUNTRY_NAMES[country], type: 'country' }],
      center: place?.center ?? null, bbox: null, postalCode: code.normalized,
      // A US ZIP code searches its own area; a Canadian postal code a square around its centre.
      geometry: country === 'US' ? { kind: 'area', boundary: null } : { kind: 'point', defaultRadius: { value: DEFAULT_ADDRESS_SQUARE_KM, unit: 'km' } },
      coverage: { status: 'available' as const },
    };
  }

  function pointLocation(id: string): SourceLocation | null {
    const point = parsePointLocationId(id);
    if (!point) return null;
    const place = places.get(id);
    const country = point.countryCode;
    return {
      id, type: 'address', name: place?.name || `${point.center.lat.toFixed(5)}, ${point.center.lng.toFixed(5)}`, countryCode: country,
      admin1: place?.admin1Code ? { code: place.admin1Code, name: place.admin1Name ?? place.admin1Code, countryCode: country } : null,
      hierarchy: [...(place?.city ? [{ id: `${id}-city`, name: place.city, type: 'city' as const }] : []), { id: country.toLowerCase(), name: COUNTRY_NAMES[country], type: 'country' }],
      center: point.center, bbox: null, geometry: { kind: 'point', defaultRadius: { value: DEFAULT_ADDRESS_SQUARE_KM, unit: 'km' } },
      postalCode: point.postalCode ?? undefined,
      coverage: { status: 'available' as const },
    };
  }

  return {
    async searchLocations({ query, countryCode }) {
      const code = detectPostalCode(query);
      return { data: code && (!countryCode || code.countryCode === countryCode) ? [{ locationId: postalLocationId(code), name: code.formatted, type: 'postal_code' as const, countryCode: code.countryCode,
        hierarchyLabel: COUNTRY_NAMES[code.countryCode], coverage: 'available' as const }] : [], meta: meta() };
    },
    async findAddresses(query, signal) {
      if (!deps.geocoder) throw new DataProviderError('UNAVAILABLE', 'Address search is not available.');
      const found = await deps.geocoder.searchAddress(query, signal);
      const typedCity = typedLocality(query);
      return found.map((match) => {
        // Sites that search by city need the town as typed ("Dorchester"), not the municipality a geocoder may return.
        const place = { ...match, city: preferTypedCity(typedCity, match.city, match.label) };
        const id = pointLocationId(place.countryCode, place.center, place.postalCode);
        remember(id, place);
        // Put the city first so similar street addresses are easy to distinguish in the dropdown.
        const hierarchy = place.city
          ? [place.city, place.admin1Code ?? place.admin1Name, COUNTRY_NAMES[place.countryCode]].filter(Boolean).join(', ')
          : place.label;
        return { locationId: id, name: place.name, type: 'address' as const, countryCode: place.countryCode,
          hierarchyLabel: hierarchy, coverage: 'available' as const };
      });
    },
    async getLocation({ locationId }) {
      const location = pointLocation(locationId) ?? (await postalLocation(locationId));
      if (!location) throw new DataProviderError('NOT_FOUND', 'Search a ZIP code, postal code or address.');
      return { data: location, meta: meta() };
    },
  };
}
