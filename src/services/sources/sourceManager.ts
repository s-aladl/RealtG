/**
 * Source management: searches housing sources per location and keeps each
 * location's results, statuses, timestamps, and activity separate.
 *
 * All source-specific behaviour sits behind `SourceAdapter` (for Zillow and
 * Redfin: the collection coordinator). The manager owns the stored results;
 * it never knows how they were collected.
 */
import {
  EMPTY_SOURCE_STATE,
  sourceCovers,
  type HousingDataSource,
  type LocationFeedState,
  type SourceActivityEntry,
  type SourceId,
  type SourceListingRecord,
  type SourceQuery,
  type SourceState,
} from '@/domain/sources/models';

export interface SearchOptions {
  /** Continue an interrupted collection instead of starting over. */
  resume?: boolean;
}

export interface SourceAdapter {
  readonly source: HousingDataSource;
  /** Resolves with the source's complete results; must reject when `signal` aborts. */
  search(query: SourceQuery, signal: AbortSignal, options?: SearchOptions): Promise<SourceListingRecord[]>;
}

export interface SourceStoreSnapshot {
  locations: Readonly<Record<string, LocationFeedState>>;
  /** Sources the user has switched off; absent means enabled. */
  disabled: Readonly<Record<SourceId, boolean>>;
}

export interface SourceStorage {
  save(snapshot: SourceStoreSnapshot): void;
}

export interface SourceManagerOptions {
  adapters: SourceAdapter[];
  storage?: SourceStorage;
  now?: () => Date;
  /** Activity entries kept per location. */
  maxActivity?: number;
}

export class SourceManager {
  private snapshot: SourceStoreSnapshot;
  private readonly adapters: Map<SourceId, SourceAdapter>;
  private readonly listeners = new Set<() => void>();
  /** Latest request per location + source; older responses are ignored. */
  private readonly inFlight = new Map<string, { token: number; controller: AbortController }>();
  private nextToken = 1;
  private storage?: SourceStorage;
  private readonly now: () => Date;
  private readonly maxActivity: number;

  constructor(options: SourceManagerOptions) {
    this.adapters = new Map(options.adapters.map((a) => [a.source.id, a]));
    this.storage = options.storage;
    this.now = options.now ?? (() => new Date());
    this.maxActivity = options.maxActivity ?? 20;
    this.snapshot = { locations: {}, disabled: {} };
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): SourceStoreSnapshot => this.snapshot;

  /** Replaces all state (e.g. with stored results) and the storage used from now on. */
  hydrate(snapshot: SourceStoreSnapshot, storage?: SourceStorage) {
    for (const request of this.inFlight.values()) request.controller.abort();
    this.inFlight.clear();
    this.storage = storage;
    this.snapshot = snapshot;
    this.listeners.forEach((listener) => listener());
  }

  get sources(): HousingDataSource[] {
    return [...this.adapters.values()].map((a) => a.source);
  }

  isEnabled(sourceId: SourceId): boolean {
    return !this.snapshot.disabled[sourceId];
  }

  setEnabled(sourceId: SourceId, enabled: boolean) {
    this.commit({ ...this.snapshot, disabled: { ...this.snapshot.disabled, [sourceId]: !enabled } });
  }

  removeLocation(locationKey: string) {
    this.cancelLocation(locationKey);
    const locations = { ...this.snapshot.locations };
    delete locations[locationKey];
    this.commit({ ...this.snapshot, locations });
  }

  /** Aborts in-flight searches for a location; their previous results are kept. */
  cancelLocation(locationKey: string) {
    for (const key of [...this.inFlight.keys()]) {
      if (key.startsWith(`${locationKey}::`)) this.cancelSource(locationKey, key.slice(locationKey.length + 2));
    }
  }

  /** Aborts one source's in-flight search for a location; its previous results are kept. */
  cancelSource(locationKey: string, sourceId: SourceId) {
    const key = `${locationKey}::${sourceId}`;
    const request = this.inFlight.get(key);
    if (!request) return;
    request.controller.abort();
    this.inFlight.delete(key);
    this.patchSource(locationKey, sourceId, (state) => ({ ...state, status: state.lastSuccessAt ? 'success' : 'idle' }));
  }

  /** Searches every enabled source that covers the location. */
  refreshAll(query: SourceQuery): Promise<void> {
    const targets = this.sources.filter((s) => this.isEnabled(s.id) && sourceCovers(s, query));
    return Promise.all(targets.map((s) => this.refreshSource(query, s.id))).then(() => undefined);
  }

  /** Searches one source. Only that source's data and timestamps change. */
  async refreshSource(query: SourceQuery, sourceId: SourceId, options?: SearchOptions): Promise<void> {
    const adapter = this.adapters.get(sourceId);
    if (!adapter) throw new Error(`Unknown source "${sourceId}"`);

    const requestKey = `${query.locationKey}::${sourceId}`;
    this.inFlight.get(requestKey)?.controller.abort();
    const request = { token: this.nextToken++, controller: new AbortController() };
    this.inFlight.set(requestKey, request);

    const startedAt = this.now().toISOString();
    this.ensureLocation(query, startedAt);
    this.patchSource(query.locationKey, sourceId, (state) => ({ ...state, status: 'loading', lastAttemptAt: startedAt, error: null }));

    let records: SourceListingRecord[] | null = null;
    let failure: string | null = null;
    try {
      records = await adapter.search(query, request.controller.signal, options);
    } catch (error) {
      failure = error instanceof Error ? error.message : 'The search failed.';
    }

    // A newer request, a cancellation, or a removed location makes this response stale.
    if (this.inFlight.get(requestKey)?.token !== request.token) return;
    this.inFlight.delete(requestKey);
    if (!this.snapshot.locations[query.locationKey]) return;

    const finishedAt = this.now().toISOString();
    if (records) {
      const result = records;
      this.patchSource(query.locationKey, sourceId, () => ({ status: 'success', lastAttemptAt: startedAt, lastSuccessAt: finishedAt, error: null, records: result }));
      this.addActivity(query.locationKey, { sourceId, at: finishedAt, status: 'success', recordCount: result.length });
    } else {
      // Previously retrieved results and the last-success timestamp are preserved.
      this.patchSource(query.locationKey, sourceId, (state) => ({ ...state, status: 'error', error: failure }));
      this.addActivity(query.locationKey, { sourceId, at: finishedAt, status: 'error', recordCount: 0, error: failure ?? undefined });
    }
  }

  private ensureLocation(query: SourceQuery, at: string) {
    const existing = this.snapshot.locations[query.locationKey];
    const location: LocationFeedState = existing
      ? { ...existing, label: query.label, admin1Code: query.admin1Code, lastSearchedAt: at }
      : { locationKey: query.locationKey, locationId: query.locationId, radius: query.radius, countryCode: query.countryCode, admin1Code: query.admin1Code, label: query.label, sources: {}, activity: [], lastSearchedAt: at };
    this.commit({ ...this.snapshot, locations: { ...this.snapshot.locations, [query.locationKey]: location } });
  }

  private patchSource(locationKey: string, sourceId: SourceId, update: (state: SourceState) => SourceState) {
    const location = this.snapshot.locations[locationKey];
    if (!location) return;
    const next = { ...location, sources: { ...location.sources, [sourceId]: update(location.sources[sourceId] ?? EMPTY_SOURCE_STATE) } };
    this.commit({ ...this.snapshot, locations: { ...this.snapshot.locations, [locationKey]: next } });
  }

  private addActivity(locationKey: string, entry: Omit<SourceActivityEntry, 'id'>) {
    const location = this.snapshot.locations[locationKey];
    if (!location) return;
    const activity = [{ ...entry, id: `${entry.at}-${entry.sourceId}-${this.nextToken++}` }, ...location.activity].slice(0, this.maxActivity);
    this.commit({ ...this.snapshot, locations: { ...this.snapshot.locations, [locationKey]: { ...location, activity } } });
  }

  private commit(snapshot: SourceStoreSnapshot) {
    this.snapshot = snapshot;
    this.storage?.save(snapshot);
    this.listeners.forEach((listener) => listener());
  }
}
