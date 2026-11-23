/**
 * The connected housing websites, per country. Each has a collector in `src/collectors`:
 * Zillow and Redfin, for the US and Canada.
 *
 * Order within a country is the display order and the data-quality rank used to break ties in
 * the canonical price rule (`src/domain/sources/merge.ts`). Add a source here only together with
 * its collector; there are no placeholder entries.
 */
import type { HousingDataSource } from '@/domain/sources/models';
import { sourceCovers, type SourceCoverageTarget } from '@/domain/sources/models';

export const HOUSING_SOURCES: HousingDataSource[] = [
  { id: 'zillow', name: 'Zillow', websiteUrl: 'https://www.zillow.com', monogram: 'Z', brandColor: '#006aff', description: 'Consumer listing portal (US, and Canadian cities).', countries: ['US', 'CA'], zipUrl: (zip) => `https://www.zillow.com/${zip}/` },
  { id: 'redfin', name: 'Redfin', websiteUrl: 'https://www.redfin.com', monogram: 'R', brandColor: '#a02021', description: 'Brokerage and listing portal with MLS-sourced listings (redfin.com in the US, redfin.ca in Canada).', countries: ['US', 'CA'], zipUrl: (zip) => `https://www.redfin.com/zipcode/${zip}/`, countryWebsites: { CA: 'https://www.redfin.ca' } },
];

export const SOURCE_IDS = HOUSING_SOURCES.map((source) => source.id);

/** The sources that apply to a location, in display and data-quality order. */
export function sourcesFor(target: SourceCoverageTarget): HousingDataSource[] {
  return HOUSING_SOURCES.filter((source) => sourceCovers(source, target));
}

/** The ids of `sourcesFor(target)`: the sources of the location's unified listing list. */
export function liveSourceOrder(target: SourceCoverageTarget): string[] {
  return sourcesFor(target).map((source) => source.id);
}

export function sourceById(id: string): HousingDataSource | undefined {
  return HOUSING_SOURCES.find((s) => s.id === id);
}
