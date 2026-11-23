/**
 * One unified, deduplicated property list per location, combining every
 * relevant source. Used by the UI, the stored `listings`, and statistics, so
 * all of them agree on what "the listings for this location" are.
 */
import { kindOf } from './listingKind';
import { computeFeedStatistics, mergeSourceRecords } from './merge';
import type { AggregatedProperty, FeedStatistics, LocationFeedState, SourceId, SourceListingRecord, SourceState } from './models';

export interface UnifiedFeed {
  properties: AggregatedProperty[];
  /** Real records of the included sources (one per source per property). */
  records: SourceListingRecord[];
  states: SourceState[];
}

/**
 * `sourceOrder` lists the sources that apply to the location, in catalogue
 * (data-quality) order. Results stored for other sources are ignored.
 */
export function unifiedFeed(location: LocationFeedState | undefined, sourceOrder: readonly SourceId[]): UnifiedFeed {
  if (!location) return { properties: [], records: [], states: [] };
  const states = sourceOrder.map((id) => location.sources[id]).filter((state): state is SourceState => Boolean(state));
  const records = states.flatMap((state) => state.records);
  return { properties: mergeSourceRecords(records, [...sourceOrder]), records, states };
}

/** Observed asking-price statistics for one location at one time. Never sold prices. */
export interface NeighbourhoodSnapshot {
  /** Latest successful source retrieval included in the snapshot. */
  observedAt: string;
  sourceIds: SourceId[];
  all: FeedStatistics;
  homes: FeedStatistics;
  land: FeedStatistics;
}

export interface NeighbourhoodStats {
  locationKey: string;
  label: string;
  /** Newest first. */
  snapshots: NeighbourhoodSnapshot[];
}

export const MAX_NEIGHBOURHOOD_SNAPSHOTS = 60;

const statsOf = (properties: AggregatedProperty[]) => computeFeedStatistics(properties, properties.reduce((sum, p) => sum + p.sources.length, 0));

/** A snapshot of the location's current results, or null before any successful search. */
export function neighbourhoodSnapshot(location: LocationFeedState, feed: UnifiedFeed): NeighbourhoodSnapshot | null {
  const succeeded = Object.entries(location.sources).filter(([, state]) => state.lastSuccessAt && feed.states.includes(state));
  if (!succeeded.length) return null;
  const observedAt = succeeded.map(([, state]) => state.lastSuccessAt!).sort().at(-1)!;
  return {
    observedAt,
    sourceIds: succeeded.map(([id]) => id),
    all: statsOf(feed.properties),
    homes: statsOf(feed.properties.filter((p) => kindOf(p.listing) === 'home')),
    land: statsOf(feed.properties.filter((p) => kindOf(p.listing) === 'land')),
  };
}

/** Adds a snapshot when it reflects a newer retrieval than the last one stored. */
export function appendNeighbourhoodSnapshot(
  stats: NeighbourhoodStats | undefined,
  location: LocationFeedState,
  snapshot: NeighbourhoodSnapshot | null,
): NeighbourhoodStats | undefined {
  if (!snapshot) return stats;
  const snapshots = stats?.snapshots ?? [];
  if (snapshots[0] && snapshots[0].observedAt >= snapshot.observedAt) return stats;
  return { locationKey: location.locationKey, label: location.label, snapshots: [snapshot, ...snapshots].slice(0, MAX_NEIGHBOURHOOD_SNAPSHOTS) };
}
