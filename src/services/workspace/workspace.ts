/**
 * The local workspace: everything PropertyScout keeps, loaded once from the
 * browser's database (IndexedDB) and written back as it changes. There is no
 * account and no server storage; the browser profile holds the data.
 */
import { SOURCE_IDS, liveSourceOrder } from '@/config/sources';
import type { SavedSearch } from '@/domain/models/savedSearch';
import type { Preferences, SavedProperty, StoredPlace } from '@/domain/models/workspace';
import { connectedFeeds } from '@/domain/sources/connectedFeeds';
import type { NeighbourhoodStats } from '@/domain/sources/unifiedFeed';
import { collectionCoordinator, sourceManager } from '@/services/sources';
import { createFeedPersistence, sanitizeFeeds } from '@/services/sources/feedPersistence';
import type { StorageDriver } from '@/storage/driver';
import { openDefaultDriver } from '@/storage/indexedDb';
import { WorkspaceRepository } from '@/storage/workspaceRepository';

export type DocumentKind = 'savedSearches' | 'savedProperties' | 'preferences';
export type SyncStatus = 'saved' | 'saving' | 'error';

interface Documents {
  savedSearches: SavedSearch[];
  savedProperties: SavedProperty[];
  preferences: Preferences;
}

const documents: Documents = { savedSearches: [], savedProperties: [], preferences: {} };
let neighbourhood: Record<string, NeighbourhoodStats> = {};
const places = new Map<string, StoredPlace>();
let repository: WorkspaceRepository | null = null;
const timers = new Map<DocumentKind, ReturnType<typeof setTimeout>>();
const listeners = new Set<() => void>();
let pending = 0;
let status: SyncStatus = 'saved';
let version = 0;

function notify() {
  version++;
  listeners.forEach((listener) => listener());
}

function setStatus(next: SyncStatus) {
  if (status === next) return;
  status = next;
  notify();
}

async function track(work: Promise<unknown>) {
  pending++;
  setStatus('saving');
  try {
    await work;
    if (--pending === 0) setStatus('saved');
  } catch (error) {
    pending--;
    console.error('Saving to the local database failed.', error);
    setStatus('error');
  }
}

function write(kind: DocumentKind) {
  if (!repository) return Promise.resolve();
  if (kind === 'savedSearches') return repository.replaceSavedSearches(documents.savedSearches);
  if (kind === 'savedProperties') return repository.replaceSavedProperties(documents.savedProperties);
  return repository.setPreferences(documents.preferences);
}

const array = (value: unknown) => (Array.isArray(value) ? value : []);

export const workspace = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  getVersion: () => version,
  getSyncStatus: (): SyncStatus => status,
  /** False when the browser refused IndexedDB (e.g. some private windows): data lasts only for this tab. */
  isPersistent: () => repository?.persistent ?? false,

  get<K extends DocumentKind>(kind: K): Documents[K] {
    return documents[kind];
  },

  /** Updates the cached document and saves it (debounced). */
  set<K extends DocumentKind>(kind: K, data: Documents[K]) {
    documents[kind] = data;
    notify();
    clearTimeout(timers.get(kind));
    timers.set(kind, setTimeout(() => {
      timers.delete(kind);
      void track(write(kind));
    }, 250));
  },

  /** Observed asking-price snapshots for a location, newest first. */
  neighbourhoodStats(locationKey: string): NeighbourhoodStats | undefined {
    return neighbourhood[locationKey];
  },

  /** A remembered geocoded address or postal-code centre. */
  getPlace(id: string): StoredPlace | undefined {
    return places.get(id);
  },

  /** Remembers a geocoded place (kept in memory if the database is not open yet). */
  putPlace(place: StoredPlace) {
    places.set(place.id, place);
    if (repository) void track(repository.putPlace(place));
  },

  /** Opens the local database and loads everything into the app. */
  async open(driver?: StorageDriver) {
    const repo = new WorkspaceRepository(driver ?? (await openDefaultDriver()), liveSourceOrder);
    const stored = await repo.load();
    repository = repo;
    documents.savedSearches = (array(stored.savedSearches) as SavedSearch[]).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    documents.savedProperties = (array(stored.savedProperties) as SavedProperty[]).sort((a, b) => String(a.savedAt).localeCompare(String(b.savedAt)));
    documents.preferences = typeof stored.preferences === 'object' && stored.preferences !== null ? (stored.preferences as Preferences) : {};
    neighbourhood = stored.neighbourhoodStats;
    for (const place of stored.places) if (place && typeof place.id === 'string') places.set(place.id, place);

    const persistence = createFeedPersistence({
      putFeed: (key, data) => track(repo.putLocation(data).then((stats) => {
        if (stats && stats !== neighbourhood[key]) { neighbourhood = { ...neighbourhood, [key]: stats }; notify(); }
      })),
      deleteFeed: (key) => track(repo.deleteLocation(key).then(() => {
        neighbourhood = Object.fromEntries(Object.entries(neighbourhood).filter(([k]) => k !== key));
        notify();
      })),
      saveDisabled: (disabledSources) => workspace.set('preferences', { ...documents.preferences, disabledSources: { ...disabledSources } }),
    });
    const feeds = { locations: connectedFeeds(sanitizeFeeds(stored.feeds), SOURCE_IDS), disabled: documents.preferences.disabledSources ?? {} };
    persistence.prime(feeds);
    sourceManager.hydrate(feeds, persistence);
    collectionCoordinator.hydrate(
      { load: (id) => repo.getCheckpoint(id), save: (checkpoint) => repo.putCheckpoint(checkpoint), remove: (id) => repo.deleteCheckpoint(id) },
      stored.checkpoints,
    );
    notify();
  },
};
