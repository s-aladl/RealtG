import { describe, expect, it } from 'vitest';
import { StatisticsDataError } from '@/integrations/statistics/staticFiles';
import { createStatcanClient } from './client';
import type { StatcanManifest } from '@/domain/statcan/models';

const MANIFEST = {
  version: '20261120T200856Z', generated: '2026-11-20T20:08:56+00:00', licence: { name: 'Statistics Canada Open Licence', url: 'https://www.statcan.gc.ca/en/reference/licence' },
  attribution: 'Source: Statistics Canada.', datasets: [], metrics: {}, statuses: {},
  paths: { geographies: 'v/20261120T200856Z/geographies.json', geography: 'v/20261120T200856Z/geo/{id}.json', disseminationAreas: 'v/20261120T200856Z/da/{censusDivision}.json' },
} satisfies StatcanManifest;

function serve(files: Record<string, unknown>) {
  const requested: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = String(input);
    requested.push(url);
    const path = url.replace('https://data.example/statcan/', '');
    return path in files ? new Response(JSON.stringify(files[path]), { status: 200 }) : new Response('{}', { status: 404 });
  }) as typeof fetch;
  return { client: createStatcanClient('https://data.example/statcan/', fetchImpl), requested };
}

describe('Statistics Canada file client', () => {
  it('reads the manifest, then files of the version it names', async () => {
    const area = { id: 'ca-ct-5550001.00', level: 'census_tract', code: '5550001.00', name: '5550001.00', parents: [], series: [] };
    const { client, requested } = serve({ 'manifest.json': MANIFEST, 'v/20261120T200856Z/geographies.json': [], 'v/20261120T200856Z/geo/ca-ct-5550001.00.json': area });
    const manifest = await client.manifest();
    expect(await client.geographies(manifest)).toEqual([]);
    expect(await client.area(manifest, 'ca-ct-5550001.00')).toEqual(area);
    expect(requested).toEqual(['https://data.example/statcan/manifest.json', 'https://data.example/statcan/v/20261120T200856Z/geographies.json',
      'https://data.example/statcan/v/20261120T200856Z/geo/ca-ct-5550001.00.json']);
  });

  it('treats an area without a file as having no statistics', async () => {
    const { client } = serve({ 'manifest.json': MANIFEST });
    expect(await client.area(MANIFEST, 'ca-fsa-X0A')).toBeNull();
  });

  it('explains a missing or malformed manifest', async () => {
    await expect(serve({}).client.manifest()).rejects.toThrow(/No Statistics Canada data has been published/);
    await expect(serve({ 'manifest.json': { version: 'x' } }).client.manifest()).rejects.toBeInstanceOf(StatisticsDataError);
  });
});
