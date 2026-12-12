/**
 * Reads MKTIQ Research's municipal property tax rates from the statistics server
 * (statistics-server/sources/mktiq publishes them; format in statistics-server/README.md):
 * `manifest.json`, then the rate table of the version it names.
 */
import type { MktiqManifest, MktiqRates, MunicipalTaxRate } from '@/domain/mktiq/models';
import { StatisticsDataError, createJsonReader } from '@/integrations/statistics/staticFiles';

const AGENCY = 'MKTIQ Research';

export interface MktiqClient {
  manifest(signal?: AbortSignal): Promise<MktiqManifest>;
  rates(manifest: MktiqManifest, signal?: AbortSignal): Promise<MktiqRates>;
}

const isRate = (row: unknown): row is MunicipalTaxRate => {
  const r = row as Partial<MunicipalTaxRate> | null;
  return !!r && typeof r.name === 'string' && typeof r.year === 'string' && typeof r.rate === 'number' && typeof r.per100k === 'number'
    && typeof r.scope === 'string' && typeof r.publisher === 'string' && typeof r.url === 'string';
};

export function createMktiqClient(baseUrl: string, fetchImpl?: typeof fetch): MktiqClient {
  const get = createJsonReader(baseUrl, AGENCY, fetchImpl);
  return {
    async manifest(signal) {
      const manifest = await get<MktiqManifest>('manifest.json', signal, true);
      if (!manifest) throw new StatisticsDataError(`No ${AGENCY} data has been published yet (statistics-server/README.md).`);
      if (!manifest.version || !manifest.paths?.rates || !manifest.source?.name || !manifest.scopes || !manifest.coverage) {
        throw new StatisticsDataError(`The ${AGENCY} manifest is not in the expected format.`);
      }
      return { ...manifest, assessment: manifest.assessment ?? {}, licences: manifest.licences ?? [] };
    },
    async rates(manifest, signal) {
      const table = await get<MktiqRates>(manifest.paths.rates, signal);
      const provinces = table?.provinces;
      if (!provinces || typeof provinces !== 'object' || Object.values(provinces).some((rows) => !Array.isArray(rows) || !rows.every(isRate))) {
        throw new StatisticsDataError(`The ${AGENCY} rate table is not in the expected format.`);
      }
      return { provinces };
    },
  };
}
