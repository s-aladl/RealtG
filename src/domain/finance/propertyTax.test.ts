import { describe, expect, it } from 'vitest';
import type { MunicipalTaxRate } from '@/domain/mktiq/models';
import type { CensusArea, StatSeries } from '@/domain/statistics/models';
import { acsTaxRatio, matchMunicipality, municipalityName, taxFromRate } from './propertyTax';

// Rows of MKTIQ Research's published table (property-tax-rates-by-municipality.csv, version 1.0).
const NS = 'https://data.novascotia.ca/d/ure8-3w7m';
const BC = 'https://www2.gov.bc.ca/assets/gov/british-columbians-our-governments/local-governments/finance/local-government-statistics/schedule702_2026.xlsx';
const LONDON: MunicipalTaxRate = { name: 'London', year: '2026', rate: 1.73, per100k: 1727.11, scope: 'Residential total', publisher: 'City of London',
  url: 'https://london.ca/sites/default/files/2026-06/2026%20City%20of%20London%20Property%20Tax%20Rates.pdf' };
const TORONTO: MunicipalTaxRate = { name: 'Toronto', year: '2026', rate: 0.77, per100k: 767.31, scope: 'Residential total', publisher: 'City of Toronto',
  url: 'https://www.toronto.ca/services-payments/property-taxes-utilities/property-tax/property-tax-rates-and-fees/' };
const NV_CITY: MunicipalTaxRate = { name: 'North Vancouver (City)', year: '2026', rate: 0.35, per100k: 347.69, scope: 'Residential total', publisher: 'Government of British Columbia', url: BC };
const NV_DISTRICT: MunicipalTaxRate = { name: 'North Vancouver (District)', year: '2026', rate: 0.33, per100k: 328.2, scope: 'Residential total', publisher: 'Government of British Columbia', url: BC };
const LUNENBURG_RURAL: MunicipalTaxRate = { name: 'Lunenburg (rural municipality)', year: '2025–26', rate: 0.81, per100k: 810, scope: 'Residential total', publisher: 'Government of Nova Scotia', url: NS };
const MONTREAL: MunicipalTaxRate = { name: 'Montréal', year: '2026', rate: 0.46, per100k: 463.1, scope: 'General property tax only',
  publisher: 'Ministère des Affaires municipales et de l\'Habitation (Québec)', url: 'https://www.donneesquebec.ca/recherche/dataset/rapport-financier-des-organismes-municipaux-et-autres-documents' };
const LUNENBURG_TOWN: MunicipalTaxRate ={ name: 'Lunenburg (town)', year: '2025–26', rate: 1.38, per100k: 1376, scope: 'Residential total', publisher: 'Government of Nova Scotia', url: NS };

describe('Canadian municipal rates (MKTIQ Research)', () => {
  it('applies the rate per $100,000 of assessed value', () => {
    expect(taxFromRate(500_000, LONDON.per100k)).toBeCloseTo(8635.55, 6);
    expect(taxFromRate(0, LONDON.per100k)).toBe(0);
  });

  it('matches the location’s city by name, accents and case aside', () => {
    expect(matchMunicipality(['london'], [LONDON, TORONTO])).toEqual({ match: LONDON, candidates: [] });
    expect(matchMunicipality(['Montreal'], [MONTREAL]).match).toBe(MONTREAL);
  });

  it('tries the census subdivision when the city is not a municipality', () => {
    expect(matchMunicipality(['North York', 'Toronto'], [LONDON, TORONTO]).match).toBe(TORONTO);
    expect(matchMunicipality([null, ''], [LONDON])).toEqual({ match: null, candidates: [] });
    expect(matchMunicipality(['Ottawa'], [LONDON, TORONTO])).toEqual({ match: null, candidates: [] });
  });

  it('lets the person choose between municipalities that share a name', () => {
    expect(municipalityName(NV_DISTRICT.name)).toBe('North Vancouver');
    expect(matchMunicipality(['North Vancouver'], [NV_CITY, NV_DISTRICT])).toEqual({ match: null, candidates: [NV_CITY, NV_DISTRICT] });
    expect(matchMunicipality(['Lunenburg'], [LUNENBURG_RURAL, LUNENBURG_TOWN]).candidates).toHaveLength(2);
  });
});

// ACS 2020–2024 5-year estimates (B25103 median real estate taxes paid, B25077 median home value), as the statistics
// server publishes them. ZCTA 78701's median taxes are top-coded: published as "10,000+", kept as the bound with "+".
const series = (metric: string, source: string, dimensions: Record<string, string>, value: number, status: string | null, moe: number | null): StatSeries =>
  ({ metric, source, dimensions, unit: 'Dollars', boundaries: '2020', points: [['2024', value, status, moe]] });
const taxes = (value: number, status: string | null, moe: number | null) => series('median_real_estate_taxes', 'B25103', { 'Mortgage status': 'Total' }, value, status, moe);
const homeValue = (value: number, moe: number) => series('median_home_value', 'B25077', {}, value, null, moe);
const area = (id: string, level: string, name: string, list: StatSeries[]): CensusArea => ({ id, level, code: id.split('-').at(-1)!, name, parents: [], series: list });

const ZCTA_78701 = area('us-zcta-78701', 'zip_code_area', 'ZCTA5 78701', [taxes(10_000, '+', null), homeValue(722_400, 133_048)]);
const ZCTA_78702 = area('us-zcta-78702', 'zip_code_area', 'ZCTA5 78702', [taxes(9495, null, 691), homeValue(686_800, 48_915)]);
const TRAVIS = area('us-county-48453', 'county', 'Travis County, Texas', [taxes(7727, null, 118), homeValue(523_000, 6613)]);
const TEXAS = area('us-state-48', 'state', 'Texas', [taxes(4232, null, 19), homeValue(283_800, 738)]);

describe('U.S. effective rate (ACS)', () => {
  it('divides median taxes by median home value for the most local area', () => {
    const ratio = acsTaxRatio([ZCTA_78702, TRAVIS, TEXAS])!;
    expect(ratio.area.id).toBe('us-zcta-78702');
    expect(ratio.percent).toBeCloseTo((9495 / 686_800) * 100, 10);
    expect(ratio.taxes).toEqual({ date: '2024', value: 9495, status: null, moe: 691 });
    expect(ratio.value).toEqual({ date: '2024', value: 686_800, status: null, moe: 48_915 });
  });

  it('never divides an open-ended median, so a top-coded ZIP code uses its county', () => {
    const ratio = acsTaxRatio([ZCTA_78701, TRAVIS, TEXAS])!;
    expect(ratio.area.id).toBe('us-county-48453');
    expect(ratio.percent).toBeCloseTo(1.4774, 4);
  });

  it('skips areas without both tables and is unavailable without any', () => {
    const withoutTaxes = area('us-zcta-78702', 'zip_code_area', 'ZCTA5 78702', [homeValue(686_800, 48_915)]);
    expect(acsTaxRatio([withoutTaxes, TEXAS])?.area.id).toBe('us-state-48');
    expect(acsTaxRatio([withoutTaxes])).toBeNull();
    expect(acsTaxRatio([])).toBeNull();
  });
});
