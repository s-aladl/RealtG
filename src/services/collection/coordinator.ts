/**
 * Runs collections for the source manager and exposes them to the UI.
 *
 * - Turns each collector into a `SourceAdapter`, so the source manager keeps
 *   owning results while collection details stay here.
 * - Queues sessions (by default one at a time: one browser window).
 * - Publishes live progress and the controls (pause, resume, verification).
 * - Lists interrupted collections from stored checkpoints so they can resume
 *   after an error, a closed browser, or a reload.
 */
import { CollectionSession, type SessionOptions } from '@/collectors/core/session';
import type { CheckpointStore, CollectionCheckpoint, CollectionProgress, CollectionTarget, PageDriver, SourceCollector } from '@/collectors/core/types';
import { squareAround, toKilometres } from '@/domain/geo/geometry';
import { detectPostalCode, postalCodeFromLocationId } from '@/domain/geo/postal';
import type { HousingDataSource, SourceId, SourceQuery } from '@/domain/sources/models';
import type { SourceAdapter } from '@/services/sources/sourceManager';

/** A collection that stopped before reading every page; its checkpoint can resume it. */
export interface InterruptedCollection {
  id: string;
  /** Side length of the square searched, when the collection was a square search. */
  squareKm: number | null;
  sourceId: SourceId;
  locationKey: string;
  pagesRead: number;
  nextPage: number;
  lastPage: number | null;
  homesFound: number;
  updatedAt: string;
  error: string | null;
}

export interface CoordinatorSnapshot {
  /** Running collections by checkpoint id (`locationKey::sourceId`). */
  active: Readonly<Record<string, CollectionProgress>>;
  interrupted: Readonly<Record<string, InterruptedCollection>>;
}

export interface CoordinatorOptions {
  collectors: Record<SourceId, SourceCollector<unknown>>;
  createDriver: (sourceId: SourceId) => PageDriver;
  /** Sessions allowed to run at once; the rest wait their turn. */
  maxConcurrent?: number;
  session?: SessionOptions;
}

const summarize = (checkpoint: CollectionCheckpoint): InterruptedCollection => ({
  id: checkpoint.id, squareKm: checkpoint.target.squareKm ?? null, sourceId: checkpoint.sourceId, locationKey: checkpoint.query.locationKey, pagesRead: checkpoint.pagesRead.length,
  nextPage: checkpoint.nextPage, lastPage: checkpoint.lastPage, homesFound: checkpoint.homes.length, updatedAt: checkpoint.updatedAt, error: checkpoint.error,
});

/**
 * The area every source searches for a location: a ZIP code's own area, or a
 * square of the chosen size centred on the ZIP or address. All sources get the
 * same square, so the unified list describes one area.
 */
export function collectionTarget(query: SourceQuery, sourceName: string): CollectionTarget {
  if (query.countryCode === 'CA') {
    // Canadian addresses and postal codes: a square inside the location's city (Redfin Canada).
    const squareKm = query.radius ? toKilometres(query.radius) : null;
    if (!squareKm || !query.center) throw new Error(`The position of ${query.label} is unknown, so a square cannot be centred on it. Try the search again later.`);
    if (!query.admin1Code || !query.city) throw new Error(`${sourceName} needs the city and province of ${query.label}, and the address search did not return them.`);
    return { country: 'CA', zipcode: null, region: query.admin1Code, city: query.city, squareKm, bounds: squareAround(query.center, squareKm) };
  }
  if (query.countryCode !== 'US') throw new Error(`${sourceName} search supports US and Canadian locations.`);
  const fromQuery = query.postalCode ? detectPostalCode(query.postalCode) : null;
  const code = fromQuery ?? postalCodeFromLocationId(query.locationId);
  const zipcode = code?.countryCode === 'US' ? code.normalized : null;
  const squareKm = query.radius ? toKilometres(query.radius) : null;
  if (!squareKm) {
    if (!zipcode) throw new Error('Choose a search size: an address has no area of its own.');
    return { country: 'US', zipcode };
  }
  if (!query.center) throw new Error(`The position of ${query.label} is unknown, so a ${squareKm} km square cannot be centred on it. Search the whole ZIP code instead, or try again later.`);
  return { country: 'US', zipcode, squareKm, bounds: squareAround(query.center, squareKm) };
}

const UNSET_STORE: CheckpointStore = {
  load: async () => undefined,
  save: async () => { throw new Error('Collection storage is not ready yet.'); },
  remove: async () => undefined,
};

export class CollectionCoordinator {
  private snapshot: CoordinatorSnapshot = { active: {}, interrupted: {} };
  private readonly sessions = new Map<string, CollectionSession<unknown>>();
  private readonly listeners = new Set<() => void>();
  private store: CheckpointStore = UNSET_STORE;
  private running = 0;
  private readonly queue: (() => void)[] = [];
  private readonly options: CoordinatorOptions;

  constructor(options: CoordinatorOptions) {
    this.options = options;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  getSnapshot = (): CoordinatorSnapshot => this.snapshot;

  /** Connects checkpoint storage and lists the collections that were interrupted earlier. */
  hydrate(store: CheckpointStore, checkpoints: CollectionCheckpoint[]) {
    this.store = store;
    const interrupted = Object.fromEntries(checkpoints.filter((c) => c.pagesRead?.length && !this.sessions.has(c.id)).map((c) => [c.id, summarize(c)]));
    this.commit({ ...this.snapshot, interrupted });
  }

  /** A `SourceAdapter` that collects the source page by page. */
  adapter(source: HousingDataSource): SourceAdapter {
    const collector = this.options.collectors[source.id];
    if (!collector) throw new Error(`No collector for "${source.id}".`);
    return {
      source,
      search: async (query, signal, searchOptions) => {
        const target = collectionTarget(query, source.name);
        const driver = this.options.createDriver(source.id);
        const session = new CollectionSession({
          collector, driver, checkpoints: this.store, query, target, resume: Boolean(searchOptions?.resume), options: this.options.session,
        });
        const id = session.id;
        this.sessions.set(id, session);
        const unsubscribe = session.subscribe((progress) => this.setActive(id, session, progress));
        this.setActive(id, session, session.progress);
        this.setInterrupted(id, null);
        try {
          await this.acquire(signal);
          try {
            return await session.run(signal);
          } finally {
            this.release();
          }
        } finally {
          unsubscribe();
          await driver.close().catch(() => undefined);
          if (this.sessions.get(id) === session) {
            this.setActive(id, session, null);
            this.sessions.delete(id);
            const checkpoint = await this.store.load(id).catch(() => undefined);
            if (checkpoint?.pagesRead.length && !this.sessions.has(id)) this.setInterrupted(id, summarize(checkpoint));
          }
        }
      },
    };
  }

  pause(id: string) { this.sessions.get(id)?.pause(); }
  resume(id: string) { this.sessions.get(id)?.resume(); }
  confirmVerification(id: string) { this.sessions.get(id)?.confirmVerification(); }

  /** Forgets an interrupted collection's progress. */
  async discard(id: string) {
    if (this.sessions.has(id)) return;
    await this.store.remove(id);
    this.setInterrupted(id, null);
  }

  private acquire(signal: AbortSignal): Promise<void> {
    if (this.running < (this.options.maxConcurrent ?? 1)) {
      this.running++;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const turn = () => {
        signal.removeEventListener('abort', abort);
        this.running++;
        resolve();
      };
      const abort = () => {
        const index = this.queue.indexOf(turn);
        if (index !== -1) this.queue.splice(index, 1);
        reject(new DOMException('Search cancelled.', 'AbortError'));
      };
      if (signal.aborted) { abort(); return; }
      signal.addEventListener('abort', abort, { once: true });
      this.queue.push(turn);
    });
  }

  private release() {
    this.running--;
    this.queue.shift()?.();
  }

  private setActive(id: string, session: CollectionSession<unknown>, progress: CollectionProgress | null) {
    if (this.sessions.get(id) !== session) return;
    const active = { ...this.snapshot.active };
    if (progress) active[id] = progress;
    else delete active[id];
    this.commit({ ...this.snapshot, active });
  }

  private setInterrupted(id: string, entry: InterruptedCollection | null) {
    if (!entry && !(id in this.snapshot.interrupted)) return;
    const interrupted = { ...this.snapshot.interrupted };
    if (entry) interrupted[id] = entry;
    else delete interrupted[id];
    this.commit({ ...this.snapshot, interrupted });
  }

  private commit(snapshot: CoordinatorSnapshot) {
    this.snapshot = snapshot;
    this.listeners.forEach((listener) => listener());
  }
}
