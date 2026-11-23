/**
 * Typed access to everything PropertyScout stores. UI code never talks to a
 * `StorageDriver` directly; services use this repository.
 */
import type { CollectionCheckpoint } from '@/collectors/core/types';
import type { SavedSearch } from '@/domain/models/savedSearch';
import type { Preferences, SavedProperty, StoredPlace } from '@/domain/models/workspace';
import type { AggregatedProperty, LocationFeedState, SourceId } from '@/domain/sources/models';
import { appendNeighbourhoodSnapshot, neighbourhoodSnapshot, unifiedFeed, type NeighbourhoodStats } from '@/domain/sources/unifiedFeed';
import type { StorageDriver, WriteOperation } from './driver';

/** The unified, deduplicated listing list stored for a location. */
export interface StoredListings {
  locationKey: string;
  updatedAt: string;
  properties: AggregatedProperty[];
}

export interface WorkspaceSnapshot {
  savedSearches: unknown[];
  savedProperties: unknown[];
  preferences: unknown;
  feeds: Record<string, unknown>;
  neighbourhoodStats: Record<string, NeighbourhoodStats>;
  checkpoints: CollectionCheckpoint[];
  places: StoredPlace[];
}

const PREFERENCES_KEY = 'app';

export class WorkspaceRepository {
  private readonly driver: StorageDriver;
  /** Decides which sources count toward a location's unified list, in data-quality order. */
  private readonly sourceOrder: (location: LocationFeedState) => SourceId[];
  private readonly now: () => Date;

  constructor(driver: StorageDriver, sourceOrder: (location: LocationFeedState) => SourceId[], now: () => Date = () => new Date()) {
    this.driver = driver;
    this.sourceOrder = sourceOrder;
    this.now = now;
  }

  get persistent() {
    return this.driver.persistent;
  }

  async load(): Promise<WorkspaceSnapshot> {
    const [savedSearches, savedProperties, preferences, feeds, stats, checkpoints, places] = await Promise.all([
      this.driver.entries('savedSearches'),
      this.driver.entries('savedProperties'),
      this.driver.get('preferences', PREFERENCES_KEY),
      this.driver.entries('locationFeeds'),
      this.driver.entries<NeighbourhoodStats>('neighbourhoodStats'),
      this.driver.entries<CollectionCheckpoint>('collectionCheckpoints'),
      this.driver.entries<StoredPlace>('places'),
    ]);
    return {
      savedSearches: savedSearches.map(([, value]) => value),
      savedProperties: savedProperties.map(([, value]) => value),
      preferences: preferences ?? {},
      feeds: Object.fromEntries(feeds),
      neighbourhoodStats: Object.fromEntries(stats),
      checkpoints: checkpoints.map(([, value]) => value),
      places: places.map(([, value]) => value),
    };
  }

  /** Replaces all saved searches, keyed by id (order kept by `createdAt`). */
  replaceSavedSearches(searches: SavedSearch[]) {
    return this.driver.write([{ type: 'clear', store: 'savedSearches' }, ...searches.map((search): WriteOperation => ({ type: 'put', store: 'savedSearches', key: search.id, value: search }))]);
  }

  replaceSavedProperties(properties: SavedProperty[]) {
    return this.driver.write([{ type: 'clear', store: 'savedProperties' }, ...properties.map((property): WriteOperation => ({ type: 'put', store: 'savedProperties', key: property.key, value: property }))]);
  }

  setPreferences(preferences: Preferences) {
    return this.driver.write([{ type: 'put', store: 'preferences', key: PREFERENCES_KEY, value: preferences }]);
  }

  /**
   * Stores a location's per-source results together with its unified listing
   * list and, after a new successful retrieval, a neighbourhood statistics
   * snapshot — in one transaction, so they never disagree.
   */
  async putLocation(location: LocationFeedState): Promise<NeighbourhoodStats | undefined> {
    const feed = unifiedFeed(location, this.sourceOrder(location));
    const previous = await this.driver.get<NeighbourhoodStats>('neighbourhoodStats', location.locationKey);
    const stats = appendNeighbourhoodSnapshot(previous, location, neighbourhoodSnapshot(location, feed));
    const listings: StoredListings = { locationKey: location.locationKey, updatedAt: this.now().toISOString(), properties: feed.properties };
    await this.driver.write([
      { type: 'put', store: 'locationFeeds', key: location.locationKey, value: location },
      { type: 'put', store: 'listings', key: location.locationKey, value: listings },
      ...(stats && stats !== previous ? [{ type: 'put', store: 'neighbourhoodStats', key: location.locationKey, value: stats } as const] : []),
    ]);
    return stats;
  }

  /** Removes a location's results, listings and statistics. */
  deleteLocation(locationKey: string) {
    return this.driver.write((['locationFeeds', 'listings', 'neighbourhoodStats'] as const).map((store) => ({ type: 'delete', store, key: locationKey })));
  }

  putPlace(place: StoredPlace) {
    return this.driver.write([{ type: 'put', store: 'places', key: place.id, value: place }]);
  }

  getListings(locationKey: string) {
    return this.driver.get<StoredListings>('listings', locationKey);
  }

  getCheckpoint(id: string) {
    return this.driver.get<CollectionCheckpoint>('collectionCheckpoints', id);
  }

  putCheckpoint(checkpoint: CollectionCheckpoint) {
    return this.driver.write([{ type: 'put', store: 'collectionCheckpoints', key: checkpoint.id, value: checkpoint }]);
  }

  deleteCheckpoint(id: string) {
    return this.driver.write([{ type: 'delete', store: 'collectionCheckpoints', key: id }]);
  }
}
