/** React views of the local workspace (IndexedDB): saved properties, preferences, snapshots, save status. */
import { useSyncExternalStore } from 'react';
import type { Preferences, SavedProperty } from '@/domain/models/workspace';
import type { AggregatedProperty } from '@/domain/sources/models';
import { workspace } from '@/services/workspace/workspace';

/** Re-renders the caller whenever anything in the workspace changes. */
function useWorkspaceVersion() {
  useSyncExternalStore(workspace.subscribe, workspace.getVersion);
}

/** Bookmarked properties. */
export function useSavedProperties() {
  useWorkspaceVersion();
  const saved: SavedProperty[] = workspace.get('savedProperties').filter((p) => p && typeof p.key === 'string');
  const keys = new Set(saved.map((p) => p.key));
  return {
    saved,
    isSaved: (key: string) => keys.has(key),
    toggle(property: AggregatedProperty, locationKey: string) {
      const next = keys.has(property.key)
        ? saved.filter((p) => p.key !== property.key)
        : [...saved, { key: property.key, address: property.listing.address.line1, locationKey, savedAt: new Date().toISOString() }].slice(-500);
      workspace.set('savedProperties', next);
    },
  };
}

/** A single preference, with a fallback when it was never set. */
export function usePreference<K extends keyof Preferences>(name: K, fallback: NonNullable<Preferences[K]>) {
  useWorkspaceVersion();
  const value = (workspace.get('preferences')[name] ?? fallback) as NonNullable<Preferences[K]>;
  const set = (next: NonNullable<Preferences[K]>) => workspace.set('preferences', { ...workspace.get('preferences'), [name]: next });
  return [value, set] as const;
}

/** Observed asking-price snapshots for a location, newest first. */
export function useNeighbourhoodStats(locationKey: string) {
  useWorkspaceVersion();
  return workspace.neighbourhoodStats(locationKey);
}

/** Whether changes have been written to this browser's database. */
export function useSaveStatus() {
  useWorkspaceVersion();
  return { status: workspace.getSyncStatus(), persistent: workspace.isPersistent() };
}
