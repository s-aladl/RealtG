/**
 * Which kind of search area a location uses:
 * - a US ZIP code searches its own area (`zip`);
 * - addresses and Canadian postal codes search a square of the chosen size (`square`).
 */
import type { LocationId } from '../models/geo';
import { detectPostalCode, postalCodeFromLocationId } from './postal';

export type SearchAreaKind = 'zip' | 'square';

export function searchAreaKindOf(locationId: LocationId): SearchAreaKind {
  return postalCodeFromLocationId(locationId)?.countryCode === 'US' ? 'zip' : 'square';
}

/** The kind a search box entry will use: only a US ZIP code on its own searches the ZIP area. */
export function searchAreaKindOfText(text: string): SearchAreaKind {
  return detectPostalCode(text)?.countryCode === 'US' ? 'zip' : 'square';
}
