// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { redfinCollector } from '@/collectors/redfin';
import { resultPage } from '@/collectors/testing/redfinFixtures';
import { redfinPageUrl, redfinViewport } from '@/collectors/redfin/extract';
import { squareAround } from '@/domain/geo/geometry';
import type { CheckpointStore, CollectionCheckpoint, PageDriver, PageRequest, SourceCollector } from '@/collectors/core/types';
import { sourceById } from '@/config/sources';
import type { SourceQuery } from '@/domain/sources/models';
import { SourceManager } from '@/services/sources/sourceManager';
import { CollectionCoordinator } from './coordinator';

const query = (zip: string): SourceQuery => ({ locationKey: `us-zip-${zip}`, locationId: `us-zip-${zip}`, radius: null, countryCode: 'US', admin1Code: null, label: zip });
const doc = (html: string) => new DOMParser().parseFromString(html, 'text/html');

function memoryStore(initial: CollectionCheckpoint[] = []) {
  const map = new Map(initial.map((c) => [c.id, c]));
  const store: CheckpointStore = {
    load: async (id) => (map.has(id) ? structuredClone(map.get(id)) : undefined),
    save: async (c) => void map.set(c.id, structuredClone(c)),
    remove: async (id) => void map.delete(id),
  };
  return { map, store };
}

/** Serves Redfin-style pages; page HTML can be swapped between calls, and `hold` pauses a capture until released. */
function pages(html: Record<number, string>) {
  const requests: PageRequest[] = [];
  let hold: Promise<void> | null = null;
  const createDriver = (): PageDriver => ({
    async capture(request) {
      requests.push(request);
      if (hold) await hold;
      if (!(request.page in html)) throw new Error(`Page ${request.page} failed to load.`);
      return { url: request.url, documents: [doc(html[request.page])] };
    },
    async close() {},
  });
  return { html, requests, createDriver, setHold: (promise: Promise<void> | null) => { hold = promise; } };
}

function setup(html: Record<number, string>, checkpoints: CollectionCheckpoint[] = []) {
  const served = pages(html);
  const { map, store } = memoryStore(checkpoints);
  const coordinator = new CollectionCoordinator({
    collectors: { redfin: redfinCollector as SourceCollector<unknown>, zillow: { ...redfinCollector, sourceId: 'zillow', name: 'Zillow' } as SourceCollector<unknown> },
    createDriver: served.createDriver,
    session: { delayMs: 0, retryDelayMs: 0 },
  });
  coordinator.hydrate(store, checkpoints);
  const manager = new SourceManager({ adapters: [coordinator.adapter(sourceById('zillow')!), coordinator.adapter(sourceById('redfin')!)] });
  return { coordinator, manager, served, map };
}

describe('collection coordinator', () => {
  it('runs one collection at a time and stores complete results through the source manager', async () => {
    const { coordinator, manager, served } = setup({ 1: resultPage({ homeId: '1', zipcode: '02108' }) });
    let release!: () => void;
    served.setHold(new Promise((resolve) => { release = resolve; }));
    const all = manager.refreshAll(query('02108'));
    await new Promise((r) => setTimeout(r, 0));
    const active = coordinator.getSnapshot().active;
    expect(Object.values(active).map((p) => [p.sourceId, p.phase]).sort()).toEqual([['redfin', 'queued'], ['zillow', 'opening']]);
    served.setHold(null);
    release();
    await all;
    expect(served.requests.map((r) => r.sourceId)).toEqual(['zillow', 'redfin']);
    expect(coordinator.getSnapshot().active).toEqual({});
    const location = manager.getSnapshot().locations['us-zip-02108'];
    expect(location.sources.redfin).toMatchObject({ status: 'success', records: [expect.objectContaining({ sourceListingId: '1' })] });
  });

  it('lists an interrupted collection, resumes it from its checkpoint, and keeps earlier results until it completes', async () => {
    const { coordinator, manager, served, map } = setup({ 1: resultPage({ homeId: '1', nextPage: 2, zipcode: '02108' }) });
    await manager.refreshSource(query('02108'), 'redfin');
    const id = 'us-zip-02108::redfin';
    expect(manager.getSnapshot().locations['us-zip-02108'].sources.redfin).toMatchObject({ status: 'error', error: expect.stringContaining('Page 2 failed') });
    expect(coordinator.getSnapshot().interrupted[id]).toMatchObject({ pagesRead: 1, nextPage: 2, homesFound: 1, lastPage: 2 });

    served.html[2] = resultPage({ homeId: '2', zipcode: '02108' });
    await manager.refreshSource(query('02108'), 'redfin', { resume: true });
    expect(served.requests.at(-1)).toMatchObject({ page: 2, navigation: 'direct' });
    expect(manager.getSnapshot().locations['us-zip-02108'].sources.redfin.records.map((r) => r.sourceListingId).sort()).toEqual(['1', '2']);
    expect(coordinator.getSnapshot().interrupted).toEqual({});
    expect(map.size).toBe(0);
  });

  it('searches the square chosen for the location, and remembers it when interrupted', async () => {
    const { coordinator, manager, served } = setup({ 1: resultPage({ homeId: '1', nextPage: 2, zipcode: '02108' }) });
    const square = { ...query('02108'), locationKey: 'us-zip-02108|2km', radius: { value: 2, unit: 'km' as const }, center: { lat: 42.357, lng: -71.064 } };
    await manager.refreshSource(square, 'redfin');
    expect(served.requests[0].url).toBe(redfinPageUrl('02108', 1, squareAround(square.center, 2)));
    expect(served.requests[0].url).toBe('https://www.redfin.com/zipcode/02108/filter/viewport=42.36604:42.34796:-71.05184:-71.07616');
    expect(served.requests[1].url).toMatch(/\/filter\/viewport=.+\/page-2$/);
    expect(coordinator.getSnapshot().interrupted['us-zip-02108|2km::redfin'].squareKm).toBe(2);
  });

  it('restores interrupted collections after a reload and can discard them', async () => {
    const checkpoint: CollectionCheckpoint = { id: 'us-zip-02108::zillow', sessionId: 'old', sourceId: 'zillow', query: query('02108'), target: { zipcode: '02108' },
      nextPage: 3, pagesRead: [{ page: 1, url: 'u1', homes: 40 }, { page: 2, url: 'u2', homes: 40 }], lastPage: 5, homes: [], fingerprints: [], startedAt: 't', updatedAt: 't', error: null };
    const { coordinator, map } = setup({}, [checkpoint]);
    expect(coordinator.getSnapshot().interrupted[checkpoint.id]).toMatchObject({ pagesRead: 2, nextPage: 3, lastPage: 5 });
    await coordinator.discard(checkpoint.id);
    expect(coordinator.getSnapshot().interrupted).toEqual({});
    expect(map.size).toBe(0);
  });

  it('routes pause and verification controls to the running session', async () => {
    const { coordinator, manager, served } = setup({ 1: resultPage({ homeId: '1', nextPage: 2, zipcode: '02108' }), 2: '<div id="px-captcha">Press &amp; Hold</div>' });
    const run = manager.refreshSource(query('02108'), 'redfin');
    const id = 'us-zip-02108::redfin';
    await new Promise((r) => setTimeout(r, 20));
    expect(coordinator.getSnapshot().active[id].phase).toBe('verification');
    served.html[2] = resultPage({ homeId: '2', zipcode: '02108' });
    // A pause requested during verification applies before the page is read again.
    coordinator.pause(id);
    coordinator.confirmVerification(id);
    await new Promise((r) => setTimeout(r, 20));
    expect(coordinator.getSnapshot().active[id]).toMatchObject({ phase: 'paused', pagesRead: 1 });
    coordinator.resume(id);
    await run;
    expect(served.requests.map((r) => r.navigation)).toEqual(['initial', 'next', 'reread']);
    expect(manager.getSnapshot().locations['us-zip-02108'].sources.redfin.records).toHaveLength(2);
  });

  it('needs a position, city and province for a Canadian search before opening a browser', async () => {
    const { manager, served } = setup({});
    const canada = { ...query('x'), locationKey: 'ca-postal-n6a3k7', locationId: 'ca-postal-n6a3k7', countryCode: 'CA' as const, radius: { value: 2, unit: 'km' as const } };
    await manager.refreshSource(canada, 'redfin');
    expect(manager.getSnapshot().locations['ca-postal-n6a3k7'].sources.redfin.error).toMatch('position');
    await manager.refreshSource({ ...canada, center: { lat: 42.98, lng: -81.25 } }, 'redfin');
    expect(manager.getSnapshot().locations['ca-postal-n6a3k7'].sources.redfin.error).toMatch('city and province');
    expect(served.requests).toEqual([]);
  });

  it('searches Redfin Canada as a square inside the city', async () => {
    const { manager, served } = setup({});
    const canada = { ...query('x'), locationKey: 'ca-postal-n6a3k7|3km', locationId: 'ca-postal-n6a3k7', countryCode: 'CA' as const, admin1Code: 'ON', city: 'London',
      radius: { value: 3, unit: 'km' as const }, center: { lat: 42.97866, lng: -81.21474 } };
    await manager.refreshSource(canada, 'redfin');
    expect(served.requests[0].url).toBe(`https://www.redfin.ca/on/london/filter/${redfinViewport(squareAround(canada.center, 3))}`);
  });
});
