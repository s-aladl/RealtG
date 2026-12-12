/**
 * Reads the U.S. Census Bureau ACS files from the statistics server (statistics-server/sources/acs/importer.py
 * publishes them): `manifest.json`, then the files of the version it names. The Census API key is
 * used only by the import script and never reaches the browser.
 */
import type { AcsManifest, AcsPlace } from '@/domain/acs/models';
import type { CensusArea } from '@/domain/statistics/models';
import { StatisticsDataError, createJsonReader } from '@/integrations/statistics/staticFiles';

export interface AcsClient {
  manifest(signal?: AbortSignal): Promise<AcsManifest>;
  /** null when no statistics are published for the area (e.g. a ZIP code without a ZCTA). */
  area(manifest: AcsManifest, id: string, signal?: AbortSignal): Promise<CensusArea | null>;
  /** Places of a state with published statistics; empty when there are none. */
  places(manifest: AcsManifest, stateFips: string, signal?: AbortSignal): Promise<AcsPlace[]>;
}

export function createAcsClient(baseUrl: string, fetchImpl?: typeof fetch): AcsClient {
  const get = createJsonReader(baseUrl, 'U.S. Census Bureau', fetchImpl);
  return {
    async manifest(signal) {
      const manifest = await get<AcsManifest>('manifest.json', signal, true);
      if (!manifest) throw new StatisticsDataError('No U.S. Census Bureau data has been published yet. Run statistics-server/update.py acs (see statistics-server/README.md).');
      if (!manifest.version || !manifest.paths?.geography || !manifest.paths?.places || !Array.isArray(manifest.datasets)) {
        throw new StatisticsDataError('The U.S. Census Bureau manifest is not in the expected format.');
      }
      // Versions published before the importer took a table's title from its own variables named some
      // tables with the Census API's list of every concept in the dataset (joined by ";"). Those are not
      // the table's title, so the table is shown by its id only.
      return { ...manifest, datasets: manifest.datasets.map((dataset) => (dataset.title?.includes(';') ? { ...dataset, title: null } : dataset)) };
    },
    async area(manifest, id, signal) {
      const area = await get<CensusArea>(manifest.paths.geography.replace('{id}', encodeURIComponent(id)), signal, true);
      if (area && (!Array.isArray(area.series) || !Array.isArray(area.parents))) throw new StatisticsDataError(`Statistics for ${id} are not in the expected format.`);
      return area;
    },
    async places(manifest, stateFips, signal) {
      const list = await get<AcsPlace[]>(manifest.paths.places.replace('{state}', encodeURIComponent(stateFips)), signal, true);
      if (list && !Array.isArray(list)) throw new StatisticsDataError('The place list is not in the expected format.');
      return list ?? [];
    },
  };
}
