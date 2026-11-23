import { describe, expect, it } from 'vitest';
import { collectionCoordinator, sourceManager } from '@/services/sources';
import { createMemoryDriver } from '@/storage/memory';
import { workspace } from './workspace';

const at = '2026-11-16T10:00:00.000Z';
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('local workspace', () => {
  it('loads saved data into the app, hides results of sources that are not connected, settles interrupted searches and lists resumable collections', async () => {
    const driver = createMemoryDriver();
    const real = { sourceId: 'zillow', sourceListingId: '1', listingUrl: 'https://www.zillow.com/homedetails/1_zpid/', askingPrice: 1, currency: 'USD', lastCheckedAt: at, listing: {} };
    const feed = (key: string, records: unknown[], status = 'success') => ({ locationKey: key, locationId: key, radius: null, countryCode: 'US', label: key, activity: [], lastSearchedAt: at,
      sources: { zillow: { status, lastAttemptAt: at, lastSuccessAt: at, error: null, records } } });
    await driver.write([
      { type: 'put', store: 'locationFeeds', key: 'us-zip-60657', value: feed('us-zip-60657', [real], 'loading') },
      { type: 'put', store: 'locationFeeds', key: 'us-zip-10001', value: { ...feed('us-zip-10001', [real]), sources: { retired: { status: 'success', lastAttemptAt: at, lastSuccessAt: at, error: null, records: [{ ...real, sourceId: 'retired' }] } } } },
      { type: 'put', store: 'savedSearches', key: 'b', value: { id: 'b', createdAt: '2' } },
      { type: 'put', store: 'savedSearches', key: 'a', value: { id: 'a', createdAt: '1' } },
      { type: 'put', store: 'preferences', key: 'app', value: { feedView: 'list', disabledSources: { redfin: true } } },
      { type: 'put', store: 'collectionCheckpoints', key: 'us-zip-60657::redfin', value: { id: 'us-zip-60657::redfin', sourceId: 'redfin', query: { locationKey: 'us-zip-60657' },
        target: { zipcode: '60657' }, nextPage: 2, pagesRead: [{ page: 1, url: 'u', homes: 1 }], lastPage: 2, homes: [{}], fingerprints: [], startedAt: at, updatedAt: at, error: null } },
    ]);
    await workspace.open(driver);

    expect(workspace.get('savedSearches').map((s) => s.id)).toEqual(['a', 'b']);
    expect(workspace.get('preferences').feedView).toBe('list');
    const snapshot = sourceManager.getSnapshot();
    expect(Object.keys(snapshot.locations)).toEqual(['us-zip-60657']);
    expect(snapshot.locations['us-zip-60657'].sources.zillow.status).toBe('success');
    expect(snapshot.disabled).toEqual({ redfin: true });
    expect(collectionCoordinator.getSnapshot().interrupted['us-zip-60657::redfin']).toMatchObject({ nextPage: 2 });
    expect(workspace.isPersistent()).toBe(false);
  });

  it('writes edits back to the database', async () => {
    const driver = createMemoryDriver();
    await workspace.open(driver);
    workspace.set('savedProperties', [{ key: 'k', address: '1 Example St', locationKey: 'l', savedAt: at }]);
    sourceManager.setEnabled('zillow', false);
    await wait(700);
    expect(await driver.entries('savedProperties')).toHaveLength(1);
    expect(await driver.get('preferences', 'app')).toEqual({ disabledSources: { zillow: true } });
    expect(workspace.getSyncStatus()).toBe('saved');
  });
});
