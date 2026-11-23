/**
 * Zillow square map searches. Zillow accepts a `searchQueryState` with
 * `mapBounds`; without a `regionSelection`, the map box alone decides which
 * homes are listed, so a square can reach beyond a ZIP code's boundary.
 */
import type { BoundingBox } from '@/domain/models/geo';

/** Map zoom that roughly fits the square in Zillow's map; the bounds decide the search. */
const zoomFor = (sizeKm: number) => (sizeKm <= 1 ? 16 : sizeKm <= 3 ? 15 : 14);

/** Zillow's path for a Canadian city: "Toronto", "ON" → `toronto-on`. */
export function zillowCanadaCityPath(city: string, province: string): string {
  const slug = city.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return `${slug}-${province.toLowerCase()}`;
}

/**
 * Results page `page` for a square map search: `/homes/for_sale/` in the US,
 * or the city's path in Canada (`/toronto-on/`), as Zillow uses for Canadian searches.
 */
export function zillowSquareUrl(bounds: BoundingBox, sizeKm: number, page: number, areaPath = 'homes/for_sale'): string {
  const state = {
    pagination: page > 1 ? { currentPage: page } : {},
    isMapVisible: true,
    isListVisible: true,
    mapBounds: { north: bounds.north, south: bounds.south, east: bounds.east, west: bounds.west },
    mapZoom: zoomFor(sizeKm),
    filterState: { sort: { value: 'globalrelevanceex' } },
  };
  return `https://www.zillow.com/${areaPath}/${page > 1 ? `${page}_p/` : ''}?searchQueryState=${encodeURIComponent(JSON.stringify(state))}`;
}
