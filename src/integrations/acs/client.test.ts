import { describe, expect, it, vi } from 'vitest';
import type { AcsManifest } from '@/domain/acs/models';
import { StatisticsDataError } from '@/integrations/statistics/staticFiles';
import { createAcsClient } from './client';

const MANIFEST = {
  version: '20261121T000000Z', generated: '2026-11-21T00:00:00+00:00',
  licence: { name: 'Census Bureau Data API Terms of Service', url: 'https://www.census.gov/data/developers/about/terms-of-service.html' },
  attribution: 'This product uses the Census Bureau Data API but is not endorsed or certified by the Census Bureau.',
  paths: { geography: 'v/20261121T000000Z/geo/{id}.json', places: 'v/20261121T000000Z/places/{state}.json' },
  datasets: [], metrics: {}, statuses: {},
} satisfies AcsManifest;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('ACS client', () => {
  it('reads the manifest, then files of its version', async () => {
    const fetchImpl = vi.fn(async (url: RequestInfo | URL) => {
      const path = String(url);
      if (path.endsWith('/acs/manifest.json')) return json(MANIFEST);
      if (path.endsWith('/geo/us-state-48.json')) return json({ id: 'us-state-48', level: 'state', code: '48', name: 'Texas', parents: ['us-nation'], series: [] });
      if (path.endsWith('/places/48.json')) return json([{ id: 'us-place-4805000', name: 'Austin city' }]);
      return json({ error: 'Not found.' }, 404);
    });
    const client = createAcsClient('/acs/', fetchImpl as typeof fetch);
    const manifest = await client.manifest();
    expect((await client.area(manifest, 'us-state-48'))?.name).toBe('Texas');
    expect(await client.places(manifest, '48')).toEqual([{ id: 'us-place-4805000', name: 'Austin city' }]);
    expect(fetchImpl).toHaveBeenCalledWith('/acs/v/20261121T000000Z/geo/us-state-48.json', expect.anything());
  });

  it('leaves out table titles that are the dataset’s list of every concept (versions published before the importer fix)', async () => {
    const datasets = [
      { table: 'B25076', title: 'Unweighted Sample Count Of The Population;Unweighted Sample Housing Units;Sex By Age', topic: 'prices', frequency: 'ACS 5-year estimates', years: [2014, 2019, 2024], url: 'https://data.census.gov/table/ACSDT5Y2024.B25076' },
      { table: 'B25077', title: 'Median Value (Dollars)', topic: 'prices', frequency: 'ACS 5-year estimates', years: [2014, 2019, 2024], url: 'https://data.census.gov/table/ACSDT5Y2024.B25077' },
    ];
    const client = createAcsClient('/acs', (async () => json({ ...MANIFEST, datasets })) as typeof fetch);
    const manifest = await client.manifest();
    expect(manifest.datasets.map((d) => [d.table, d.title])).toEqual([['B25076', null], ['B25077', 'Median Value (Dollars)']]);
  });

  it('treats a missing area or place list as unpublished, and a missing manifest as an error', async () => {
    const client = createAcsClient('/acs', (async () => json({ error: 'Not found.' }, 404)) as typeof fetch);
    expect(await client.area(MANIFEST, 'us-zcta-00501')).toBeNull();
    expect(await client.places(MANIFEST, '72')).toEqual([]);
    await expect(client.manifest()).rejects.toThrow(/statistics-server\/update\.py acs/);
  });

  it('rejects files in another format', async () => {
    const client = createAcsClient('/acs', (async () => json({ id: 'us-state-48' })) as typeof fetch);
    await expect(client.area(MANIFEST, 'us-state-48')).rejects.toBeInstanceOf(StatisticsDataError);
    await expect(client.manifest()).rejects.toBeInstanceOf(StatisticsDataError);
  });

  it('names the statistics server when it cannot be reached', async () => {
    const client = createAcsClient('http://127.0.0.1:8788/acs', (async () => { throw new TypeError('Failed to fetch'); }) as typeof fetch);
    await expect(client.manifest()).rejects.toThrow('statistics server is running at http://127.0.0.1:8788/acs');
  });
});
