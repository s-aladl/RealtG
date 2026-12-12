/**
 * Statistics Canada republishes CMHC's rental market survey and housing-start tables (34-10-0130 to
 * -0133, 34-10-0154), whose titles begin "Canada Mortgage and Housing Corporation". The Market tab shows
 * those tables under CMHC and every other table under Statistics Canada.
 */
import type { StatcanDataset } from './models';

export type StatcanPublisher = 'statcan' | 'cmhc';

export const STATCAN_PUBLISHER_NAMES: Record<StatcanPublisher, string> = {
  statcan: 'Statistics Canada',
  cmhc: 'CMHC',
};

export function publisherOf(dataset: Pick<StatcanDataset, 'title'>): StatcanPublisher {
  return /^\s*Canada Mortgage and Housing Corporation\b/i.test(dataset.title ?? '') ? 'cmhc' : 'statcan';
}

/** The table numbers of one publisher. */
export function publisherTables(datasets: Pick<StatcanDataset, 'table' | 'title'>[], publisher: StatcanPublisher): Set<string> {
  return new Set(datasets.filter((dataset) => publisherOf(dataset) === publisher).map((dataset) => dataset.table));
}
