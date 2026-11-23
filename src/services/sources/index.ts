/**
 * The app's source manager and collection coordinator, one adapter per
 * connected source (`src/config/sources.ts`, collectors in `src/collectors`).
 *
 * Pages come from the Chrome extension's tab driver: each collection opens a
 * tab on the site, next to the dashboard, which the person can watch.
 */
import { COLLECTORS } from '@/collectors';
import { HOUSING_SOURCES } from '@/config/sources';
import { createExtensionTabDriver } from '@/integrations/extensionTab/pageDriver';
import { CollectionCoordinator } from '@/services/collection/coordinator';
import { SourceManager } from './sourceManager';

export const collectionCoordinator = new CollectionCoordinator({
  collectors: COLLECTORS,
  createDriver: () => createExtensionTabDriver(),
});

export const sourceManager = new SourceManager({
  adapters: HOUSING_SOURCES.filter((source) => COLLECTORS[source.id]).map((source) => collectionCoordinator.adapter(source)),
});
