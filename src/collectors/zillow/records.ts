import type { CountryCode } from '@/domain/models/geo';
import type { CurrencyCode, PropertyType } from '@/domain/models/property';
import { classifyListingKind, lotSizeToSqft } from '@/domain/sources/listingKind';
import type { SourceListingRecord, SourcePropertyListing } from '@/domain/sources/models';
import type { ZillowHome } from './types';

const metric = (value: unknown, min = 0): number | null => typeof value === 'number' && Number.isFinite(value) && value >= min ? value : null;

/** Zillow `homeType` values (e.g. SINGLE_FAMILY), compared without case or separators. */
const TYPES: Record<string, PropertyType> = {
  singlefamily: 'detached', house: 'detached', condo: 'condo', condominium: 'condo', apartment: 'condo', cooperative: 'condo',
  townhouse: 'townhouse', townhome: 'townhouse', multifamily: 'multi_family',
};

const UNPUBLISHED = 'Not published in the Zillow search results.';
const CA_PROVINCES = new Set(['AB', 'BC', 'MB', 'NB', 'NL', 'NS', 'NT', 'NU', 'ON', 'PE', 'QC', 'SK', 'YT']);
const CA_POSTAL = /^[A-Z]\d[A-Z]\s?\d[A-Z]\d$/i;

/** The card's "… for sale" label, e.g. "Lot / Land" or "Condo", used when the data has no homeType. */
function cardLabel(cardText: string): string | null {
  return cardText.match(/\b(lot\s*\/\s*land|lot|land|house|condo|townhouse|multi-family home|apartment|manufactured home)\s+for\s+sale\b/i)?.[1] ?? null;
}

/** Exact source data only, mapped like every other source. A missing price or size does not remove the home. */
export function zillowRecords(homes: ZillowHome[], observedAt: string): SourceListingRecord[] {
  if (!Number.isFinite(Date.parse(observedAt))) throw new Error('Invalid Zillow observation time.');
  return homes.flatMap((home) => {
    if (!home || !home.listing_url) return [];
    // The address decides the country (a province or Canadian postal code → Canada; a state or ZIP → US);
    // only without one does the currency. A price in the other country's currency is dropped, never converted.
    const canadianAddress = CA_PROVINCES.has((home.state ?? '').toUpperCase()) || CA_POSTAL.test(home.postal_code ?? '');
    const usAddress = /^\d{5}$/.test(home.postal_code ?? '') || /^[A-Z]{2}$/i.test(home.state ?? '');
    const countryCode: CountryCode = canadianAddress ? 'CA' : usAddress ? 'US' : home.currency === 'CAD' ? 'CA' : 'US';
    const currency: CurrencyCode = countryCode === 'CA' ? 'CAD' : 'USD';
    if (home.currency && home.currency !== currency) return [];
    let url: URL;
    try { url = new URL(home.listing_url); } catch { return []; }
    if (url.protocol !== 'https:' || !['www.zillow.com', 'zillow.com'].includes(url.hostname) || !/^\/(homedetails|b)\//.test(url.pathname)) return [];
    // Building pages (/b/…) have no zpid; their path is stable enough to identify them.
    const zpid = home.zpid && /^\d+$/.test(home.zpid) ? home.zpid : null;
    const sourceListingId = zpid ?? url.pathname;
    const latitude = typeof home.latitude === 'number' && Math.abs(home.latitude) <= 90 ? home.latitude : null;
    const longitude = typeof home.longitude === 'number' && Math.abs(home.longitude) <= 180 ? home.longitude : null;
    const year = metric(home.year_built, 1600);
    const photos = [...new Set((home.images ?? []).filter((value) => {
      try { const imageUrl = new URL(value); return imageUrl.protocol === 'https:' && /(^|\.)zillowstatic\.com$/.test(imageUrl.hostname); } catch { return false; }
    }))];
    const askingPrice = metric(home.price);
    const cardText = String(home.raw_fields?.card_text ?? '');
    const typeLabel = home.property_type || cardLabel(cardText);
    const lotSizeSqft = lotSizeToSqft(home.lot_size, home.lot_size_unit);
    const bedrooms = metric(home.beds);
    const bathrooms = metric(home.baths);
    const interiorAreaSqft = metric(home.square_feet, 1);
    const kind = classifyListingKind({ propertyType: typeLabel, cardText, bedrooms, bathrooms, interiorAreaSqft, lotSizeSqft });
    const listing: SourcePropertyListing = {
      id: `zillow-${sourceListingId}`, countryCode, currency,
      address: { line1: home.street_address || home.address || '', city: home.city || '', admin1Code: home.state || '', postalCode: home.postal_code || '', countryCode },
      coordinates: latitude != null && longitude != null ? { lat: latitude, lng: longitude } : null,
      propertyType: kind === 'land' ? null : TYPES[(typeLabel ?? '').toLowerCase().replace(/[^a-z]/g, '')] ?? null,
      kind, lotSizeSqft, bedrooms, bathrooms, interiorAreaSqft,
      yearBuilt: year != null && Number.isInteger(year) && year <= new Date().getFullYear() + 5 ? year : null,
      askingPrice, originalAskingPrice: null, listedDate: null, daysOnMarket: metric(home.days_on_zillow), status: null,
      photos, description: home.description || null, listingUrl: url.href,
      unavailableReasons: { askingPrice: UNPUBLISHED, bedrooms: UNPUBLISHED, bathrooms: UNPUBLISHED, interiorAreaSqft: 'Not published or locked by Zillow.', daysOnMarket: UNPUBLISHED },
    };
    return [{ sourceId: 'zillow', sourceListingId, listingUrl: url.href, askingPrice, currency,
      lastCheckedAt: home.last_checked_at && Number.isFinite(Date.parse(home.last_checked_at)) ? home.last_checked_at : observedAt, listing }];
  });
}
