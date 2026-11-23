/**
 * The page-by-page collection loop, independent of how pages are obtained.
 *
 *   for each results page:
 *     wait out the countdown (pausable) → open the page through the driver →
 *     extract homes → on a verification page, wait for the person to finish
 *     it and read the page again → save a checkpoint → next page
 *
 * A checkpoint is saved after every page, so a collection stopped by an error,
 * a closed browser window or a reload can resume where it stopped. Homes only
 * become listing records once every page has been read: partial results never
 * replace a location's previous complete results.
 */
import type { SourceListingRecord, SourceQuery } from '@/domain/sources/models';
import {
  checkpointId,
  type CheckpointStore,
  type CollectionCheckpoint,
  type CollectionPhase,
  type CollectionProgress,
  type CollectionTarget,
  type PageDriver,
  type PageNavigation,
  PermanentPageError,
  type SourceCollector,
} from './types';

export interface SessionOptions {
  /** Pause before each following page, like a person reading results (default: the collector's, else 8 s). */
  delayMs?: number;
  /** Pages read per run before stopping (default 100). */
  maxPages?: number;
  /** Cool-down before trying a failed page once more (default 30 s); sites often recover from brief limits. */
  retryDelayMs?: number;
  now?: () => Date;
  createId?: () => string;
}

export interface SessionConfig<Home> {
  collector: SourceCollector<Home>;
  driver: PageDriver;
  checkpoints: CheckpointStore;
  query: SourceQuery;
  target: CollectionTarget;
  /** Continue from a stored checkpoint for this location and source, if one matches. */
  resume: boolean;
  options?: SessionOptions;
}

const TERMINAL: CollectionPhase[] = ['completed', 'failed', 'cancelled'];

export class CollectionCancelledError extends Error {
  constructor() {
    super('Search cancelled.');
    this.name = 'AbortError';
  }
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new CollectionCancelledError()); return; }
    const abort = () => { clearTimeout(timer); reject(new CollectionCancelledError()); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
    signal.addEventListener('abort', abort, { once: true });
  });
}

function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new CollectionCancelledError());
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new CollectionCancelledError());
    signal.addEventListener('abort', abort, { once: true });
    promise.then(
      (value) => { signal.removeEventListener('abort', abort); resolve(value); },
      (error: unknown) => { signal.removeEventListener('abort', abort); reject(error); },
    );
  });
}

export class CollectionSession<Home> {
  private state: CollectionProgress;
  private readonly listeners = new Set<(progress: CollectionProgress) => void>();
  private resumeWaiters: (() => void)[] = [];
  private verified: (() => void) | null = null;
  private readonly delayMs: number;
  private readonly maxPages: number;
  private readonly retryDelayMs: number;
  private readonly now: () => Date;
  private readonly config: SessionConfig<Home>;

  constructor(config: SessionConfig<Home>) {
    this.config = config;
    this.delayMs = config.options?.delayMs ?? config.collector.pageDelayMs ?? 8000;
    this.maxPages = config.options?.maxPages ?? config.collector.maxPagesPerRun ?? 100;
    this.retryDelayMs = config.options?.retryDelayMs ?? 30_000;
    this.now = config.options?.now ?? (() => new Date());
    const createId = config.options?.createId ?? (() => crypto.randomUUID());
    this.state = {
      sessionId: createId(), sourceId: config.collector.sourceId, locationKey: config.query.locationKey, phase: 'queued',
      page: 1, pagesRead: 0, lastPage: null, homesFound: 0, secondsUntilNextPage: null, retrying: false, pauseRequested: false,
      resumedFromPage: null, error: null, startedAt: this.now().toISOString(),
    };
  }

  get progress(): CollectionProgress {
    return this.state;
  }

  /** The checkpoint id: one per location and source. */
  get id(): string {
    return checkpointId(this.config.query.locationKey, this.config.collector.sourceId);
  }

  subscribe(listener: (progress: CollectionProgress) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /** Stops before the next page opens; a page already being read is finished first. */
  pause() {
    if (TERMINAL.includes(this.state.phase) || this.state.pauseRequested) return;
    const idle = this.state.phase === 'countdown' || this.state.phase === 'queued';
    this.update({ pauseRequested: true, ...(idle ? { phase: 'paused' as const, secondsUntilNextPage: null } : {}) });
  }

  resume() {
    if (!this.state.pauseRequested) return;
    this.update({ pauseRequested: false });
    const waiters = this.resumeWaiters;
    this.resumeWaiters = [];
    waiters.forEach((wake) => wake());
  }

  /** Called once the person has completed the site's verification in the browser. */
  confirmVerification() {
    this.verified?.();
  }

  async run(signal: AbortSignal): Promise<SourceListingRecord[]> {
    const { collector, driver } = this.config;
    try {
      // A pause requested while waiting for the browser applies before the first page.
      await this.gate(signal);
      const checkpoint = await this.startingCheckpoint();
      const target = checkpoint.target;
      const homes = new Map<string, Home>((checkpoint.homes as Home[]).map((home) => [collector.homeKey(home), home]));
      const fingerprints = new Set(checkpoint.fingerprints);
      let navigation: PageNavigation = checkpoint.pagesRead.length ? 'direct' : 'initial';
      let pagesThisRun = 0;
      let countdown = false;
      let retriedPage: number | null = null;
      this.update({
        page: checkpoint.nextPage, pagesRead: checkpoint.pagesRead.length, lastPage: checkpoint.lastPage, homesFound: homes.size,
        resumedFromPage: checkpoint.pagesRead.length ? checkpoint.nextPage : null,
      });
      await this.save(checkpoint, signal);

      for (;;) {
        const page = checkpoint.nextPage;
        if (countdown) await this.countdown(signal, this.delayMs);
        await this.gate(signal);
        this.update({ phase: 'opening', page, secondsUntilNextPage: null });
        const url = collector.pageUrl(target, page);
        let captured: Awaited<ReturnType<PageDriver['capture']>>;
        let extraction: ReturnType<SourceCollector<Home>['extract']>;
        try {
          captured = await untilAborted(driver.capture({ sourceId: collector.sourceId, url, page, navigation }, signal), signal);
          this.update({ phase: 'reading' });
          extraction = collector.extract(captured, { target, page, observedAt: this.now().toISOString() });
          if (extraction.outcome === 'unrecognized') {
            const http = captured.httpStatus && captured.httpStatus >= 400 ? ` (HTTP ${captured.httpStatus})` : '';
            throw new Error(`No recognisable listings on ${collector.name} page ${page}${http}. The site may be showing a block page, or its layout changed.`);
          }
        } catch (error) {
          // Error pages and dropped connections are often brief limits: cool down and try the page once more.
          if (signal.aborted || error instanceof CollectionCancelledError || error instanceof PermanentPageError || retriedPage === page) throw error;
          retriedPage = page;
          await this.countdown(signal, this.retryDelayMs, true);
          navigation = 'direct';
          countdown = false;
          continue;
        }

        if (extraction.outcome === 'verification') {
          await this.waitForVerification(signal);
          navigation = 'reread';
          countdown = false;
          continue;
        }
        if (!collector.isExpectedDestination(captured.url, target, page)) {
          throw new Error(`${collector.name} opened an unexpected page (${captured.url}) instead of results page ${page}.`);
        }
        const keys = extraction.homes.map((home) => collector.homeKey(home)).sort();
        const fingerprint = extraction.signature ?? keys.join('|');
        if (fingerprint && fingerprints.has(fingerprint)) throw new Error(`${collector.name} repeated an earlier results page (page ${page}).`);
        fingerprints.add(fingerprint);
        for (const home of extraction.homes) {
          const key = collector.homeKey(home);
          const existing = homes.get(key);
          homes.set(key, existing ? collector.mergeHomes(existing, home) : home);
        }
        // Keep only as many homes as the site says the search has: the rest are its padding
        // ("nearby" or recommended homes), which come after the real results.
        const total = extraction.totalResults ?? checkpoint.totalResults ?? null;
        if (total != null) {
          checkpoint.totalResults = total;
          for (const key of [...homes.keys()].slice(total)) homes.delete(key);
        }
        pagesThisRun++;

        const lastPage = Math.max(checkpoint.lastPage ?? 0, extraction.lastPage ?? 0, page);
        const more = (extraction.hasNextPage || page < lastPage) && (total == null || homes.size < total);
        checkpoint.pagesRead = [...checkpoint.pagesRead, { page, url: captured.url, homes: extraction.homes.length }];
        checkpoint.lastPage = lastPage;
        checkpoint.homes = [...homes.values()];
        checkpoint.fingerprints = [...fingerprints];
        checkpoint.nextPage = page + 1;
        await this.save(checkpoint, signal);
        this.update({ pagesRead: checkpoint.pagesRead.length, lastPage, homesFound: homes.size, page: more ? page + 1 : page });

        if (!more) break;
        if (pagesThisRun >= this.maxPages) throw new Error(`Stopped after ${pagesThisRun} pages. Resume to continue from page ${page + 1}.`);
        navigation = 'next';
        countdown = true;
      }

      const records = collector.toRecords([...homes.values()], this.now().toISOString());
      await this.removeOwnCheckpoint();
      this.update({ phase: 'completed', secondsUntilNextPage: null, pauseRequested: false });
      return records;
    } catch (error) {
      if (signal.aborted || error instanceof CollectionCancelledError) {
        this.update({ phase: 'cancelled', secondsUntilNextPage: null });
        throw new CollectionCancelledError();
      }
      const message = error instanceof Error ? error.message : `The ${collector.name} collection failed.`;
      this.update({ phase: 'failed', error: message, secondsUntilNextPage: null });
      await this.recordFailure(message).catch(() => undefined);
      throw new Error(message, { cause: error });
    } finally {
      this.verified = null;
      await driver.close().catch(() => undefined);
    }
  }

  private async startingCheckpoint(): Promise<CollectionCheckpoint> {
    const { collector, checkpoints, query, target, resume } = this.config;
    const stored = resume ? await checkpoints.load(this.id) : undefined;
    const now = this.now().toISOString();
    // Resume only the same search area: same ZIP, same square.
    const sameArea = stored && (stored.target.zipcode ?? null) === (target.zipcode ?? null)
      && JSON.stringify(stored.target.bounds ?? null) === JSON.stringify(target.bounds ?? null);
    if (stored && stored.sourceId === collector.sourceId && sameArea && stored.pagesRead.length) {
      return { ...stored, sessionId: this.state.sessionId, query, error: null };
    }
    return {
      id: this.id, sessionId: this.state.sessionId, sourceId: collector.sourceId, query, target, nextPage: 1, pagesRead: [], lastPage: null,
      homes: [], fingerprints: [], startedAt: now, updatedAt: now, error: null,
    };
  }

  private async save(checkpoint: CollectionCheckpoint, signal: AbortSignal) {
    // A superseded or cancelled session must not overwrite a newer session's progress.
    if (signal.aborted) throw new CollectionCancelledError();
    await this.config.checkpoints.save({ ...checkpoint, updatedAt: this.now().toISOString() });
  }

  private async removeOwnCheckpoint() {
    const stored = await this.config.checkpoints.load(this.id);
    if (!stored || stored.sessionId === this.state.sessionId) await this.config.checkpoints.remove(this.id);
  }

  /** Keeps the progress of a failed run so it can resume; a run that read nothing leaves nothing behind. */
  private async recordFailure(message: string) {
    const stored = await this.config.checkpoints.load(this.id);
    if (!stored || stored.sessionId !== this.state.sessionId) return;
    if (!stored.pagesRead.length) { await this.config.checkpoints.remove(this.id); return; }
    await this.config.checkpoints.save({ ...stored, error: message, updatedAt: this.now().toISOString() });
  }

  private async countdown(signal: AbortSignal, durationMs: number, retrying = false) {
    let remaining = durationMs;
    while (remaining > 0) {
      await this.gate(signal);
      this.update({ phase: 'countdown', secondsUntilNextPage: Math.ceil(remaining / 1000), retrying });
      const step = Math.min(1000, remaining);
      await sleep(step, signal);
      remaining -= step;
    }
    if (retrying) this.update({ retrying: false });
  }

  /** Waits while a pause is in effect. */
  private async gate(signal: AbortSignal) {
    while (this.state.pauseRequested) {
      this.update({ phase: 'paused', secondsUntilNextPage: null });
      await untilAborted(new Promise<void>((resolve) => this.resumeWaiters.push(resolve)), signal);
    }
  }

  private async waitForVerification(signal: AbortSignal) {
    this.update({ phase: 'verification', secondsUntilNextPage: null });
    await untilAborted(new Promise<void>((resolve) => { this.verified = resolve; }), signal);
    this.verified = null;
  }

  private update(patch: Partial<CollectionProgress>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener(this.state));
  }
}
