/**
 * Reads the Zillow Research and Redfin Data Center files from the statistics server
 * (statistics-server/sources/zillow and sources/redfin publish them; format in statistics-server/README.md):
 * `manifest.json`, then the files of the version it names. Series arrive compact (consecutive months)
 * and are expanded to the shared area shape, with unpublished months left empty.
 */
import { expandArea, isMarketCityList } from '@/domain/markets/indicators';
import type { MarketCity, MarketDatasetId, MarketManifest, PublishedMarketArea } from '@/domain/markets/models';
import type { CensusArea } from '@/domain/statistics/models';
import { StatisticsDataError, createJsonReader } from '@/integrations/statistics/staticFiles';

const AGENCY: Record<MarketDatasetId, string> = { zillow: 'Zillow Research', redfin: 'Redfin Data Center' };

export interface MarketClient {
  dataset: MarketDatasetId;
  manifest(signal?: AbortSignal): Promise<MarketManifest>;
  /** null when the source publishes nothing for the area. */
  area(manifest: MarketManifest, id: string, signal?: AbortSignal): Promise<CensusArea | null>;
  /** Published areas containing a ZIP code, most local first; empty when the ZIP code is unknown. */
  zipAreas(manifest: MarketManifest, zip: string, signal?: AbortSignal): Promise<string[]>;
  /** Cities of a state with published figures. */
  cities(manifest: MarketManifest, stateFips: string, signal?: AbortSignal): Promise<MarketCity[]>;
}

export function createMarketClient(dataset: MarketDatasetId, baseUrl: string, fetchImpl?: typeof fetch): MarketClient {
  const agency = AGENCY[dataset];
  const get = createJsonReader(baseUrl, agency, fetchImpl);
  return {
    dataset,
    async manifest(signal) {
      const manifest = await get<MarketManifest>('manifest.json', signal, true);
      if (!manifest) throw new StatisticsDataError(`No ${agency} data has been published yet (statistics-server/README.md).`);
      if (!manifest.version || !manifest.paths?.geography || !manifest.paths?.zips || !manifest.paths?.cities || !Array.isArray(manifest.datasets) || !manifest.metrics) {
        throw new StatisticsDataError(`The ${agency} manifest is not in the expected format.`);
      }
      return manifest;
    },
    async area(manifest, id, signal) {
      const area = await get<PublishedMarketArea>(manifest.paths.geography.replace('{id}', encodeURIComponent(id)), signal, true);
      if (!area) return null;
      if (!Array.isArray(area.series) || !Array.isArray(area.parents) || area.series.some((s) => typeof s.start !== 'string' || !Array.isArray(s.values))) {
        throw new StatisticsDataError(`${agency} figures for ${id} are not in the expected format.`);
      }
      return expandArea(area);
    },
    async zipAreas(manifest, zip, signal) {
      const index = await get<Record<string, string[]>>(manifest.paths.zips.replace('{zip3}', encodeURIComponent(zip.slice(0, 3))), signal, true);
      const ids = index?.[zip];
      return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
    },
    async cities(manifest, stateFips, signal) {
      const list = await get<unknown>(manifest.paths.cities.replace('{state}', encodeURIComponent(stateFips)), signal, true);
      if (list == null) return [];
      if (!isMarketCityList(list)) throw new StatisticsDataError(`The ${agency} city list is not in the expected format.`);
      return list;
    },
  };
}
