import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import type { LocationFeedState, SourceListingRecord } from '@/domain/sources/models';
import type { StorageDriver } from './driver';
import { openIndexedDbDriver } from './indexedDb';
import { createMemoryDriver } from './memory';
import { WorkspaceRepository, type StoredListings } from './workspaceRepository';

const drivers: [string, () => Promise<StorageDriver>][] = [
  ['IndexedDB', () => openIndexedDbDriver(`test-${crypto.randomUUID()}`, new IDBFactory())],
  ['memory', async () => createMemoryDriver()],
];

describe.each(drivers)('%s storage driver', (_name, open) => {
  it('stores, lists, deletes and clears values', async () => {
    const driver = await open();
    await driver.write([
      { type: 'put', store: 'savedSearches', key: 'a', value: { id: 'a', n: 1 } },
      { type: 'put', store: 'savedSearches', key: 'b', value: { id: 'b', n: 2 } },
    ]);
    expect(await driver.get('savedSearches', 'a')).toEqual({ id: 'a', n: 1 });
    expect((await driver.entries('savedSearches')).map(([key]) => key).sort()).toEqual(['a', 'b']);
    await driver.write([{ type: 'delete', store: 'savedSearches', key: 'a' }]);
    expect(await driver.get('savedSearches', 'a')).toBeUndefined();
    await driver.write([{ type: 'clear', store: 'savedSearches' }, { type: 'put', store: 'meta', key: 'x', value: 1 }]);
    expect(await driver.entries('savedSearches')).toEqual([]);
    expect(await driver.get('meta', 'x')).toBe(1);
    driver.close();
  });

  it('returns copies, so callers cannot change stored data by mutation', async () => {
    const driver = await open();
    const value = { list: [1] };
    await driver.write([{ type: 'put', store: 'meta', key: 'k', value }]);
    value.list.push(2);
    const read = await driver.get<{ list: number[] }>('meta', 'k');
    read!.list.push(3);
    expect(await driver.get('meta', 'k')).toEqual({ list: [1] });
  });

  it('applies a batch atomically: nothing is written when one value cannot be stored', async () => {
    const driver = await open();
    await expect(driver.write([
      { type: 'put', store: 'meta', key: 'ok', value: 1 },
      { type: 'put', store: 'meta', key: 'bad', value: { fn: () => 1 } },
    ])).rejects.toBeTruthy();
    expect(await driver.get('meta', 'ok')).toBeUndefined();
  });
});

it('keeps IndexedDB data across connections', async () => {
  const factory = new IDBFactory();
  const first = await openIndexedDbDriver('persist', factory);
  await first.write([{ type: 'put', store: 'preferences', key: 'app', value: { feedView: 'list' } }]);
  first.close();
  const second = await openIndexedDbDriver('persist', factory);
  expect(await second.get('preferences', 'app')).toEqual({ feedView: 'list' });
});

describe('workspace repository', () => {
  const record = (sourceId: string, id: string, line1: string, price: number, checked: string): SourceListingRecord => ({
    sourceId, sourceListingId: id, listingUrl: `https://${sourceId}.example/${id}`, askingPrice: price, currency: 'USD', lastCheckedAt: checked,
    listing: {
      id: `${sourceId}-${id}`, countryCode: 'US', currency: 'USD', address: { line1, city: 'Chicago', admin1Code: 'IL', postalCode: '60657', countryCode: 'US' },
      coordinates: null, propertyType: null, bedrooms: 2, bathrooms: 1, interiorAreaSqft: 1000, yearBuilt: null, askingPrice: price, originalAskingPrice: null,
      listedDate: null, daysOnMarket: null, status: null,
    },
  });
  const feed = (at: string, zillowPrice = 500_000): LocationFeedState => ({
    locationKey: 'us-zip-60657', locationId: 'us-zip-60657', radius: null, countryCode: 'US', label: '60657', activity: [], lastSearchedAt: at,
    sources: {
      zillow: { status: 'success', lastAttemptAt: at, lastSuccessAt: at, error: null, records: [record('zillow', '1', '1 Example St', zillowPrice, at), record('zillow', '2', '9 Oak Ave', 300_000, at)] },
      redfin: { status: 'success', lastAttemptAt: at, lastSuccessAt: at, error: null, records: [record('redfin', '7', '1 Example Street', 505_000, at)] },
      // A source that does not apply is excluded from the unified list.
      other: { status: 'success', lastAttemptAt: at, lastSuccessAt: at, error: null, records: [record('other', '3', '5 Elm St', 1, at)] },
    },
  });

  it('stores a location with one unified, deduplicated listing list and a statistics snapshot', async () => {
    const driver = createMemoryDriver();
    const repository = new WorkspaceRepository(driver, () => ['zillow', 'redfin']);
    const stats = await repository.putLocation(feed('2026-11-16T10:00:00.000Z'));
    const listings = await driver.get<StoredListings>('listings', 'us-zip-60657');
    expect(listings!.properties).toHaveLength(2);
    const shared = listings!.properties.find((p) => p.sources.length === 2)!;
    expect(shared.sources.map((s) => s.sourceId)).toEqual(['zillow', 'redfin']);
    expect(stats!.snapshots).toHaveLength(1);
    expect(stats!.snapshots[0]).toMatchObject({ observedAt: '2026-11-16T10:00:00.000Z', all: { uniqueProperties: 2, medianPrice: 400_000 } });
  });

  it('adds a snapshot only for a newer retrieval, and deletes everything for a removed location', async () => {
    const driver = createMemoryDriver();
    const repository = new WorkspaceRepository(driver, () => ['zillow', 'redfin']);
    await repository.putLocation(feed('2026-11-16T10:00:00.000Z'));
    await repository.putLocation({ ...feed('2026-11-16T10:00:00.000Z'), label: 'renamed' });
    const later = await repository.putLocation(feed('2026-11-17T10:00:00.000Z', 520_000));
    expect(later!.snapshots.map((s) => s.observedAt)).toEqual(['2026-11-17T10:00:00.000Z', '2026-11-16T10:00:00.000Z']);
    const loaded = await repository.load();
    expect(Object.keys(loaded.feeds)).toEqual(['us-zip-60657']);
    expect(loaded.neighbourhoodStats['us-zip-60657'].snapshots).toHaveLength(2);
    await repository.deleteLocation('us-zip-60657');
    const empty = await repository.load();
    expect([Object.keys(empty.feeds), Object.keys(empty.neighbourhoodStats), await repository.getListings('us-zip-60657')]).toEqual([[], [], undefined]);
  });

  it('replaces saved searches and properties, and stores preferences and checkpoints', async () => {
    const repository = new WorkspaceRepository(createMemoryDriver(), () => []);
    const search = (id: string) => ({ id, schemaVersion: 1, locationId: `us-zip-${id}`, countryCode: 'US', locationType: 'postal_code', locationName: id, hierarchyLabel: '', customLabel: null, radius: null, filters: null, customBoundary: null, createdAt: id, updatedAt: id }) as const;
    await repository.replaceSavedSearches([search('1'), search('2')]);
    await repository.replaceSavedSearches([search('2')]);
    await repository.replaceSavedProperties([{ key: 'k', address: '1 Example St', locationKey: 'l', savedAt: 't' }]);
    await repository.setPreferences({ feedView: 'list' });
    const checkpoint = { id: 'l::zillow', sessionId: 's', sourceId: 'zillow', query: { locationKey: 'l', locationId: 'l', radius: null, countryCode: 'US' as const, admin1Code: null, label: 'l' },
      target: { zipcode: '60657' }, nextPage: 2, pagesRead: [{ page: 1, url: 'u', homes: 1 }], lastPage: 3, homes: [{}], fingerprints: [], startedAt: 't', updatedAt: 't', error: null };
    await repository.putCheckpoint(checkpoint);
    const loaded = await repository.load();
    expect(loaded.savedSearches).toEqual([search('2')]);
    expect(loaded.savedProperties).toHaveLength(1);
    expect(loaded.preferences).toEqual({ feedView: 'list' });
    expect(loaded.checkpoints).toEqual([checkpoint]);
    await repository.deleteCheckpoint('l::zillow');
    expect(await repository.getCheckpoint('l::zillow')).toBeUndefined();
  });
});
