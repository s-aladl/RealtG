/**
 * Postal-code detection for Canada and the United States. One search field
 * accepts both; the country is inferred from the code's shape.
 */
import type { CountryCode } from '../models/geo';

export interface DetectedPostalCode {
  countryCode: CountryCode;
  /** Canonical form without spaces: `N6A3K7`, `N6A` (forward sortation area), or `10001`. */
  normalized: string;
  /** Display form: `N6A 3K7`, `N6A`, `10001`. */
  formatted: string;
  /** `partial` = a Canadian forward sortation area (first three characters). */
  precision: 'full' | 'partial';
}

// Canada Post never uses D, F, I, O, Q or U, and W and Z do not start a code.
const CA_FIRST = 'ABCEGHJKLMNPRSTVXY';
const CA_LETTER = 'ABCEGHJKLMNPRSTVWXYZ';
const CA_FULL = new RegExp(`^[${CA_FIRST}]\\d[${CA_LETTER}]\\d[${CA_LETTER}]\\d$`);
const CA_FSA = new RegExp(`^[${CA_FIRST}]\\d[${CA_LETTER}]$`);
const US_ZIP = /^\d{5}(\d{4})?$/;

/**
 * Returns the country and normalised code when `input` is a valid Canadian
 * postal code (or FSA) or U.S. ZIP / ZIP+4; otherwise null. Case, spaces,
 * and hyphens are ignored, so `n6a-3k7`, `N6A 3K7` and `N6A3K7` are the same.
 */
export function detectPostalCode(input: string): DetectedPostalCode | null {
  const compact = input.trim().toUpperCase().replace(/[\s-]/g, '');
  if (CA_FULL.test(compact)) {
    return { countryCode: 'CA', normalized: compact, formatted: `${compact.slice(0, 3)} ${compact.slice(3)}`, precision: 'full' };
  }
  if (CA_FSA.test(compact)) {
    return { countryCode: 'CA', normalized: compact, formatted: compact, precision: 'partial' };
  }
  if (US_ZIP.test(compact)) {
    const zip = compact.slice(0, 5); // ZIP+4 identifies a delivery point inside the same ZIP area
    if (zip === '00000') return null;
    return { countryCode: 'US', normalized: zip, formatted: zip, precision: 'full' };
  }
  return null;
}

const ID_PREFIX: Record<CountryCode, string> = { CA: 'ca-postal', US: 'us-zip' };

/** Stable location id for a postal code — identical for every spelling of the same code. */
export function postalLocationId(code: DetectedPostalCode): string {
  return `${ID_PREFIX[code.countryCode]}-${code.normalized.toLowerCase()}`;
}

/** The postal code encoded in a location id, if it is one and it is valid. */
export function postalCodeFromLocationId(id: string): DetectedPostalCode | null {
  const match = id.match(/^(ca-postal|us-zip)-([a-z0-9]+)$/);
  if (!match) return null;
  const detected = detectPostalCode(match[2]);
  return detected && ID_PREFIX[detected.countryCode] === match[1] ? detected : null;
}
