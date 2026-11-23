/**
 * Persists the source manager's state through a `FeedSink` (the local
 * database). Only locations that changed are written, each as its own record,
 * once their searches have settled — so refreshing one location never
 * rewrites another's stored results, and in-progress searches (which have
 * their own checkpoints) are never stored half-finished.
 */
import type { LocationFeedState, SourceState } from '@/domain/sources/models';
import type { SourceStorage, SourceStoreSnapshot } from './sourceManager';

export interface FeedSink {
  putFeed(locationKey: string, data: LocationFeedState): Promise<unknown>;
  deleteFeed(locationKey: string): Promise<unknown>;
  saveDisabled(disabled: Readonly<Record<string, boolean>>): void;
  onError?(error: unknown): void;
}

const isLoading = (location: LocationFeedState) => Object.values(location.sources).some((s) => s.status === 'loading');

/** A search cannot survive a reload, so stored "loading" states are settled; malformed entries are dropped. */
export function sanitizeFeeds(feeds: unknown): Record<string, LocationFeedState> {
  if (typeof feeds !== 'object' || feeds === null) return {};
  const settle = (state: SourceState & { progress?: unknown }): SourceState => {
    // `progress` was a transient field in older versions.
    const { progress, ...rest } = state;
    void progress;
    return rest.status === 'loading' ? { ...rest, status: rest.lastSuccessAt ? 'success' : 'idle' } : rest;
  };
  const result: Record<string, LocationFeedState> = {};
  for (const [key, value] of Object.entries(feeds as Record<string, LocationFeedState>)) {
    if (!value || typeof value.locationKey !== 'string' || typeof value.sources !== 'object' || !Array.isArray(value.activity)) continue;
    result[key] = { ...value, sources: Object.fromEntries(Object.entries(value.sources).map(([id, state]) => [id, settle(state)])) };
  }
  return result;
}

export interface FeedPersistence extends SourceStorage {
  /** Marks a snapshot as already stored (after loading it). */
  prime(snapshot: SourceStoreSnapshot): void;
}

export function createFeedPersistence(api: FeedSink, delayMs = 400): FeedPersistence {
  const synced = new Map<string, LocationFeedState>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  let disabled: string | null = null;
  const report = (error: unknown) => api.onError?.(error);

  return {
    prime(snapshot) {
      synced.clear();
      for (const [key, location] of Object.entries(snapshot.locations)) synced.set(key, location);
      disabled = JSON.stringify(snapshot.disabled);
    },
    save(snapshot) {
      for (const [key, location] of Object.entries(snapshot.locations)) {
        // Upload once the location's searches settle, and only if it changed.
        if (synced.get(key) === location || isLoading(location)) continue;
        clearTimeout(timers.get(key));
        timers.set(
          key,
          setTimeout(() => {
            timers.delete(key);
            synced.set(key, location);
            api.putFeed(key, location).catch(report);
          }, delayMs),
        );
      }
      for (const key of [...synced.keys(), ...timers.keys()]) {
        if (key in snapshot.locations) continue;
        clearTimeout(timers.get(key));
        timers.delete(key);
        synced.delete(key);
        api.deleteFeed(key).catch(report);
      }
      const nextDisabled = JSON.stringify(snapshot.disabled);
      if (disabled !== null && nextDisabled !== disabled) api.saveDisabled(snapshot.disabled);
      disabled = JSON.stringify(snapshot.disabled);
    },
  };
}
