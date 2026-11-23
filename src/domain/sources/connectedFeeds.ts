import type { LocationFeedState, SourceId, SourceState } from './models';

/**
 * Keeps only the stored results of sources that are still connected, so a
 * source removed from the app never shows stale listings. Locations left with
 * no connected source are dropped from the view (not deleted from storage).
 */
export function connectedFeeds(feeds: Record<string, LocationFeedState>, connectedSourceIds: readonly SourceId[]): Record<string, LocationFeedState> {
  const result: Record<string, LocationFeedState> = {};
  for (const [key, location] of Object.entries(feeds)) {
    const sources: Record<SourceId, SourceState> = {};
    for (const id of connectedSourceIds) {
      const state = location.sources[id];
      if (state && Array.isArray(state.records)) sources[id] = { ...state, records: state.records.filter((record) => record?.sourceId === id) };
    }
    if (!Object.keys(sources).length) continue;
    result[key] = { ...location, sources, activity: location.activity.filter((entry) => entry.sourceId in sources) };
  }
  return result;
}
