/**
 * Collector contracts. Nothing here depends on React, the app's server, or a
 * particular browser automation tool:
 *
 *  - A `SourceCollector` knows one website: its result-page URLs and how to
 *    extract homes from a rendered page's DOM. In a Chrome extension it would
 *    run inside the content script, against the live `document`.
 *  - A `PageDriver` gets rendered pages: the Chrome extension's collection
 *    tab (`src/integrations/extensionTab`).
 *  - `CollectionSession` (session.ts) drives the page loop with countdowns,
 *    pause/resume, verification waits and checkpoints.
 */
import type { BoundingBox, CountryCode } from '@/domain/models/geo';
import type { SourceId, SourceListingRecord, SourceQuery } from '@/domain/sources/models';

/**
 * What to collect: a ZIP code's own area, or a square map area (`bounds`)
 * centred on a ZIP code or an address.
 */
export interface CollectionTarget {
  /** Country of the search; absent means the United States. */
  country?: CountryCode;
  /** Province/state code and city, for sites whose search pages are per city (Redfin Canada). */
  region?: string | null;
  city?: string | null;
  /** The ZIP code searched, or the address's ZIP (some sites need it even for a square). */
  zipcode: string | null;
  /** Side length (km) of the square; null = the ZIP code's own area. */
  squareKm?: number | null;
  /** The square, when `squareKm` is set. */
  bounds?: BoundingBox | null;
}

/**
 * How the driver should reach a page:
 * `initial` = open the first page; `next` = use the site's own pagination
 * control from the page currently shown (falling back to the URL);
 * `direct` = open the URL (e.g. when resuming); `reread` = capture the page
 * currently shown again without navigating (after a verification).
 */
export type PageNavigation = 'initial' | 'next' | 'direct' | 'reread';

export interface PageRequest {
  sourceId: SourceId;
  url: string;
  page: number;
  navigation: PageNavigation;
}

/** A rendered results page as seen by the driver. */
export interface CapturedPage {
  /** Address after navigation, to detect redirects. */
  url: string;
  /**
   * The page DOM. Sites with virtualised result lists need several snapshots
   * taken while scrolling; the first is the whole page.
   */
  documents: ParentNode[];
  /** HTTP status of a navigation, when the driver knows it. */
  httpStatus?: number | null;
}

export interface PageDriver {
  /** Must reject when `signal` aborts. */
  capture(request: PageRequest, signal: AbortSignal): Promise<CapturedPage>;
  /** Releases the browser/tab. Safe to call more than once. */
  close(): Promise<void>;
}

export type PageOutcome = 'results' | 'empty' | 'verification' | 'unrecognized';

export interface PageExtraction<Home> {
  outcome: PageOutcome;
  homes: Home[];
  /** Whether the page offers a following results page. */
  hasNextPage: boolean;
  /** Highest page number the page reveals, when known. */
  lastPage: number | null;
  /**
   * How many results the site reports for the whole search (all pages), when
   * it shows it. Homes beyond this number are padding such as "nearby" or
   * recommended homes, and are dropped. `homes` must list real results first.
   */
  totalResults?: number | null;
  warnings: string[];
  /**
   * Identifies the page's content for repeated-page detection, when `homes` is
   * filtered (e.g. a whole-city page reduced to the homes inside the square).
   */
  signature?: string;
}

export interface ExtractionContext {
  target: CollectionTarget;
  page: number;
  /** When the page was read; stamped on each home as its observation time. */
  observedAt: string;
}

export interface SourceCollector<Home> {
  readonly sourceId: SourceId;
  readonly name: string;
  /** Pause before each following page, when the site needs a different one from the default (8 s). */
  readonly pageDelayMs?: number;
  /** Pages read per run before stopping (default 100); whole-city sources need more. */
  readonly maxPagesPerRun?: number;
  pageUrl(target: CollectionTarget, page: number): string;
  /** False when the browser ended up somewhere other than the requested results page. */
  isExpectedDestination(url: string, target: CollectionTarget, page: number): boolean;
  extract(page: CapturedPage, context: ExtractionContext): PageExtraction<Home>;
  homeKey(home: Home): string;
  /** Combines two observations of the same home (first non-missing value wins). */
  mergeHomes(existing: Home, incoming: Home): Home;
  toRecords(homes: Home[], observedAt: string): SourceListingRecord[];
}

export type CollectionPhase = 'queued' | 'opening' | 'reading' | 'countdown' | 'paused' | 'verification' | 'completed' | 'failed' | 'cancelled';

/** Live, UI-facing state of one collection. */
export interface CollectionProgress {
  sessionId: string;
  sourceId: SourceId;
  locationKey: string;
  phase: CollectionPhase;
  /** The page being read, or the next page to read. */
  page: number;
  pagesRead: number;
  lastPage: number | null;
  homesFound: number;
  /** Whole seconds until the next page opens, during a countdown. */
  secondsUntilNextPage: number | null;
  /** True while waiting to try a failed page once more. */
  retrying: boolean;
  /** A pause takes effect after the current page. */
  pauseRequested: boolean;
  resumedFromPage: number | null;
  error: string | null;
  startedAt: string;
}

/** Saved after every page, so an interrupted collection can resume. */
export interface CollectionCheckpoint<Home = unknown> {
  /** `checkpointId(locationKey, sourceId)`. */
  id: string;
  sessionId: string;
  sourceId: SourceId;
  query: SourceQuery;
  target: CollectionTarget;
  nextPage: number;
  pagesRead: { page: number; url: string; homes: number }[];
  lastPage: number | null;
  homes: Home[];
  fingerprints: string[];
  /** Results the site reported for the whole search, once known. */
  totalResults?: number | null;
  startedAt: string;
  updatedAt: string;
  /** Why the last run stopped, when it did not finish. */
  error: string | null;
}

export interface CheckpointStore {
  load(id: string): Promise<CollectionCheckpoint | undefined>;
  save(checkpoint: CollectionCheckpoint): Promise<void>;
  remove(id: string): Promise<void>;
}

export const checkpointId = (locationKey: string, sourceId: SourceId) => `${locationKey}::${sourceId}`;

/**
 * A page failure that retrying cannot fix (e.g. the site has no page for that
 * city). Other failures — error pages, dropped connections — are retried once.
 */
export class PermanentPageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermanentPageError';
  }
}
