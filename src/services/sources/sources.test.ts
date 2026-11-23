import { describe, expect, it } from 'vitest';
import type { PropertyListing } from '@/domain/models/property';
import { computeFeedStatistics, differenceFromAreaAverage, mergeSourceRecords, propertyKey } from '@/domain/sources/merge';
import type { HousingDataSource, SourceListingRecord, SourceQuery } from '@/domain/sources/models';
import { SourceManager, type SourceAdapter, type SourceStoreSnapshot } from './sourceManager';
import { createFeedPersistence, sanitizeFeeds } from './feedPersistence';

function listing(overrides: Partial<PropertyListing> = {}): PropertyListing {
  return {
    id: 'p1',
    countryCode: 'US',
    currency: 'USD',
    address: { line1: '123 Main Street', city: 'Austin', admin1Code: 'TX', postalCode: '78701', countryCode: 'US' },
    coordinates: { lat: 30.27, lng: -97.74 },
    propertyType: 'detached',
    bedrooms: 3,
    bathrooms: 2,
    interiorAreaSqft: 1000,
    yearBuilt: 2000,
    askingPrice: 325_000,
    originalAskingPrice: 325_000,
    listedDate: '2026-10-01',
    daysOnMarket: 30,
    status: 'active',
    ...overrides,
  };
}

function record(sourceId: string, overrides: Partial<SourceListingRecord> & { line1?: string; id?: string } = {}): SourceListingRecord {
  const { line1, id, ...rest } = overrides;
  const base = listing({ id: id ?? 'p1' });
  const askingPrice = rest.askingPrice ?? base.askingPrice;
  return {
    sourceId,
    sourceListingId: `${sourceId}-1`,
    listingUrl: `https://${sourceId}.example`,
    currency: 'USD',
    lastCheckedAt: '2026-11-14T10:00:00.000Z',
    ...rest,
    askingPrice,
    listing: { ...base, askingPrice, address: { ...base.address, line1: line1 ?? base.address.line1 } },
  };
}

const source = (id: string, countries: HousingDataSource['countries'] = ['US']): HousingDataSource => ({
  id, name: id, websiteUrl: `https://${id}.example`, monogram: id[0], brandColor: '#000', description: '', countries,
});

const query = (locationKey: string): SourceQuery => ({ locationKey, locationId: locationKey, radius: null, countryCode: 'US', admin1Code: null, label: locationKey });

/** An adapter whose responses are resolved manually by the test. */
function controlledAdapter(id: string) {
  const pending: { query: SourceQuery; resolve: (r: SourceListingRecord[]) => void; reject: (e: Error) => void; signal: AbortSignal }[] = [];
  const adapter: SourceAdapter = {
    source: source(id),
    search: (q, signal) => new Promise((resolve, reject) => pending.push({ query: q, resolve, reject, signal })),
  };
  return { adapter, pending };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('merging source results', () => {
  it('groups the same address from several sources into one property', () => {
    const merged = mergeSourceRecords([
      record('zillow'),
      record('redfin', { line1: '123 Main St.' }),
      record('redfin', { id: 'p3', line1: '123 MAIN STREET' }),
      record('zillow', { id: 'p2', line1: '9 Oak Avenue' }),
    ]);
    expect(merged).toHaveLength(2);
    const main = merged.find((p) => p.sources.length === 3)!;
    expect(main.sources.map((s) => s.sourceId).sort()).toEqual(['redfin', 'redfin', 'zillow']);
    expect(main.hasPriceConflict).toBe(false);
  });

  it('normalises abbreviations, direction words and unit markers but keeps different units apart', () => {
    const a = listing().address;
    expect(propertyKey({ ...a, line1: '500 W 4th Ave', unit: '#12' })).toBe(propertyKey({ ...a, line1: '500 West 4th Avenue', unit: '12' }));
    expect(propertyKey({ ...a, unit: '12' })).not.toBe(propertyKey({ ...a, unit: '14' }));
    expect(propertyKey({ ...a, postalCode: '78702' })).not.toBe(propertyKey(a));
  });

  it('keeps every conflicting price; among fresh records the higher-quality source is canonical', () => {
    const order = ['zillow', 'redfin'];
    const [property] = mergeSourceRecords(
      [
        record('zillow', { askingPrice: 325_000, lastCheckedAt: '2026-11-14T09:00:00.000Z' }),
        record('redfin', { askingPrice: 319_000, lastCheckedAt: '2026-11-14T11:00:00.000Z' }),
      ],
      order,
    );
    expect(property.hasPriceConflict).toBe(true);
    // Both were checked within 24 hours, so source quality decides.
    expect(property.canonicalSourceId).toBe('zillow');
    expect(property.listing.askingPrice).toBe(325_000);
    expect(property.sources.map((s) => s.askingPrice)).toEqual([325_000, 319_000]);
  });

  it('prefers a fresh record over a stale one from a higher-ranked source', () => {
    const [property] = mergeSourceRecords(
      [
        record('zillow', { askingPrice: 325_000, lastCheckedAt: '2026-11-10T09:00:00.000Z' }),
        record('redfin', { askingPrice: 319_000, lastCheckedAt: '2026-11-14T11:00:00.000Z' }),
      ],
      ['zillow', 'redfin'],
    );
    expect(property.canonicalSourceId).toBe('redfin');
    expect(property.listing.askingPrice).toBe(319_000);
    expect(property.sources.map((s) => s.sourceId)).toEqual(['redfin', 'zillow']);
  });

  it('breaks timestamp ties with the source priority order', () => {
    const [property] = mergeSourceRecords([record('redfin', { askingPrice: 300_000 }), record('zillow', { askingPrice: 310_000 })], ['zillow', 'redfin']);
    expect(property.canonicalSourceId).toBe('zillow');
  });

  it('computes market statistics from unique properties, not source records', () => {
    const records = [
      record('zillow', { askingPrice: 300_000 }),
      record('redfin', { askingPrice: 300_000 }),
      record('redfin', { id: 'p3', line1: '123 MAIN STREET', askingPrice: 300_000 }),
      record('zillow', { id: 'p2', line1: '9 Oak Avenue', askingPrice: 500_000 }),
    ];
    const stats = computeFeedStatistics(mergeSourceRecords(records), records.length);
    expect(stats.uniqueProperties).toBe(2);
    expect(stats.totalRecords).toBe(4);
    expect(stats.averagePrice).toBe(400_000); // 350,000 if duplicates were double-counted
    expect(stats.medianPrice).toBe(400_000);
    expect(stats.averagePricePerSqft).toBe(400);
    const merged = mergeSourceRecords(records);
    expect(differenceFromAreaAverage(merged[0], stats)).toBeCloseTo(-25, 6); // $300/sq ft vs $400 average
    expect(differenceFromAreaAverage(merged[1], stats)).toBeCloseTo(25, 6);
  });
});

describe('source manager', () => {
  it('refreshes one source without touching the others', async () => {
    const zillow = controlledAdapter('zillow');
    const redfin = controlledAdapter('redfin');
    let clock = 0;
    const manager = new SourceManager({ adapters: [zillow.adapter, redfin.adapter], now: () => new Date(Date.UTC(2026, 10, 14, 10, 0, clock++)) });

    const all = manager.refreshAll(query('austin'));
    zillow.pending[0].resolve([record('zillow')]);
    redfin.pending[0].resolve([record('redfin')]);
    await all;
    const before = manager.getSnapshot().locations.austin.sources;

    const again = manager.refreshSource(query('austin'), 'zillow');
    expect(manager.getSnapshot().locations.austin.sources.zillow.status).toBe('loading');
    expect(manager.getSnapshot().locations.austin.sources.redfin.status).toBe('success');
    zillow.pending[1].resolve([record('zillow'), record('zillow', { id: 'p2', line1: '9 Oak Avenue' })]);
    await again;

    const after = manager.getSnapshot().locations.austin.sources;
    expect(after.zillow.records).toHaveLength(2);
    expect(after.zillow.lastSuccessAt! > before.zillow.lastSuccessAt!).toBe(true);
    expect(after.redfin).toBe(before.redfin);
  });

  it('keeps previous results and the last-success time when a refresh fails', async () => {
    const zillow = controlledAdapter('zillow');
    const manager = new SourceManager({ adapters: [zillow.adapter] });
    const first = manager.refreshSource(query('austin'), 'zillow');
    zillow.pending[0].resolve([record('zillow')]);
    await first;
    const success = manager.getSnapshot().locations.austin.sources.zillow;

    const second = manager.refreshSource(query('austin'), 'zillow');
    zillow.pending[1].reject(new Error('Simulated timeout'));
    await second;

    const failed = manager.getSnapshot().locations.austin.sources.zillow;
    expect(failed.status).toBe('error');
    expect(failed.error).toBe('Simulated timeout');
    expect(failed.records).toEqual(success.records);
    expect(failed.lastSuccessAt).toBe(success.lastSuccessAt);
    const [latest, earlier] = manager.getSnapshot().locations.austin.activity;
    expect(latest).toMatchObject({ status: 'error', recordCount: 0, error: 'Simulated timeout' });
    expect(earlier).toMatchObject({ status: 'success', recordCount: 1 });
  });

  it('keeps results and timestamps separate per location when switching during a refresh', async () => {
    const zillow = controlledAdapter('zillow');
    const manager = new SourceManager({ adapters: [zillow.adapter] });

    const austin = manager.refreshSource(query('austin'), 'zillow');
    // The user switches to Miami while Austin is still loading.
    const miami = manager.refreshSource(query('miami'), 'zillow');
    zillow.pending[1].resolve([record('zillow', { id: 'm1', line1: '1 Ocean Drive' })]);
    await miami;
    expect(manager.getSnapshot().locations.miami.sources.zillow.records).toHaveLength(1);
    expect(manager.getSnapshot().locations.austin.sources.zillow.status).toBe('loading');

    // Austin's late response lands in Austin only.
    zillow.pending[0].resolve([record('zillow'), record('zillow', { id: 'p2', line1: '9 Oak Avenue' })]);
    await austin;
    const { locations } = manager.getSnapshot();
    expect(locations.austin.sources.zillow.records).toHaveLength(2);
    expect(locations.miami.sources.zillow.records.map((r) => r.listing.id)).toEqual(['m1']);
    expect(locations.austin.activity).toHaveLength(1);
    expect(locations.miami.activity).toHaveLength(1);
  });

  it('ignores a superseded response for the same location and source', async () => {
    const zillow = controlledAdapter('zillow');
    const manager = new SourceManager({ adapters: [zillow.adapter] });
    const stale = manager.refreshSource(query('austin'), 'zillow');
    const fresh = manager.refreshSource(query('austin'), 'zillow');
    expect(zillow.pending[0].signal.aborted).toBe(true);
    zillow.pending[1].resolve([record('zillow')]);
    await fresh;
    zillow.pending[0].resolve([record('zillow'), record('zillow', { id: 'p2', line1: '9 Oak Avenue' })]);
    await stale;
    const state = manager.getSnapshot().locations.austin;
    expect(state.sources.zillow.records).toHaveLength(1);
    expect(state.activity).toHaveLength(1);
  });

  it('cancels in-flight searches without losing earlier results', async () => {
    const zillow = controlledAdapter('zillow');
    const manager = new SourceManager({ adapters: [zillow.adapter] });
    const first = manager.refreshSource(query('austin'), 'zillow');
    zillow.pending[0].resolve([record('zillow')]);
    await first;
    const second = manager.refreshSource(query('austin'), 'zillow');
    manager.cancelLocation('austin');
    zillow.pending[1].resolve([]);
    await second;
    const state = manager.getSnapshot().locations.austin.sources.zillow;
    expect(state.status).toBe('success');
    expect(state.records).toHaveLength(1);
  });

  it('skips disabled sources and sources that do not cover the country on refresh-all', async () => {
    const zillow = controlledAdapter('zillow');
    const redfin = controlledAdapter('redfin');
    const usOnly: SourceAdapter = { source: source('homes', ['US']), search: () => Promise.reject(new Error('should not be called')) };
    const manager = new SourceManager({ adapters: [zillow.adapter, redfin.adapter, usOnly] });
    manager.setEnabled('redfin', false);
    const all = manager.refreshAll({ ...query('toronto'), countryCode: 'CA' });
    // Test sources are US-only, so nothing runs for a Canadian location.
    await all;
    expect(zillow.pending).toHaveLength(0);
    const us = manager.refreshAll(query('austin'));
    await tick();
    expect(zillow.pending).toHaveLength(1);
    expect(redfin.pending).toHaveLength(0);
    zillow.pending[0].resolve([]);
    await us.catch(() => undefined);
  });

  it('limits the activity history', async () => {
    const adapter: SourceAdapter = { source: source('zillow'), search: () => Promise.resolve([]) };
    const manager = new SourceManager({ adapters: [adapter], maxActivity: 3 });
    for (let i = 0; i < 5; i++) await manager.refreshSource(query('austin'), 'zillow');
    expect(manager.getSnapshot().locations.austin.activity).toHaveLength(3);
  });
});

describe('local persistence of source results', () => {
  const location = (key: string, status: 'success' | 'loading' = 'success') => ({ locationKey: key, locationId: key, radius: null, countryCode: 'US' as const, label: key, sources: { zillow: { status, lastAttemptAt: 't', lastSuccessAt: 't', error: null, records: [record('zillow')] } }, activity: [], lastSearchedAt: 't' });
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  function setup() {
    const calls: string[] = [];
    const storage = createFeedPersistence(
      {
        putFeed: async (key) => void calls.push(`put ${key}`),
        deleteFeed: async (key) => void calls.push(`delete ${key}`),
        saveDisabled: (disabled) => void calls.push(`disabled ${Object.keys(disabled).join(',')}`),
      },
      5,
    );
    return { calls, storage };
  }

  it('writes only the location that changed and deletes removed ones', async () => {
    const { calls, storage } = setup();
    const austin = location('austin');
    const miami = location('miami');
    const initial: SourceStoreSnapshot = { locations: { austin, miami }, disabled: {} };
    storage.prime(initial);
    storage.save(initial);
    await wait(20);
    expect(calls).toEqual([]);

    storage.save({ locations: { austin: { ...austin, label: 'changed' }, miami }, disabled: {} });
    await wait(20);
    expect(calls).toEqual(['put austin']);

    storage.save({ locations: { austin }, disabled: { attom: true } });
    await wait(20);
    expect(calls).toEqual(['put austin', 'delete miami', 'disabled attom', 'put austin']);
  });

  it('waits for searches to settle before writing', async () => {
    const { calls, storage } = setup();
    storage.prime({ locations: {}, disabled: {} });
    storage.save({ locations: { austin: location('austin', 'loading') }, disabled: {} });
    await wait(20);
    expect(calls).toEqual([]);
    storage.save({ locations: { austin: location('austin') }, disabled: {} });
    await wait(20);
    expect(calls).toEqual(['put austin']);
  });

  it('settles stored loading states and drops malformed entries on load', () => {
    const restored = sanitizeFeeds({ austin: location('austin', 'loading'), junk: { nope: true }, other: null });
    expect(Object.keys(restored)).toEqual(['austin']);
    expect(restored.austin.sources.zillow.status).toBe('success');
    expect(sanitizeFeeds(null)).toEqual({});
  });

  it('restores a stored snapshot into the manager without writing it again', async () => {
    const { calls, storage } = setup();
    const manager = new SourceManager({ adapters: [{ source: source('zillow'), search: () => Promise.resolve([record('zillow')]) }] });
    const snapshot: SourceStoreSnapshot = { locations: { austin: location('austin') }, disabled: {} };
    storage.prime(snapshot);
    manager.hydrate(snapshot, storage);
    expect(manager.getSnapshot().locations.austin.sources.zillow.records).toHaveLength(1);
    await wait(20);
    expect(calls).toEqual([]);

    await manager.refreshSource(query('miami'), 'zillow');
    await wait(20);
    expect(calls).toEqual(['put miami']);
  });
});
