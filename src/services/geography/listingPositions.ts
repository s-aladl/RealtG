/**
 * Map positions for listings. Most listings carry the source's own coordinates. For the few that
 * do not, the person can ask (one button, never automatically) for their addresses to be geocoded:
 * one request at a time through the shared, rate-limited `Geocoder`, at most `limit` per request,
 * and every position found is remembered in the `places` store so it is never geocoded again.
 * Addresses the geocoder cannot place, or places too far from the search, are not retried this
 * session. No position is ever invented.
 */
import { haversineKm } from '@/domain/geo/geometry';
import { isUsablePosition } from '@/domain/map/listingMap';
import type { Coordinates } from '@/domain/models/geo';
import type { AggregatedProperty } from '@/domain/sources/models';
import type { Geocoder } from '@/integrations/geocoding/nominatim';
import type { PlaceDirectory } from './geographyProvider';

/** `places` ids of geocoded listing addresses: the prefix plus the property's deduplication key. */
export const LISTING_PLACE_PREFIX = 'listing:';
export const listingPlaceId = (propertyKey: string) => `${LISTING_PLACE_PREFIX}${propertyKey}`;

/** Most addresses geocoded per request (about a minute at Nominatim's one request per second). */
export const DEFAULT_LOCATE_LIMIT = 40;
/** A geocoded listing further than this from the search centre is treated as a wrong match. */
export const DEFAULT_MAX_DISTANCE_KM = 25;

export interface LocateProgress {
  running: boolean;
  /** Addresses looked up in the current (or last) request, and how many there are. */
  done: number;
  total: number;
  located: number;
  notFound: number;
  error: string | null;
  /** Bumped whenever a position is added, so views re-read positions. */
  version: number;
}

export interface LocateOptions {
  /** Results further than `maxDistanceKm` from here are rejected. */
  near?: Coordinates | null;
  maxDistanceKm?: number;
  limit?: number;
}

export interface ListingPositionDeps {
  geocoder: Pick<Geocoder, 'locateAddress'>;
  places: PlaceDirectory;
  geocoderName?: string;
  now?: () => Date;
}

const IDLE: LocateProgress = { running: false, done: 0, total: 0, located: 0, notFound: 0, error: null, version: 0 };

export function createListingPositions(deps: ListingPositionDeps) {
  const source = deps.geocoderName ?? 'OpenStreetMap Nominatim';
  const now = deps.now ?? (() => new Date());
  /** Addresses already looked up without a usable result in this session. */
  const misses = new Set<string>();
  const listeners = new Set<() => void>();
  let progress = IDLE;
  let controller: AbortController | null = null;

  const update = (patch: Partial<LocateProgress>) => {
    progress = { ...progress, ...patch };
    listeners.forEach((listener) => listener());
  };

  function positionOf(property: AggregatedProperty): Coordinates | null {
    if (isUsablePosition(property.listing.coordinates)) return property.listing.coordinates;
    const remembered = deps.places.get(listingPlaceId(property.key))?.center;
    return isUsablePosition(remembered) ? remembered : null;
  }

  /** Listings without a position whose address is complete enough to look up and has not failed before. */
  function locatable(properties: readonly AggregatedProperty[]): AggregatedProperty[] {
    return properties.filter((p) => !positionOf(p) && !misses.has(p.key) && p.listing.address.line1.trim() !== '' && (p.listing.address.city.trim() !== '' || p.listing.address.postalCode.trim() !== ''));
  }

  async function locate(properties: readonly AggregatedProperty[], options: LocateOptions = {}): Promise<void> {
    controller?.abort();
    const own = new AbortController();
    controller = own;
    const queue = locatable(properties).slice(0, options.limit ?? DEFAULT_LOCATE_LIMIT);
    const maxKm = options.maxDistanceKm ?? DEFAULT_MAX_DISTANCE_KM;
    update({ running: queue.length > 0, done: 0, total: queue.length, located: 0, notFound: 0, error: null });
    for (const property of queue) {
      if (own.signal.aborted) return;
      const { address } = property.listing;
      try {
        const place = await deps.geocoder.locateAddress(
          { street: address.unit ? `${address.line1} ${address.unit}` : address.line1, city: address.city, region: address.admin1Code, postalCode: address.postalCode, countryCode: address.countryCode },
          own.signal,
        );
        if (own.signal.aborted) return;
        const near = options.near;
        if (place && isUsablePosition(place.center) && (!near || haversineKm(near, place.center) <= maxKm)) {
          deps.places.put({ ...place, id: listingPlaceId(property.key), source, storedAt: now().toISOString() });
          update({ done: progress.done + 1, located: progress.located + 1, version: progress.version + 1 });
        } else {
          misses.add(property.key);
          update({ done: progress.done + 1, notFound: progress.notFound + 1 });
        }
      } catch (error) {
        if (own.signal.aborted) return;
        // The service is down or refusing requests: stop rather than keep asking.
        update({ running: false, error: error instanceof Error ? error.message : 'The address search service failed.' });
        controller = null;
        return;
      }
    }
    if (controller === own) controller = null;
    update({ running: false });
  }

  return {
    positionOf,
    locatable,
    locate,
    /** Stops a running request after the address being looked up. */
    cancel() {
      if (!controller) return;
      controller.abort();
      controller = null;
      update({ running: false });
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot: () => progress,
  };
}

export type ListingPositions = ReturnType<typeof createListingPositions>;
