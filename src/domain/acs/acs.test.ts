import { describe, expect, it } from 'vitest';
import type { CensusArea, StatSeries } from '@/domain/statistics/models';
import { pickHighlight, highlightFor, observedPoints } from '@/domain/statistics/series';
import { acsComparisonArea, acsLevelLabel, cityKey, matchPlace, orderAcsAreas, placeBaseName, stateFipsOf, zipOf } from './areas';
import { ACS_HIGHLIGHTS } from './highlights';

// Values copied from the published ACS 5-year files (data/acs/public): Texas and the U.S., 2015–2019 and 2020–2024.
const series = (metric: string, source: string, points: StatSeries['points'], dimensions: Record<string, string> = {}, unit = 'Dollars'): StatSeries =>
  ({ metric, dimensions, unit, source, boundaries: '2024', points });
const TEXAS: CensusArea = {
  id: 'us-state-48', level: 'state', code: '48', name: 'Texas', parents: ['us-nation'],
  series: [
    series('median_home_value', 'B25077', [['2019', 172500, null, 355], ['2024', 283800, null, 738]]),
    series('median_household_income', 'B19013', [['2019', 61874, null, 208], ['2024', 78476, null, 263]]),
    series('rental_vacancy_rate', 'DP04', [['2024', 7.7, null, 0.1]], {}, 'Percent'),
    series('occupied_housing_units', 'B25003', [['2024', 6879255, null, 32101]], { Tenure: 'Owner occupied' }, 'Homes'),
    series('occupied_housing_units', 'B25003', [['2024', 10992816, null, 15813]], { Tenure: 'Total' }, 'Homes'),
  ],
};
const NATION: CensusArea = { id: 'us-nation', level: 'nation', code: '1', name: 'United States', parents: [], series: [] };
const ZCTA: CensusArea = {
  id: 'us-zcta-10007', level: 'zip_code_area', code: '10007', name: '10007', parents: ['us-county-36061', 'us-cbsa-35620', 'us-state-36', 'us-nation'],
  series: [series('median_home_value', 'B25077', [['2024', 2000000, '+', null]])],
};
const highlight = (id: string) => ACS_HIGHLIGHTS.find((h) => h.id === id)!;

describe('ACS areas for a location', () => {
  it('reads 5-digit ZIP codes and state codes', () => {
    expect(zipOf('78701')).toBe('78701');
    expect(zipOf('78701-1234')).toBe('78701');
    expect(zipOf('N6A 1J3')).toBeNull();
    expect(stateFipsOf('tx')).toBe('48');
    expect(stateFipsOf('ON')).toBeNull();
  });

  it('matches a city to its Census place, whatever the place type and abbreviations', () => {
    // Real place names from places/29.json and places/48.json.
    const missouri = [{ id: 'us-place-2938000', name: 'Kansas City city' }, { id: 'us-place-2965000', name: 'St. Louis city' }];
    expect(matchPlace('Kansas City', missouri).place?.id).toBe('us-place-2938000');
    expect(matchPlace('Saint Louis', missouri).place?.id).toBe('us-place-2965000');
    expect(matchPlace('Austin', [{ id: 'us-place-4805000', name: 'Austin city' }]).place?.id).toBe('us-place-4805000');
    expect(matchPlace('Dallas', missouri)).toEqual({ place: null, ambiguous: false });
    expect(placeBaseName('Juneau city and borough')).toBe('Juneau');
    expect(cityKey('Mt. Pleasant')).toBe(cityKey('Mount Pleasant'));
  });

  it('prefers an incorporated place to a CDP of the same name and reports real ties', () => {
    // Real names from places/06.json.
    const places = [{ id: 'us-place-0630987', name: 'Greenfield CDP' }, { id: 'us-place-0630994', name: 'Greenfield city' }];
    expect(matchPlace('Greenfield', places).place?.id).toBe('us-place-0630994');
    // places/27.json has two places named Fish Lake CDP.
    expect(matchPlace('Fish Lake', [{ id: 'us-place-2721190', name: 'Fish Lake CDP' }, { id: 'us-place-2721196', name: 'Fish Lake CDP' }])).toEqual({ place: null, ambiguous: true });
  });

  it('orders areas most local first and compares with the state, then the nation', () => {
    const ordered = orderAcsAreas([NATION, TEXAS, ZCTA, TEXAS]);
    expect(ordered.map((a) => a.id)).toEqual(['us-zcta-10007', 'us-state-48', 'us-nation']);
    expect(acsComparisonArea(ZCTA, ordered)?.id).toBe('us-state-48');
    expect(acsComparisonArea(TEXAS, ordered)?.id).toBe('us-nation');
    expect(acsComparisonArea(NATION, ordered)).toBeNull();
    expect(acsLevelLabel('zip_code_area')).toBe('ZIP code area');
  });
});

describe('ACS key figures', () => {
  it('keeps the margin of error and compares with the previous non-overlapping period', () => {
    const value = pickHighlight(highlight('home-value'), [TEXAS])!;
    expect(value.latest).toEqual({ date: '2024', value: 283800, status: null, moe: 738 });
    expect(value.previous?.date).toBe('2019');
    expect(observedPoints(value.series)).toHaveLength(2);
  });

  it('keeps an open-ended median as its published bound with the + status', () => {
    expect(pickHighlight(highlight('home-value'), [ZCTA, TEXAS])?.latest).toEqual({ date: '2024', value: 2000000, status: '+' });
  });

  it('divides values of one area and period and names both tables', () => {
    const ratio = highlightFor(highlight('value-to-income'), TEXAS)!;
    expect(ratio.latest.value).toBeCloseTo(283800 / 78476, 6);
    expect(ratio.sources).toEqual(['B25077', 'B19013']);
    expect(ratio.divisorDate).toBe('2024');
  });

  it('computes the ownership share from counts of one table', () => {
    const owners = highlightFor(highlight('owners'), TEXAS)!;
    expect(owners.kind).toBe('share');
    expect(owners.latest.value).toBeCloseTo((6879255 / 10992816) * 100, 6);
  });

  it('leaves figures the area does not publish unavailable', () => {
    expect(highlightFor(highlight('rent-2br'), TEXAS)).toBeNull();
    expect(highlightFor(highlight('vacancy'), ZCTA)).toBeNull();
  });
});
