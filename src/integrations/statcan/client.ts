/**
 * Reads the Statistics Canada files from the statistics server (statistics-server/statcan/importer.py
 * publishes them): `manifest.json`, then the files of the version it names.
 */
import type { StatcanManifest } from '@/domain/statcan/models';
import type { CensusArea, CensusGeography } from '@/domain/statistics/models';
import { StatisticsDataError, createJsonReader } from '@/integrations/statistics/staticFiles';

export interface StatcanClient {
  manifest(signal?: AbortSignal): Promise<StatcanManifest>;
  geographies(manifest: StatcanManifest, signal?: AbortSignal): Promise<CensusGeography[]>;
  /** null when no statistics are published for the area. */
  area(manifest: StatcanManifest, id: string, signal?: AbortSignal): Promise<CensusArea | null>;
}

export function createStatcanClient(baseUrl: string, fetchImpl?: typeof fetch): StatcanClient {
  const get = createJsonReader(baseUrl, 'Statistics Canada', fetchImpl);
  return {
    async manifest(signal) {
      const manifest = await get<StatcanManifest>('manifest.json', signal, true);
      if (!manifest) throw new StatisticsDataError('No Statistics Canada data has been published yet. Run statistics-server/statcan/importer.py update (see statistics-server/STATCAN.md).');
      if (!manifest.version || !manifest.paths?.geography || !Array.isArray(manifest.datasets)) throw new StatisticsDataError('The Statistics Canada manifest is not in the expected format.');
      return manifest;
    },
    async geographies(manifest, signal) {
      const list = await get<CensusGeography[]>(manifest.paths.geographies, signal);
      if (!Array.isArray(list)) throw new StatisticsDataError('The census geography list is not in the expected format.');
      return list;
    },
    async area(manifest, id, signal) {
      const area = await get<CensusArea>(manifest.paths.geography.replace('{id}', encodeURIComponent(id)), signal, true);
      if (area && !Array.isArray(area.series)) throw new StatisticsDataError(`Statistics for ${id} are not in the expected format.`);
      return area;
    },
  };
}
