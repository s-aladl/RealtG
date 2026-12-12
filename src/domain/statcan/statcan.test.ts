import { describe, expect, it } from 'vitest';
import { matchCensusAreas, provinceCodeOf } from './areas';
import { STATCAN_HIGHLIGHTS, STATCAN_OVERVIEW, STATCAN_TOPIC_ORDER } from './highlights';
import type { CensusArea, CensusGeography, StatSeries } from '@/domain/statistics/models';
import type { StatcanManifest } from './models';
import { comparisonPoint, findSeries, groupAreaSeries, latestPoint, nameKey, newestSeries, pickHighlight, publishedEntries, seriesFromTables, shareSeries } from '@/domain/statistics/series';
import { publisherOf, publisherTables } from './publishers';

// Entries and values copied from the published Statistics Canada files (statistics-server/data/statcan/public).
const GEOGRAPHIES: CensusGeography[] = [
  { id: 'ca-csd-3539036', level: 'census_subdivision', code: '3539036', name: 'London', parents: ['ca-cd-3539', 'ca-cma-555'] },
  { id: 'ca-cd-3539', level: 'census_division', code: '3539', name: 'Middlesex', parents: ['ca-pr-35'] },
  { id: 'ca-cma-555', level: 'census_metropolitan_area', code: '555', name: 'London', parents: [] },
  { id: 'ca-pr-35', level: 'province', code: '35', name: 'Ontario', parents: ['ca-country'] },
  { id: 'ca-country', level: 'country', code: '11124', name: 'Canada', parents: [] },
  { id: 'ca-fsa-N6A', level: 'forward_sortation_area', code: 'N6A', name: 'N6A', parents: ['ca-country'] },
  { id: 'ca-csd-2466023', level: 'census_subdivision', code: '2466023', name: 'Montréal', parents: ['ca-cd-2466', 'ca-cma-462'] },
  { id: 'ca-cma-462', level: 'census_metropolitan_area', code: '462', name: 'Montréal', parents: [] },
  { id: 'ca-cd-2466', level: 'census_division', code: '2466', name: 'Montréal', parents: ['ca-pr-24'] },
  { id: 'ca-pr-24', level: 'province', code: '24', name: 'Quebec', parents: ['ca-country'] },
  { id: 'ca-csd-3506008', level: 'census_subdivision', code: '3506008', name: 'Ottawa', parents: ['ca-cd-3506', 'ca-cma-505'] },
  { id: 'ca-cma-505', level: 'census_metropolitan_area', code: '505', name: 'Ottawa - Gatineau', parents: [] },
  { id: 'ca-cmapart-35505', level: 'cma_part', code: '35505', name: 'Ottawa-Gatineau, Ontario part, Ontario/Quebec', parents: [] },
  { id: 'ca-cd-3506', level: 'census_division', code: '3506', name: 'Ottawa', parents: ['ca-pr-35'] },
  { id: 'ca-csd-1101002', level: 'census_subdivision', code: '1101002', name: 'Murray Harbour', parents: ['ca-cd-1101'] },
  { id: 'ca-csd-1101003', level: 'census_subdivision', code: '1101003', name: 'Murray Harbour', parents: ['ca-cd-1101'] },
];
const ids = (match: ReturnType<typeof matchCensusAreas>) => match.areas.map((area) => area.id);

const series = (metric: string, source: string, points: StatSeries['points'], dimensions: Record<string, string> = {}, unit = 'Number'): StatSeries =>
  ({ metric, dimensions, unit, source, boundaries: '2021', points });
const NHPI = series('new_housing_price_index', '18-10-0205-01', [['2025-09', 139, null], ['2025-10', 138.9, null], ['2026-09', 136.3, null], ['2026-10', 136.3, null]], {}, 'Index, 201612=100');
const TOTALS = { 'Structural type of dwelling': 'Total - Structural type of dwelling', 'Condominium status': 'Total - Condominium status' };
const LONDON_CMA: CensusArea = {
  ...GEOGRAPHIES[2],
  series: [
    NHPI,
    series('rental_vacancy_rate', '34-10-0130-01', [['2023', 1.7, null], ['2024', 2.8, null], ['2025', 3.8, null]], {}, 'Rate'),
    series('private_households', '98-10-0239-01', [['2021', 139065, null]], { Tenure: 'Owner', ...TOTALS }),
    series('private_households', '98-10-0239-01', [['2021', 83175, null]], { Tenure: 'Renter', ...TOTALS }),
    series('private_households', '98-10-0239-01', [['2021', 222240, null]], { Tenure: 'Total - Tenure', ...TOTALS }),
    series('private_households', '98-10-0252-01', [['2021', 48980, null]], { Tenure: 'Total - Tenure', 'Shelter-cost-to-income ratio': 'Spending 30% or more of income on shelter costs' }),
    series('private_households', '98-10-0252-01', [['2021', 220905, null]], { Tenure: 'Total - Tenure', 'Shelter-cost-to-income ratio': 'Total - Shelter-cost-to-income ratio' }),
  ],
};
const LONDON_CSD: CensusArea = {
  ...GEOGRAPHIES[0],
  series: [
    series('population', '17-10-0155-01', [['2023', 473805, null], ['2024', 490055, null], ['2025', 494785, null]], {}, 'Persons'),
    series('population', '98-10-0003-01', [['2016', 383822, null], ['2021', 422324, null]], {}, 'Persons'),
    series('median_household_total_income', '98-10-0057-01', [['2015', 67000, null], ['2020', 76500, null]], {}, 'Dollars'),
  ],
};
const highlight = (id: string) => STATCAN_HIGHLIGHTS.find((h) => h.id === id)!;

describe('census areas for a location', () => {
  it('uses the postal area, then the city’s subdivision and every area containing it, most local first', () => {
    const match = matchCensusAreas({ postalCode: 'N6A 1J3', city: 'London', admin1Code: 'ON' }, GEOGRAPHIES);
    expect(ids(match)).toEqual(['ca-fsa-N6A', 'ca-csd-3539036', 'ca-cma-555', 'ca-cd-3539', 'ca-pr-35', 'ca-country']);
    expect(match.subdivision?.code).toBe('3539036');
  });

  it('ignores case and accents, and finds the province from the postal code when none is given', () => {
    expect(ids(matchCensusAreas({ city: 'MONTREAL', postalCode: 'H2X 1Y4' }, GEOGRAPHIES))).toContain('ca-csd-2466023');
    expect(nameKey('Montréal')).toBe(nameKey('montreal'));
  });

  it('adds the province’s part of a metro area that spans two provinces', () => {
    expect(ids(matchCensusAreas({ city: 'Ottawa', admin1Code: 'ON' }, GEOGRAPHIES))).toEqual(['ca-csd-3506008', 'ca-cmapart-35505', 'ca-cma-505', 'ca-cd-3506', 'ca-pr-35', 'ca-country']);
  });

  it('never matches a city in another province, and explains what is missing', () => {
    const match = matchCensusAreas({ city: 'London', admin1Code: 'QC' }, GEOGRAPHIES);
    expect(ids(match)).toEqual(['ca-pr-24', 'ca-country']);
    expect(match.notes.join(' ')).toMatch(/No census subdivision named “London”/);
    expect(match.notes.join(' ')).toMatch(/No postal code/);
  });

  it('reports a name shared by several subdivisions', () => {
    const match = matchCensusAreas({ city: 'Murray Harbour', admin1Code: 'PE' }, GEOGRAPHIES);
    expect(match.otherSubdivisions).toHaveLength(1);
    expect(match.notes.join(' ')).toMatch(/names 2 census subdivisions/);
  });

  it('gives the province code from the province, else the postal code', () => {
    expect(provinceCodeOf({ admin1Code: 'bc', postalCode: 'N6A 1J3' })).toBe('59');
    expect(provinceCodeOf({ postalCode: 'h2x1y4' })).toBe('24');
    expect(provinceCodeOf({ postalCode: 'X1A 2P7' })).toBeNull(); // X is both Nunavut and the Northwest Territories
    expect(provinceCodeOf({})).toBeNull();
  });
});

describe('series', () => {
  it('compares monthly values with the same month a year earlier and annual values with the previous one', () => {
    const latest = latestPoint(NHPI)!;
    expect(latest).toEqual({ date: '2026-10', value: 136.3, status: null });
    expect(comparisonPoint(NHPI, latest)?.date).toBe('2025-10');
    const income = LONDON_CSD.series[2];
    expect(comparisonPoint(income, latestPoint(income)!)?.date).toBe('2015');
  });

  it('skips unpublished values and keeps their status', () => {
    const withGap = series('x', 't', [['2024', 5, null], ['2025', null, 'x']]);
    expect(latestPoint(withGap)?.date).toBe('2024');
    expect(shareSeries(withGap, series('x', 't', [['2024', 0, null], ['2025', 10, null]])).points).toEqual([['2024', null, '..'], ['2025', null, 'x']]);
  });

  it('prefers the newest of several tables publishing one metric', () => {
    expect(newestSeries(findSeries(LONDON_CSD, 'population'))?.source).toBe('17-10-0155-01');
  });

  it('takes each highlight from the most local area that publishes it', () => {
    const areas = [LONDON_CSD, LONDON_CMA];
    expect(pickHighlight(highlight('income'), areas)?.area.id).toBe('ca-csd-3539036');
    expect(pickHighlight(highlight('nhpi'), areas)?.area.id).toBe('ca-cma-555');
    expect(pickHighlight(highlight('rent'), areas)).toBeNull();
  });

  it('computes shares only from two published counts of one table', () => {
    const owners = pickHighlight(highlight('owners'), [LONDON_CMA])!;
    expect(owners.kind).toBe('share');
    expect(owners.latest.value).toBeCloseTo((139065 / 222240) * 100, 6);
    expect(pickHighlight(highlight('shelter-cost'), [LONDON_CMA])!.latest.value).toBeCloseTo((48980 / 220905) * 100, 6);
  });

  it('groups an area’s series by the topic of their source table', () => {
    const manifest = { datasets: [
      { table: '18-10-0205-01', topic: 'prices' }, { table: '34-10-0130-01', topic: 'rent' },
      { table: '98-10-0239-01', topic: 'ownership' }, { table: '98-10-0252-01', topic: 'affordability' },
    ] } as StatcanManifest;
    expect(groupAreaSeries(LONDON_CMA, manifest, STATCAN_TOPIC_ORDER).map((topic) => [topic.topic, topic.groups.map((g) => g.series.length)]))
      .toEqual([['prices', [1]], ['rent', [1]], ['affordability', [2]], ['ownership', [3]]]);
  });
});

describe('figures by source', () => {
  // Titles as published in the Statistics Canada manifest.
  const DATASETS = [
    { table: '18-10-0205-01', title: 'New housing price index, monthly' },
    { table: '34-10-0130-01', title: 'Canada Mortgage and Housing Corporation, vacancy rates, row and apartment structures of three units and over, privately initiated in census metropolitan areas, weighted average' },
    { table: '34-10-0154-01', title: 'Canada Mortgage and Housing Corporation, housing starts, under construction and completions in selected census metropolitan areas, monthly' },
    { table: '98-10-0239-01', title: 'Structural type of dwelling by tenure: Canada, provinces and territories, census metropolitan areas and census agglomerations' },
    { table: '98-10-0252-01', title: null },
  ];

  it('shows CMHC’s tables (republished by Statistics Canada) under CMHC and every other table under Statistics Canada', () => {
    expect(DATASETS.map(publisherOf)).toEqual(['statcan', 'cmhc', 'cmhc', 'statcan', 'statcan']);
    expect([...publisherTables(DATASETS, 'cmhc')]).toEqual(['34-10-0130-01', '34-10-0154-01']);
  });

  it('names each key figure by the publisher of the tables it uses, and the overview by existing figures', () => {
    const publishers = new Map(DATASETS.map((dataset) => [dataset.table, publisherOf(dataset)]));
    const checked = STATCAN_HIGHLIGHTS.flatMap((h) => {
      const value = pickHighlight(h, [LONDON_CMA]);
      return value ? value.sources.map((table) => [h.id, publishers.get(table), h.publisher]) : [];
    });
    expect(checked.map(([id]) => id)).toEqual(['nhpi', 'vacancy', 'owners', 'shelter-cost']);
    for (const [, used, declared] of checked) expect(used).toBe(declared);
    expect(STATCAN_HIGHLIGHTS.filter((h) => h.publisher === 'cmhc').map((h) => h.id)).toEqual(['rent', 'vacancy', 'starts']);
    expect(STATCAN_OVERVIEW.map((id) => STATCAN_HIGHLIGHTS.find((h) => h.id === id)?.id)).toEqual(STATCAN_OVERVIEW);
  });

  it('splits an area’s series by table and leaves out areas without any', () => {
    const cmhc = seriesFromTables([LONDON_CSD, LONDON_CMA], publisherTables(DATASETS, 'cmhc'));
    expect(cmhc.map((area) => [area.id, area.series.map((s) => s.source)])).toEqual([['ca-cma-555', ['34-10-0130-01']]]);
    const statcan = seriesFromTables([LONDON_CSD, LONDON_CMA], publisherTables(DATASETS, 'statcan'));
    expect(statcan.map((area) => [area.id, area.series.length])).toEqual([['ca-cma-555', 6]]);
    expect(LONDON_CMA.series).toHaveLength(7);
  });

  it('lists every published value newest first, with unpublished dates that carry a status', () => {
    const withGap = series('rental_vacancy_rate', '34-10-0130-01', [['2023', 1.7, null], ['2024', null, 'F'], ['2025', 3.8, 'E']], {}, 'Rate');
    expect(publishedEntries(withGap)).toEqual([
      { date: '2025', value: 3.8, status: 'E', moe: null },
      { date: '2024', value: null, status: 'F', moe: null },
      { date: '2023', value: 1.7, status: null, moe: null },
    ]);
    const months = series('home_value_index', 'zhvi/zip', [['2026-08', null, null], ['2026-09', 452000, null], ['2026-10', 453000, null, 900]], {}, 'Dollars');
    expect(publishedEntries(months).map((entry) => [entry.date, entry.moe])).toEqual([['2026-10', 900], ['2026-09', null]]);
  });
});

describe('calculated highlights', () => {
  // London CMA, published values (34-10-0154-01, 98-10-0256-01, 98-10-0058-01).
  const STARTS: StatSeries['points'] = [['2024-11', 191, null], ['2024-12', 462, null], ['2025-01', 54, null], ['2025-02', 89, null], ['2025-03', 153, null],
    ['2025-04', 71, null], ['2025-05', 53, null], ['2025-06', 361, null], ['2025-07', 396, null], ['2025-08', 124, null], ['2025-09', 1102, null], ['2025-10', 189, null],
    ['2025-11', 326, null], ['2025-12', 188, null], ['2026-01', 377, null], ['2026-02', 61, null], ['2026-03', 560, null], ['2026-04', 967, null], ['2026-05', 131, null],
    ['2026-06', 373, null], ['2026-07', 180, null], ['2026-08', 213, null], ['2026-09', 223, null], ['2026-10', 159, null]];
  const london: CensusArea = {
    ...GEOGRAPHIES[2],
    series: [
      series('housing_starts', '34-10-0154-01', STARTS, { 'Type of unit': 'Total units' }, 'Units'),
      series('median_owner_estimated_dwelling_value', '98-10-0256-01', [['2021', 548000, null]], { 'Structural type of dwelling': 'Total - Structural type of dwelling' }, 'Dollars'),
      series('median_household_total_income', '98-10-0058-01', [['2015', 70000, null], ['2020', 79500, null]], {}, 'Dollars'),
    ],
  };

  it('totals the last 12 months and the 12 months before', () => {
    const starts = pickHighlight(highlight('starts'), [london])!;
    expect(starts.kind).toBe('sum12');
    expect(starts.latest).toEqual({ date: '2026-10', value: 3758, status: null });
    expect(starts.previous).toEqual({ date: '2025-10', value: 3245, status: null });
    expect(starts.sources).toEqual(['34-10-0154-01']);
    const withActivity = { ...london, series: [...london.series, series('housing_under_construction', '34-10-0154-01', [['2026-10', 5903, null]], { 'Type of unit': 'Total units' }, 'Units')] };
    expect(pickHighlight(highlight('starts'), [withActivity])?.alongside?.point).toEqual({ date: '2026-10', value: 5903, status: null });
  });

  it('leaves a 12-month total unavailable when a month is unpublished', () => {
    const gap = STARTS.map(([date, value]): StatSeries['points'][number] => [date, date === '2026-05' ? null : value, date === '2026-05' ? 'x' : null]);
    expect(pickHighlight(highlight('starts'), [{ ...london, series: [series('housing_starts', '34-10-0154-01', gap, { 'Type of unit': 'Total units' }, 'Units')] }])).toBeNull();
  });

  it('divides values of one area and lists both tables', () => {
    const ratio = pickHighlight(highlight('value-to-income'), [london])!;
    expect(ratio.latest.value).toBeCloseTo(548000 / 79500, 6);
    expect(ratio.sources).toEqual(['98-10-0256-01', '98-10-0058-01']);
    expect(ratio.divisorDate).toBe('2020');
  });

  it('takes the newest population figure, not the most local older count', () => {
    const fsa: CensusArea = { ...GEOGRAPHIES[5], series: [series('population', '98-10-0019-01', [['2021', 13810, null]], {}, 'Persons')] };
    expect(pickHighlight(highlight('population'), [fsa, LONDON_CSD])?.area.id).toBe('ca-csd-3539036');
  });
});
