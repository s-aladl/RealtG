/** React views of the source manager (stored and live search results) and the collection coordinator. */
import { useMemo, useSyncExternalStore } from 'react';
import { liveSourceOrder } from '@/config/sources';
import type { LocationFeedState } from '@/domain/sources/models';
import { unifiedFeed } from '@/domain/sources/unifiedFeed';
import { collectionCoordinator, sourceManager } from '@/services/sources';

/** Every location's per-source state, plus which sources are switched off. */
export function useSourceStore() {
  return useSyncExternalStore(sourceManager.subscribe, sourceManager.getSnapshot);
}

/** Running and interrupted collections. */
export function useCollections() {
  return useSyncExternalStore(collectionCoordinator.subscribe, collectionCoordinator.getSnapshot);
}

/** One location's unified, deduplicated listing list across its connected sources. */
export function useSourceFeed(locationKey: string) {
  const store = useSourceStore();
  const location: LocationFeedState | undefined = store.locations[locationKey];
  return useMemo(() => {
    const { properties, states } = unifiedFeed(location, location ? liveSourceOrder(location) : []);
    return {
      location,
      disabled: store.disabled,
      properties,
      isSearching: states.some((s) => s.status === 'loading'),
      hasSearched: states.some((s) => s.lastAttemptAt != null),
      hasSuccessfulSearch: states.some((s) => s.lastSuccessAt != null),
    };
  }, [location, store.disabled]);
}

export interface LocationFeedSummary {
  recordCount: number;
  lastSearchedAt: string | null;
}

/** Unique-property count and last search time per location id, for the sidebar. */
export function useLocationSummaries(): Record<string, LocationFeedSummary> {
  const { locations } = useSourceStore();
  return useMemo(() => {
    const summary: Record<string, LocationFeedSummary> = {};
    for (const location of Object.values(locations)) {
      const current = summary[location.locationId];
      if (current && (current.lastSearchedAt ?? '') >= (location.lastSearchedAt ?? '')) continue;
      summary[location.locationId] = {
        recordCount: unifiedFeed(location, liveSourceOrder(location)).properties.length,
        lastSearchedAt: location.lastSearchedAt,
      };
    }
    return summary;
  }, [locations]);
}
