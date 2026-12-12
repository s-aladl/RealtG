import { describe, expect, it, vi } from 'vitest';
import { StatisticsDataError } from '@/integrations/statistics/staticFiles';
import { createMktiqClient } from './client';

// The shape of the published MKTIQ manifest (statistics-server/README.md), trimmed.
const MANIFEST = {
  version: '20261212T194622Z', generated: '2026-12-12T19:46:22+00:00', dataset: 'mktiq', title: 'Municipal property tax rates across Canada', currency: 'CAD',
  source: { name: 'MKTIQ Research', title: 'Municipal property tax rates across Canada', url: 'https://mktiq.ca/research/property-tax-rates-by-municipality/',
    file: 'https://mktiq.ca/research/data/property-tax-rates-by-municipality.csv', version: '1.0', updated: '2026-12-07', period: '2025–26, 2026 tax years', status: 'Confirmed.' },
  licences: [{ name: 'Open Government Licence – Alberta', urls: ['https://open.alberta.ca/licence'] }],
  attribution: 'Property tax rates: MKTIQ Research.', citation: null,
  paths: { rates: 'v/20261212T194622Z/rates.json' },
  scopes: { 'Residential total': 'The full residential rate.' },
  coverage: { municipalities: 2, provinces: { '35': 1, '48': 1 }, taxYears: ['2026'] },
};

// Rows of the published table (from MKTIQ's CSV: London, Ontario and Calgary, Alberta, 2026).
const RATES = { provinces: {
  '35': [{ name: 'London', year: '2026', rate: 1.73, per100k: 1727.11, scope: 'Residential total', publisher: 'City of London',
    url: 'https://london.ca/sites/default/files/2026-06/2026%20City%20of%20London%20Property%20Tax%20Rates.pdf' }],
  '48': [{ name: 'Calgary', year: '2026', rate: 0.67, per100k: 664.99, scope: 'Residential total', publisher: 'City of Calgary',
    url: 'https://www.calgary.ca/property-owners/taxes/current-rates.html' }],
} };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('MKTIQ client', () => {
  it('reads the manifest, then the rate table of its version', async () => {
    const fetchImpl = vi.fn(async (url: RequestInfo | URL) => {
      const path = String(url);
      if (path.endsWith('/mktiq/manifest.json')) return json(MANIFEST);
      if (path.endsWith('/mktiq/v/20261212T194622Z/rates.json')) return json(RATES);
      return json({ error: 'Not found.' }, 404);
    });
    const client = createMktiqClient('/mktiq/', fetchImpl as typeof fetch);
    const manifest = await client.manifest();
    expect(manifest.assessment).toEqual({}); // optional in the file
    const rates = await client.rates(manifest);
    expect(rates.provinces['35'][0]).toMatchObject({ name: 'London', per100k: 1727.11 });
    expect(fetchImpl).toHaveBeenCalledWith('/mktiq/v/20261212T194622Z/rates.json', expect.anything());
  });

  it('rejects files that are not in the published format', async () => {
    const empty = createMktiqClient('/mktiq', (async () => json({ error: 'Not found.' }, 404)) as typeof fetch);
    await expect(empty.manifest()).rejects.toThrow('No MKTIQ Research data has been published yet');
    const broken = createMktiqClient('/mktiq', (async () => json({ version: 'x', paths: {} })) as typeof fetch);
    await expect(broken.manifest()).rejects.toThrow('MKTIQ Research manifest is not in the expected format');
    const badRows = createMktiqClient('/mktiq', (async () => json({ provinces: { '35': [{ name: 'London', rate: '1.73' }] } })) as typeof fetch);
    await expect(badRows.rates(MANIFEST as never)).rejects.toBeInstanceOf(StatisticsDataError);
    const missing = createMktiqClient('/mktiq', (async () => json({ error: 'Not found.' }, 404)) as typeof fetch);
    await expect(missing.rates(MANIFEST as never)).rejects.toThrow('could not be loaded (HTTP 404)');
  });
});
