import { describe, expect, it, vi } from 'vitest';
import type { MarketManifest } from '@/domain/markets/models';
import { StatisticsDataError } from '@/integrations/statistics/staticFiles';
import { createMarketClient } from './client';

// The shape of the published Redfin manifest (statistics-server/README.md), trimmed to one table.
const MANIFEST = {
  version: '20261207T230000Z', generated: '2026-12-07T23:00:00+00:00', dataset: 'redfin', title: 'Redfin Data Center housing market and price drops', currency: 'USD',
  licence: { name: 'Redfin Data Center: non-commercial use with attribution to Redfin', url: 'https://www.redfin.com/news/data-center/downloads/' },
  attribution: 'Source: Redfin Data Center.',
  paths: { geography: 'v/20261207T230000Z/geo/{id}.json', zips: 'v/20261207T230000Z/zips/{zip3}.json', cities: 'v/20261207T230000Z/cities/{state}.json' },
  datasets: [{ table: 'market/zip', title: 'Redfin Housing Market Tracker (all residential)', topic: 'sales', level: 'zip_code', frequency: 'Rolling 3 Months',
    url: 'https://www.redfin.com/news/data-center/', file: 'https://redfin-public-data.s3.us-west-2.amazonaws.com/redfin_data_center/housing_market/monthly/all_zips.csv',
    areas: 1, observations: 1, firstDate: '2026-10', lastDate: '2026-10', upstream: null }],
  metrics: { median_sale_price: { label: 'Median sale price (completed sales)', unit: 'Dollars', kind: 'sale_price' } },
  topics: [{ topic: 'sales', label: 'Sales and listings' }], statuses: {}, notes: [],
  coverage: { areas: { zip_code: 1 }, observations: 1, firstDate: '2026-10', lastDate: '2026-10' },
} satisfies MarketManifest;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// Values from the Redfin Data Center file all_zips.csv (ZIP code 07002, August to October 2026).
const AREA_07002 = {
  id: 'us-zip-07002', level: 'zip_code', code: '07002', name: '07002', parents: ['us-metro-35614', 'us-nation'],
  series: [{ metric: 'median_sale_price', dimensions: {}, unit: 'Dollars', source: 'market/zip', start: '2026-10', values: [699641] }],
};

describe('Market client', () => {
  const fetchImpl = vi.fn(async (url: RequestInfo | URL) => {
    const path = String(url);
    if (path.endsWith('/redfin/manifest.json')) return json(MANIFEST);
    if (path.endsWith('/geo/us-zip-07002.json')) return json(AREA_07002);
    if (path.endsWith('/zips/070.json')) return json({ '07002': ['us-zip-07002', 'us-metro-35614', 'us-nation'] });
    if (path.endsWith('/cities/34.json')) return json([{ id: 'us-city-34-bayonne', name: 'Bayonne' }]);
    if (path.endsWith('/cities/02.json')) return json({ not: 'a list' });
    return json({ error: 'Not found.' }, 404);
  });
  const client = createMarketClient('redfin', '/redfin/', fetchImpl as typeof fetch);

  it('reads the manifest, then files of its version, and expands series', async () => {
    const manifest = await client.manifest();
    const area = await client.area(manifest, 'us-zip-07002');
    expect(area?.series[0].points).toEqual([['2026-10', 699641, null]]);
    expect(await client.zipAreas(manifest, '07002')).toEqual(['us-zip-07002', 'us-metro-35614', 'us-nation']);
    expect(await client.zipAreas(manifest, '07099')).toEqual([]);
    expect(await client.zipAreas(manifest, '99501')).toEqual([]); // no index file
    expect(await client.cities(manifest, '34')).toEqual([{ id: 'us-city-34-bayonne', name: 'Bayonne' }]);
    expect(await client.cities(manifest, '72')).toEqual([]);
    expect(await client.area(manifest, 'us-zip-99999')).toBeNull();
    expect(fetchImpl).toHaveBeenCalledWith('/redfin/v/20261207T230000Z/zips/070.json', expect.anything());
  });

  it('rejects files that are not in the published format', async () => {
    const manifest = await client.manifest();
    await expect(client.cities(manifest, '02')).rejects.toBeInstanceOf(StatisticsDataError);
    const broken = createMarketClient('zillow', '/zillow', (async () => json({ version: 'x', paths: {} })) as typeof fetch);
    await expect(broken.manifest()).rejects.toThrow('Zillow Research manifest is not in the expected format');
    const empty = createMarketClient('zillow', '/zillow', (async () => json({ error: 'Not found.' }, 404)) as typeof fetch);
    await expect(empty.manifest()).rejects.toThrow('No Zillow Research data has been published yet');
  });
});
