import type { CountryCode } from '@/domain/models/geo';
import type { CurrencyCode, PropertyType } from '@/domain/models/property';
import { classifyListingKind, lotSizeFromText } from '@/domain/sources/listingKind';
import type { SourceListingRecord, SourcePropertyListing } from '@/domain/sources/models';
import type { RedfinHome } from './types';

const metric = (value: unknown, min = 0): number | null => typeof value === 'number' && Number.isFinite(value) && value >= min ? value : null;
const TYPES: Record<string, PropertyType> = { condo: 'condo', condominium: 'condo', apartment: 'condo', townhouse: 'townhouse', 'townhouse-rowhouse': 'townhouse', house: 'detached', singlefamilyresidence: 'detached', 'single-family': 'detached', 'multi-family': 'multi_family', multifamily: 'multi_family' };

const SITES: Record<string, { countryCode: CountryCode; currency: CurrencyCode }> = {
  'www.redfin.com': { countryCode: 'US', currency: 'USD' }, 'redfin.com': { countryCode: 'US', currency: 'USD' },
  'www.redfin.ca': { countryCode: 'CA', currency: 'CAD' }, 'redfin.ca': { countryCode: 'CA', currency: 'CAD' },
};

/** Exact source data only. A missing asking price or size does not remove the home. */
export function redfinRecords(homes: RedfinHome[], observedAt: string): SourceListingRecord[] {
  if (!Number.isFinite(Date.parse(observedAt))) throw new Error('Invalid Redfin observation time.');
  return homes.flatMap((home) => {
    if (!home || !/^\d+$/.test(String(home.home_id))) return [];
    let url: URL;
    try { url = new URL(home.listing_url); } catch { return []; }
    // redfin.com lists US homes in USD; redfin.ca lists Canadian homes in CAD. Never mixed.
    const site = SITES[url.hostname];
    if (url.protocol !== 'https:' || !site || !url.pathname.endsWith(`/home/${home.home_id}`)) return [];
    if (home.currency && home.currency !== site.currency) return [];
    const { countryCode, currency } = site;
    const askingPrice = metric(home.price);
    const latitude = typeof home.latitude === 'number' && Math.abs(home.latitude) <= 90 ? home.latitude : null;
    const longitude = typeof home.longitude === 'number' && Math.abs(home.longitude) <= 180 ? home.longitude : null;
    const numericYear = Number(home.raw_fields?.['homecard-amenities-year-built']);
    const photos = [...new Set((home.images ?? []).filter((image) => image.attribute === 'src' || image.attribute === 'data-src')
      .map((image) => image.value).filter((value) => {
        try { const imageUrl = new URL(value); return imageUrl.protocol === 'https:' && /(^|\.)cdn-redfin\.com$/.test(imageUrl.hostname); } catch { return false; }
      }))];
    // Redfin labels almost everything SingleFamilyResidence; land shows up in the card text and missing building facts.
    const cardText = Object.values(home.raw_fields ?? {}).filter((value): value is string => typeof value === 'string').join(' ');
    const lotSizeSqft = lotSizeFromText(cardText);
    const bedrooms = metric(home.beds);
    const bathrooms = metric(home.baths);
    const interiorAreaSqft = metric(home.square_feet, 1);
    const kind = classifyListingKind({ propertyType: home.property_type, cardText, bedrooms, bathrooms, interiorAreaSqft, lotSizeSqft });
    const listing: SourcePropertyListing = {
      id: `redfin-${home.home_id}`, countryCode, currency,
      address: { line1: home.street_address || home.address || '', city: home.city || '', admin1Code: home.state || '', postalCode: home.postal_code || '', countryCode, neighborhood: home.neighborhood || undefined },
      coordinates: latitude != null && longitude != null ? { lat: latitude, lng: longitude } : null,
      propertyType: kind === 'land' ? null : TYPES[(home.property_type ?? '').toLowerCase()] ?? null,
      kind, lotSizeSqft, bedrooms, bathrooms, interiorAreaSqft,
      yearBuilt: Number.isInteger(numericYear) && numericYear >= 1600 && numericYear <= new Date().getFullYear() + 5 ? numericYear : null,
      askingPrice, originalAskingPrice: null, listedDate: null, daysOnMarket: metric(home.days_on_redfin), status: null,
      photos, description: home.description || null, listingUrl: url.href,
      unavailableReasons: { askingPrice: 'Not published in the Redfin search results.', bedrooms: 'Not published in the Redfin search results.', bathrooms: 'Not published in the Redfin search results.', interiorAreaSqft: 'Not published or locked by Redfin.', daysOnMarket: 'Not published in the Redfin search results.' },
    };
    return [{ sourceId: 'redfin', sourceListingId: String(home.home_id), listingUrl: url.href, askingPrice, currency,
      lastCheckedAt: home.last_checked_at && Number.isFinite(Date.parse(home.last_checked_at)) ? home.last_checked_at : observedAt, listing }];
  });
}
