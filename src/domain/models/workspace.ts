/** Small user documents kept alongside saved searches. */
import type { Coordinates, CountryCode, LocationId } from './geo';

/** A geocoded address or postal-code centre, remembered so it keeps its name and is not geocoded again. */
export interface StoredPlace {
  id: LocationId;
  kind: 'address' | 'postal_code';
  name: string;
  label: string;
  countryCode: CountryCode;
  center: Coordinates;
  postalCode: string | null;
  admin1Code: string | null;
  admin1Name: string | null;
  city: string | null;
  /** Which geocoder supplied the position. */
  source: string;
  storedAt: string;
}

/** A bookmarked property, identified by its deduplication key. */
export interface SavedProperty {
  key: string;
  address: string;
  locationKey: string;
  savedAt: string;
}

export interface Preferences {
  feedView?: 'grid' | 'list';
  /** Sources switched off in the sources panel; absent means enabled. */
  disabledSources?: Record<string, boolean>;
  /** Search size chosen under the search box for new searches (square side in km); null = a ZIP code's own area. */
  searchSquareKm?: number | null;
  /** Whether the map above the listings is shown. */
  showMap?: boolean;
  /** Map layers switched on (`MapLayerId`s); unknown ids are ignored. */
  mapLayers?: string[];
  /** The Market tab's calculator inputs, per country (amounts in that country's currency, never converted). */
  calculator?: Partial<Record<CountryCode, CalculatorInputs>>;
}

/** What the person typed into the mortgage calculator; text as typed, read when calculating. */
export interface CalculatorInputs {
  price?: string;
  downPercent?: string;
  /** Yearly interest rate in percent. */
  rate?: string;
  years?: number;
  compounding?: 'monthly' | 'semi-annual';
  /** Canada: a first-time buyer or a newly built home (insured amortizations of up to 30 years). */
  extendedAmortization?: boolean;
  /** U.S.: the yearly private mortgage insurance rate in percent of the loan, as the person's lender quotes it. */
  pmiRate?: string;
}
