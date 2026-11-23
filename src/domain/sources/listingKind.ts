/**
 * Distinguishes homes (buildings) from lots / vacant land.
 *
 * Sources label land inconsistently: Zillow's data uses `homeType: LOT` and its
 * cards say "Lot / Land for sale"; Redfin's structured data calls nearly every
 * listing `SingleFamilyResidence`, and a land card shows only a lot size. So a
 * listing is classified as land when ANY of these holds:
 *   1. its property-type label mentions lot, land, or vacant;
 *   2. it has no bedrooms or bathrooms, and its card text says "lot / land",
 *      "vacant land", "lot for sale" or "land for sale";
 *   3. it has no bedrooms, bathrooms, or living area, but does have a lot size.
 * Everything else is a home. Rule 3 is an inference, used because Redfin has no
 * explicit land label in its search results.
 */
import type { SourcePropertyListing } from './models';

export type ListingKind = 'home' | 'land';

const LAND_TYPE = /\b(lot|lots|land|vacant)\b/i;
const LAND_TEXT = /\b(lot\s*\/\s*land|vacant\s+land|(?:lot|land)\s+for\s+sale)\b/i;

export interface KindEvidence {
  propertyType?: string | null;
  cardText?: string;
  bedrooms: number | null;
  bathrooms: number | null;
  interiorAreaSqft: number | null;
  lotSizeSqft: number | null;
}

export function classifyListingKind(evidence: KindEvidence): ListingKind {
  const type = (evidence.propertyType ?? '').replace(/_/g, ' ');
  if (LAND_TYPE.test(type)) return 'land';
  // Card text can include a description ("…next to vacant land"), so text alone never overrides building facts.
  const noRooms = evidence.bedrooms == null && evidence.bathrooms == null;
  if (noRooms && evidence.cardText && LAND_TEXT.test(evidence.cardText)) return 'land';
  return noRooms && evidence.interiorAreaSqft == null && evidence.lotSizeSqft != null ? 'land' : 'home';
}

const SQFT_PER_ACRE = 43_560;

/** Converts a lot size in square feet or acres to square feet. */
export function lotSizeToSqft(value: unknown, unit: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  const name = String(unit ?? '').toLowerCase();
  if (name.startsWith('acre')) return Math.round(value * SQFT_PER_ACRE);
  return name === '' || name.includes('sq') || name.includes('feet') ? Math.round(value) : null;
}

/** Reads a lot size such as "2,474 sq ft lot" or "0.12 acres (lot)" from card text. */
export function lotSizeFromText(text: string): number | null {
  const match = text.match(/([\d,]+(?:\.\d+)?)\s*(sq\.?\s*ft|square\s+feet|acres?)\.?\s*(?:\(\s*lot\s*\)|lot\b)/i);
  if (!match) return null;
  return lotSizeToSqft(Number(match[1].replace(/,/g, '')), match[2].toLowerCase().startsWith('acre') ? 'acres' : 'sqft');
}

/** Records stored before this field existed are treated as homes. */
export const kindOf = (listing: Pick<SourcePropertyListing, 'kind'>): ListingKind => listing.kind ?? 'home';
