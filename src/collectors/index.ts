/**
 * Website collectors. Each one is pure TypeScript over standard DOM APIs, so
 * it runs in the extension's app page on the HTML that the collection tab
 * returns (`src/integrations/extensionTab`), and could equally run on a live page.
 */
import type { SourceId } from '@/domain/sources/models';
import type { SourceCollector } from './core/types';
import { redfinCollector } from './redfin';
import { zillowCollector } from './zillow';

export const COLLECTORS: Record<SourceId, SourceCollector<unknown>> = {
  zillow: zillowCollector as SourceCollector<unknown>,
  redfin: redfinCollector as SourceCollector<unknown>,
};

export * from './core/types';
export { CollectionSession, CollectionCancelledError, type SessionOptions } from './core/session';
