/**
 * Storage abstraction. Everything the app persists goes through a
 * `StorageDriver`, so the same repositories run on IndexedDB in a web page,
 * in a future extension page or service worker, or in memory in tests.
 *
 * Keys are supplied by the caller (out-of-line keys); values must be
 * structured-cloneable plain data.
 */

/** Every object store the app uses. Adding one requires a `DB_VERSION` bump in `indexedDb.ts`. */
export const STORE_NAMES = [
  'savedSearches',
  'savedProperties',
  'preferences',
  /** Per-location, per-source results, statuses and activity (`LocationFeedState`). */
  'locationFeeds',
  /** Per-location unified, deduplicated property list derived from `locationFeeds`. */
  'listings',
  /** Per-location history of observed asking-price statistics. */
  'neighbourhoodStats',
  /** Page-by-page collection progress, used to resume interrupted collections. */
  'collectionCheckpoints',
  /** Geocoded addresses and postal-code centres by location id; geocoded listing positions as `listing:<propertyKey>`. */
  'places',
  'meta',
] as const;

export type StoreName = (typeof STORE_NAMES)[number];

export type WriteOperation =
  | { type: 'put'; store: StoreName; key: string; value: unknown }
  | { type: 'delete'; store: StoreName; key: string }
  | { type: 'clear'; store: StoreName };

export interface StorageDriver {
  /** False when data only lives in memory (e.g. IndexedDB is unavailable). */
  readonly persistent: boolean;
  get<T>(store: StoreName, key: string): Promise<T | undefined>;
  entries<T>(store: StoreName): Promise<[string, T][]>;
  /** Applies all operations atomically, in order. */
  write(operations: WriteOperation[]): Promise<void>;
  close(): void;
}
