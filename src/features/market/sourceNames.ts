/**
 * Source names shown on the Market tab: on each figure tile's source bar and on the source tabs, so a tile
 * names exactly the tab that holds the rest of that source's figures. Canada's are STATCAN_PUBLISHER_NAMES
 * and MKTIQ_NAME.
 */
export const SOURCE_LABELS = {
  zillow: 'Zillow Research',
  redfin: 'Redfin Data Center',
  acs: 'U.S. Census Bureau ACS',
} as const;

/** MKTIQ Research: Canadian municipal property tax rates (the calculators and its own source tab). */
export const MKTIQ_NAME = 'MKTIQ Research';
