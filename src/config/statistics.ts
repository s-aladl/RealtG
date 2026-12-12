/**
 * Where the app reads area statistics: the statistics server (`statistics-server/serve.py`), a
 * separate read-only service that publishes the Statistics Canada, U.S. Census Bureau ACS, Zillow
 * Research, Redfin Data Center and MKTIQ Research (Canadian property tax rates) files.
 * The app reaches it only over HTTP, so moving it is a change of `VITE_STATISTICS_URL` (read at
 * build time), nothing else. By default the app uses the hosted server; set
 * `VITE_STATISTICS_URL=http://127.0.0.1:8788` to use one started locally with `npm run stats`.
 */
export const DEFAULT_STATISTICS_URL = 'https://192-18-158-93.sslip.io/statistics';

export const STATISTICS_URL = (import.meta.env.VITE_STATISTICS_URL || DEFAULT_STATISTICS_URL).replace(/\/+$/, '');

export type StatisticsDataset = 'statcan' | 'acs' | 'zillow' | 'redfin' | 'mktiq';

/** Base URL of one dataset's published files, e.g. `https://192-18-158-93.sslip.io/statistics/acs`. */
export const statisticsDatasetUrl = (dataset: StatisticsDataset) => `${STATISTICS_URL}/${dataset}`;
