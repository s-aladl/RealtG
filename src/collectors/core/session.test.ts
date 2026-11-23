// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SourceQuery } from '@/domain/sources/models';
import { redfinCollector } from '../redfin';
import { redfinPageUrl, reportedRedfinTotal } from '../redfin/extract';
import { resultPage } from '../testing/redfinFixtures';
import { CollectionSession } from './session';
import { PermanentPageError, type CheckpointStore, type CollectionCheckpoint, type CollectionPhase, type PageDriver, type PageRequest } from './types';

const query: SourceQuery = { locationKey: 'us-zip-01234', locationId: 'us-zip-01234', radius: null, countryCode: 'US', admin1Code: null, label: '01234' };
const doc = (html: string) => new DOMParser().parseFromString(html, 'text/html');

function memoryStore() {
  const map = new Map<string, CollectionCheckpoint>();
  const store: CheckpointStore = {
    load: async (id) => (map.has(id) ? structuredClone(map.get(id)) : undefined),
    save: async (checkpoint) => void map.set(checkpoint.id, structuredClone(checkpoint)),
    remove: async (id) => void map.delete(id),
  };
  return { map, store };
}

/** A driver that serves HTML per page number; a function may vary the answer per call. */
function scriptedDriver(pages: Record<number, string | ((request: PageRequest) => string)>, urlFor = (r: PageRequest) => r.url) {
  const requests: PageRequest[] = [];
  const driver: PageDriver & { closed: number } = {
    closed: 0,
    async capture(request) {
      requests.push(request);
      const page = pages[request.page];
      if (page === undefined) throw new Error(`No page ${request.page}`);
      return { url: urlFor(request), documents: [doc(typeof page === 'function' ? page(request) : page)] };
    },
    async close() { this.closed++; },
  };
  return { driver, requests };
}

const session = (driver: PageDriver, store: CheckpointStore, resume = false, delayMs = 0) =>
  new CollectionSession({ collector: redfinCollector, driver, checkpoints: store, query, target: { zipcode: '01234' }, resume, options: { delayMs, retryDelayMs: 0, createId: () => crypto.randomUUID() } });

afterEach(() => { vi.useRealTimers(); });

describe('collection session', () => {
  it('reads every page, including pages hidden behind "1 2 … 5" pagination, and returns deduplicated records', async () => {
    const pages = Object.fromEntries([1, 2, 3, 4, 5].map((n) => [n, resultPage({ homeId: String(n), nextPage: n === 1 ? 5 : null }) + (n === 2 ? resultPage({ homeId: '1' }) : '')]));
    const { driver, requests } = scriptedDriver(pages);
    const { map, store } = memoryStore();
    const run = session(driver, store);
    const records = await run.run(new AbortController().signal);
    expect(records.map((r) => r.sourceListingId).sort()).toEqual(['1', '2', '3', '4', '5']);
    expect(requests.map((r) => [r.page, r.navigation])).toEqual([[1, 'initial'], [2, 'next'], [3, 'next'], [4, 'next'], [5, 'next']]);
    expect(requests[1].url).toBe(redfinPageUrl('01234', 2));
    expect(run.progress).toMatchObject({ phase: 'completed', pagesRead: 5, lastPage: 5, homesFound: 5 });
    expect(map.size).toBe(0);
    expect(driver.closed).toBeGreaterThan(0);
  });

  it('keeps only the homes Redfin reports, dropping its nearby/recommended padding', async () => {
    const nearby = ['91', '92', '93'].map((id) => `<div class="bp-Homecard"><a href="/MA/Test/9-Near-St-01234/home/${id}">9 Near St</a><span class="bp-Homecard__Price--value">$1</span></div>`).join('');
    const rows = (ids: string[]) => ids.map((homeId) => resultPage({ homeId })).join('');
    // "4 homes" in the summary: 4 real rows, then 3 nearby cards.
    const one = scriptedDriver({ 1: `<div class="homes summary">4 homes</div>${rows(['1', '2', '3', '4'])}${nearby}` });
    expect((await session(one.driver, memoryStore().store).run(new AbortController().signal)).map((r) => r.sourceListingId).sort()).toEqual(['1', '2', '3', '4']);
    // "Showing … of 3 homes" across two pages: page 2 adds one real home; no page 3 is read.
    const two = scriptedDriver({
      1: `<p>Showing 1-2 of 3 homes</p>${resultPage({ homeId: '1', nextPage: 3 })}${rows(['2'])}`,
      2: `<p>Viewing page 2 of 3 (3 homes)</p>${rows(['3'])}${nearby}`,
    });
    const records = await session(two.driver, memoryStore().store).run(new AbortController().signal);
    expect(records.map((r) => r.sourceListingId).sort()).toEqual(['1', '2', '3']);
    expect(two.requests.map((r) => r.page)).toEqual([1, 2]);
    expect(reportedRedfinTotal([doc('<p>No count here</p>')])).toBeNull();
  });

  it('counts down between pages and can pause and resume', async () => {
    vi.useFakeTimers();
    const { driver, requests } = scriptedDriver({ 1: resultPage({ homeId: '1', nextPage: 2 }), 2: resultPage({ homeId: '2' }) });
    const run = session(driver, memoryStore().store, false, 3000);
    const phases: string[] = [];
    run.subscribe((p) => phases.push(p.phase === 'countdown' ? `countdown ${p.secondsUntilNextPage}` : p.phase));
    const done = run.run(new AbortController().signal);
    await vi.advanceTimersByTimeAsync(0);
    expect(run.progress).toMatchObject({ phase: 'countdown', secondsUntilNextPage: 3, pagesRead: 1 });
    run.pause();
    expect(run.progress.phase).toBe('paused');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(requests).toHaveLength(1);
    run.resume();
    await vi.advanceTimersByTimeAsync(3000);
    await done;
    expect(requests).toHaveLength(2);
    expect(phases).toContain('countdown 3');
    expect(phases).toContain('countdown 1');
    expect(phases).toContain('paused');
    expect(run.progress.phase).toBe('completed');
  });

  it('uses the collector\'s own page delay, e.g. 5 s for Zillow', async () => {
    vi.useFakeTimers();
    const { driver, requests } = scriptedDriver({ 1: resultPage({ homeId: '1', nextPage: 2 }), 2: resultPage({ homeId: '2' }) });
    const run = new CollectionSession({ collector: { ...redfinCollector, pageDelayMs: 5000 }, driver, checkpoints: memoryStore().store, query, target: { zipcode: '01234' }, resume: false });
    const done = run.run(new AbortController().signal);
    await vi.advanceTimersByTimeAsync(0);
    expect(run.progress.secondsUntilNextPage).toBe(5);
    await vi.advanceTimersByTimeAsync(4999);
    expect(requests).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await done;
    expect(requests).toHaveLength(2);
  });

  it('finishes the page being read before pausing', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const { driver } = scriptedDriver({ 1: resultPage({ homeId: '1', nextPage: 2 }), 2: resultPage({ homeId: '2' }) });
    const slow: PageDriver = { capture: async (r, s) => { if (r.page === 1) await gate; return driver.capture(r, s); }, close: () => driver.close() };
    const run = session(slow, memoryStore().store);
    const done = run.run(new AbortController().signal);
    await new Promise((r) => setTimeout(r, 0));
    run.pause();
    expect(run.progress).toMatchObject({ phase: 'opening', pauseRequested: true });
    release();
    await vi.waitFor(() => expect(run.progress.phase).toBe('paused'));
    expect(run.progress.pagesRead).toBe(1);
    run.resume();
    await expect(done).resolves.toHaveLength(2);
  });

  it('waits on a verification page, then reads the same page again without navigating', async () => {
    let verified = false;
    const { driver, requests } = scriptedDriver({
      1: resultPage({ homeId: '1', nextPage: 2 }),
      2: () => (verified ? resultPage({ homeId: '2' }) : '<html><body><div id="px-captcha"></div>Press &amp; Hold</body></html>'),
    });
    const run = session(driver, memoryStore().store);
    const done = run.run(new AbortController().signal);
    await vi.waitFor(() => expect(run.progress.phase).toBe('verification'));
    expect(run.progress.page).toBe(2);
    verified = true;
    run.confirmVerification();
    await expect(done).resolves.toHaveLength(2);
    expect(requests.map((r) => r.navigation)).toEqual(['initial', 'next', 'reread']);
  });

  it('keeps a checkpoint when a page fails and resumes from the next page', async () => {
    const { map, store } = memoryStore();
    const first = scriptedDriver({ 1: resultPage({ homeId: '1', nextPage: 3 }), 2: '<html><body>Something unexpected</body></html>' });
    await expect(session(first.driver, store).run(new AbortController().signal)).rejects.toThrow('No recognisable listings on Redfin page 2');
    const [checkpoint] = map.values();
    expect(checkpoint).toMatchObject({ nextPage: 2, lastPage: 3, error: expect.stringContaining('page 2') });
    expect(checkpoint.homes).toHaveLength(1);

    const second = scriptedDriver({ 2: resultPage({ homeId: '2', nextPage: 3 }), 3: resultPage({ homeId: '3' }) });
    const resumed = session(second.driver, store, true);
    const records = await resumed.run(new AbortController().signal);
    expect(records.map((r) => r.sourceListingId).sort()).toEqual(['1', '2', '3']);
    expect(second.requests.map((r) => [r.page, r.navigation])).toEqual([[2, 'direct'], [3, 'next']]);
    expect(resumed.progress.resumedFromPage).toBe(2);
    expect(map.size).toBe(0);
  });

  it('tries a failed page once more after a cool-down, but not a permanent failure', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const flaky: PageDriver = {
      async capture(request) {
        calls++;
        if (calls === 1) throw new Error('connection reset');
        return { url: request.url, documents: [doc(resultPage({ homeId: '1' }))] };
      },
      async close() {},
    };
    const run = new CollectionSession({ collector: redfinCollector, driver: flaky, checkpoints: memoryStore().store, query, target: { zipcode: '01234' }, resume: false,
      options: { delayMs: 0, retryDelayMs: 30_000 } });
    const done = run.run(new AbortController().signal);
    await vi.advanceTimersByTimeAsync(0);
    expect(run.progress).toMatchObject({ phase: 'countdown', retrying: true, secondsUntilNextPage: 30, page: 1 });
    await vi.advanceTimersByTimeAsync(30_000);
    await expect(done).resolves.toHaveLength(1);
    expect(calls).toBe(2);
    expect(run.progress.retrying).toBe(false);

    let permanentCalls = 0;
    const missing: PageDriver = { async capture() { permanentCalls++; throw new PermanentPageError('no such city page'); }, async close() {} };
    const failing = new CollectionSession({ collector: redfinCollector, driver: missing, checkpoints: memoryStore().store, query, target: { zipcode: '01234' }, resume: false,
      options: { delayMs: 0, retryDelayMs: 30_000 } });
    await expect(failing.run(new AbortController().signal)).rejects.toThrow('no such city page');
    expect(permanentCalls).toBe(1);
  });

  it('starts over when not resuming, and leaves no checkpoint when nothing was read', async () => {
    const { map, store } = memoryStore();
    const failing = scriptedDriver({});
    await expect(session(failing.driver, store).run(new AbortController().signal)).rejects.toThrow('No page 1');
    expect(map.size).toBe(0);
  });

  it('stops on a repeated page or an unexpected destination', async () => {
    const repeated = scriptedDriver({ 1: resultPage({ homeId: '1', nextPage: 2 }), 2: resultPage({ homeId: '1' }) });
    await expect(session(repeated.driver, memoryStore().store).run(new AbortController().signal)).rejects.toThrow('repeated');
    const redirected = scriptedDriver({ 1: resultPage({ homeId: '1' }) }, () => 'https://www.redfin.com/login');
    await expect(session(redirected.driver, memoryStore().store).run(new AbortController().signal)).rejects.toThrow('unexpected page');
  });

  it('cancels on abort without overwriting a newer session and closes the driver', async () => {
    vi.useFakeTimers();
    const { map, store } = memoryStore();
    const { driver } = scriptedDriver({ 1: resultPage({ homeId: '1', nextPage: 2 }), 2: resultPage({ homeId: '2' }) });
    const controller = new AbortController();
    const run = session(driver, store, false, 5000);
    const phases: CollectionPhase[] = [];
    run.subscribe((p) => phases.push(p.phase));
    const done = run.run(controller.signal);
    const rejected = expect(done).rejects.toThrow('cancelled');
    await vi.advanceTimersByTimeAsync(0);
    controller.abort();
    await rejected;
    expect(run.progress.phase).toBe('cancelled');
    expect(driver.closed).toBeGreaterThan(0);
    // The checkpoint of the page already read stays available for a resume.
    expect([...map.values()][0].pagesRead).toHaveLength(1);
  });
});
