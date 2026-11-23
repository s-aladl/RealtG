/** Saved searches, kept in the local workspace. Malformed stored entries are dropped on load. */
import { useCallback, useRef, useState } from 'react';
import type { GeoLocation, SearchRadius } from '@/domain/models/geo';
import { SAVED_SEARCH_SCHEMA_VERSION, validateSavedSearches, type SavedSearch } from '@/domain/models/savedSearch';
import { workspace } from '@/services/workspace/workspace';

export function useSavedSearches() {
  const [searches, setSearches] = useState<SavedSearch[]>(() => validateSavedSearches(workspace.get('savedSearches')));
  const latest = useRef(searches);

  /** Applies a change and saves it in the same step. */
  const commit = useCallback((updater: (current: SavedSearch[]) => SavedSearch[]) => {
    const next = updater(latest.current);
    if (next === latest.current) return;
    latest.current = next;
    setSearches(next);
    workspace.set('savedSearches', next);
  }, []);

  const save = useCallback((location: Pick<GeoLocation, 'id' | 'countryCode' | 'type' | 'name' | 'hierarchy'>, radius: SearchRadius | null) => {
    commit((current) => {
      if (current.some((s) => s.locationId === location.id)) return current;
      const now = new Date().toISOString();
      return [...current, {
        id: crypto.randomUUID(),
        schemaVersion: SAVED_SEARCH_SCHEMA_VERSION,
        locationId: location.id,
        countryCode: location.countryCode,
        locationType: location.type,
        locationName: location.name,
        hierarchyLabel: location.hierarchy.map((h) => h.name).join(', '),
        customLabel: null,
        radius,
        filters: null,
        customBoundary: null,
        createdAt: now,
        updatedAt: now,
      }];
    });
  }, [commit]);

  const remove = useCallback((id: string) => commit((current) => current.filter((s) => s.id !== id)), [commit]);

  /** An empty label goes back to the location's own name. */
  const rename = useCallback((id: string, label: string) => commit((current) => current.map((s) => (
    s.id === id ? { ...s, customLabel: label.trim() || null, updatedAt: new Date().toISOString() } : s
  ))), [commit]);

  return { searches, save, remove, rename };
}

export type SavedSearchesApi = ReturnType<typeof useSavedSearches>;
