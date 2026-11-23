/**
 * Geographic models.
 *
 * A selected location is always a *geographic area* (or a point with a radius),
 * never a bare string. Every location carries a stable identifier, a country
 * code, and enough geometry to resolve "what is inside this search".
 */

/** ISO 3166-1 alpha-2 codes of supported countries. */
export type CountryCode = 'CA' | 'US';

/** First-level subdivision: a Canadian province/territory or a U.S. state. */
export interface Admin1Region {
  /** ISO 3166-2 subdivision code without the country prefix, e.g. `ON`, `CA`. */
  code: string;
  name: string;
  countryCode: CountryCode;
}

export type LocationType =
  | 'country'
  | 'admin1' // province / state
  | 'county' // county, regional municipality, borough
  | 'metro' // metropolitan or planning region, e.g. Greater Toronto Area
  | 'city'
  | 'neighborhood'
  | 'postal_code' // Canadian postal code / FSA or U.S. ZIP code
  | 'address';

export interface Coordinates {
  lat: number;
  lng: number;
}

export interface BoundingBox {
  south: number;
  west: number;
  north: number;
  east: number;
}

/** A simple polygon: a single outer ring of coordinates (not closed). */
export interface GeoPolygon {
  ring: Coordinates[];
}

export type DistanceUnit = 'km' | 'mi';

/**
 * The size of a search. Collection searches use kilometres only: `value` is
 * the side length of a square centred on the location (`squareAround`).
 * A ZIP code searched without a size uses its own area.
 */
export interface SearchRadius {
  value: number;
  unit: DistanceUnit;
}

/** Square search sizes (side length in km) for addresses and Canadian postal codes; every source searches the same square. */
export const SEARCH_SQUARE_SIZES_KM = [1, 2, 3, 5] as const;
export type SearchSquareKm = (typeof SEARCH_SQUARE_SIZES_KM)[number];
export const isSearchSquareKm = (value: unknown): value is SearchSquareKm => SEARCH_SQUARE_SIZES_KM.includes(value as SearchSquareKm);

/** Size used for an address or Canadian postal code when none was chosen. */
export const DEFAULT_ADDRESS_SQUARE_KM: SearchSquareKm = 2;

export interface GeoBoundary {
  polygon: GeoPolygon;
  /** `approximate` boundaries must be labelled as such in the UI. */
  precision: 'exact' | 'approximate';
  source: string;
}

/**
 * How a location is resolved geographically:
 * - `area`: has (or will have) a boundary — cities, neighbourhoods, postal codes, counties.
 * - `administrative`: matched by subdivision codes — countries, provinces/states.
 * - `point`: coordinates plus a configurable radius — street addresses.
 */
export type LocationGeometry =
  | { kind: 'area'; boundary: GeoBoundary | null }
  | { kind: 'administrative' }
  | { kind: 'point'; defaultRadius: SearchRadius };

export type LocationId = string;

/** A compact reference to a location, used for hierarchies and saved searches. */
export interface LocationRef {
  id: LocationId;
  name: string;
  type: LocationType;
}

export interface DataCoverage {
  /** `none` → the UI shows an "unavailable" state instead of unrelated data. */
  status: 'available' | 'none';
  note?: string;
}

export interface GeoLocation {
  /** Stable unique identifier, e.g. `ca-on-toronto`, `us-zip-90210`. */
  id: LocationId;
  type: LocationType;
  name: string;
  countryCode: CountryCode;
  admin1: Admin1Region | null;
  /** Ancestors ordered from nearest parent to country. */
  hierarchy: LocationRef[];
  center: Coordinates;
  bbox: BoundingBox;
  geometry: LocationGeometry;
  /** Normalised postal / ZIP code for `postal_code` locations. */
  postalCode?: string;
  coverage: DataCoverage;
}

/** Provider-backed search areas need not have a geocoded centre or boundary yet. */
export interface SourceLocation extends Omit<GeoLocation, 'center' | 'bbox'> {
  center: Coordinates | null;
  bbox: BoundingBox | null;
}

/** One row in the location autocomplete. */
export interface LocationSuggestion {
  locationId: LocationId;
  name: string;
  type: LocationType;
  countryCode: CountryCode;
  /** Human-readable hierarchy, e.g. "Toronto, Ontario, Canada". */
  hierarchyLabel: string;
  coverage: DataCoverage['status'];
}

