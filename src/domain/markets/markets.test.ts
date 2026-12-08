import { describe, expect, it } from 'vitest';
import type { CensusArea } from '@/domain/statistics/models';
import { pickHighlight } from '@/domain/statistics/series';
import { acsAreaIdFor, citySlug, marketComparisonArea, matchMarketCity, orderMarketAreas } from './areas';
import { ACTIVITY_HIGHLIGHTS, PRICE_HIGHLIGHTS } from './highlights';
import { appreciation, differenceFrom, expandArea, expandSeries, latestCommonMonth, median, newestObservedMonth, priceToRent, priceToRentSeries, shiftMonth, summarizeListings } from './indicators';
import type { PublishedMarketArea } from './models';

// Values copied from the published Zillow Research files (statistics server, version 20261207T220344Z):
// ZIP code 78701 (Austin, TX), October 2015 to October 2026, and its rent index from May 2016.
const ZHVI_78701 = [552497, 556090, 557544, 557204, 557439, 559011, 560567, 561567, 561338, 560496, 559184, 558577, 560123, 563272, 566755, 569076, 571498, 574186, 576985, 578155,
  578648, 578571, 577891, 577551, 577902, 578604, 579030, 578406, 578122, 579877, 582521, 586608, 588529, 589772, 590462, 591273, 591714, 591905, 592235, 592229, 590415, 588523, 588132,
  589866, 591836, 592957, 593598, 593937, 595322, 597861, 600677, 603558, 605993, 609231, 610861, 610860, 609489, 608363, 609945, 613651, 620309, 626902, 634162, 639941, 646420, 653409,
  663162, 675905, 690219, 703548, 713003, 718643, 723316, 730348, 740510, 757311, 780290, 809050, 834069, 855819, 871556, 881130, 878767, 869339, 858773, 848555, 836865, 823831, 811998,
  801702, 792758, 786457, 779852, 773892, 768257, 765877, 761514, 756454, 750467, 746221, 740775, 734900, 729349, 722085, 713552, 705528, 703222, 705770, 707035, 703515, 696746, 692763,
  691494, 690309, 686015, 679595, 671720, 666471, 664588, 666652, 671970, 675496, 677850, 677556, 678104, 676171, 669513, 659539, 650162, 646673, 646662, 648504, 648246];
const ZORI_78701 = [2581, 2658, 2610, 2607, null, 2545, 2520, 2498, 2513, 2524, 2584, 2621, 2653, 2658, 2671, 2674, 2660, 2624, 2598, 2626, 2644, 2692, 2676, 2687, 2693, 2751, 2805, 2831,
  2822, 2853, 2885, 2890, 2887, 2887, 2918, 2889, 2877, 2857, 2860, 2836, 2833, 2820, 2860, 2849, 2861, 2827, 2865, 2849, 2816, 2728, 2699, 2674, 2625, 2582, 2563, 2633, 2720, 2840, 2902,
  2995, 3071, 3176, 3281, 3314, 3343, 3310, 3319, 3292, 3318, 3350, 3427, 3472, 3544, 3566, 3583, 3506, 3405, 3333, 3305, 3329, 3303, 3318, 3327, 3350, 3343, 3307, 3280, 3222, 3177, 3112,
  3090, 3085, 3096, 3088, 3095, 3092, 3115, 3120, 3148, 3140, 3118, 3086, 3068, 3069, 3070, 3099, 3122, 3156, 3162, 3161, 3144, 3149, 3155, 3140, 3105, 3081, 3108, 3164, 3198, 3172, 3128,
  3133, 3177, 3227, 3234, 3212];

const ZIP: PublishedMarketArea = {
  id: 'us-zip-78701', level: 'zip_code', code: '78701', name: '78701', parents: ['us-city-48-austin', 'us-county-48453', 'us-metro-394355', 'us-state-48', 'us-nation'],
  series: [
    { metric: 'home_value_index', dimensions: {}, unit: 'Dollars', source: 'zhvi/zip', start: '2015-10', values: ZHVI_78701 },
    { metric: 'rent_index', dimensions: {}, unit: 'Dollars', source: 'zori/zip', start: '2016-05', values: ZORI_78701 },
    { metric: 'home_value_forecast', dimensions: { Horizon: '12 months' }, unit: 'Percent', source: 'zhvf/zip', start: '2027-10', values: [-2.3] },
  ],
};
const TEXAS: PublishedMarketArea = {
  id: 'us-state-48', level: 'state', code: '48', name: 'Texas', parents: ['us-nation'],
  series: [{ metric: 'home_value_index', dimensions: {}, unit: 'Dollars', source: 'zhvi/state', start: '2026-08', values: [294704, 294558, 294311] }],
};

describe('Market areas', () => {
  it('names cities as the statistics server does', () => {
    expect(citySlug('St. Louis')).toBe('saint-louis');
    expect(citySlug('Mt Morris')).toBe(citySlug('Mount Morris'));
    expect(citySlug('Cañon City')).toBe('canon-city');
    expect(citySlug("Coeur d'Alene")).toBe('coeur-d-alene');
    expect(citySlug('Winston-Salem')).toBe('winston-salem');
  });

  it('chooses among cities of the same name only by county', () => {
    // cities/37.json of the published Zillow files: two Fairviews in North Carolina.
    const cities = [{ id: 'us-city-37-fairview-37021', name: 'Fairview', county: 'Buncombe County' }, { id: 'us-city-37-fairview-37179', name: 'Fairview', county: 'Union County' },
      { id: 'us-city-37-asheville', name: 'Asheville', county: 'Buncombe County' }];
    expect(matchMarketCity('Asheville', null, cities)).toEqual({ city: cities[2], ambiguous: false });
    expect(matchMarketCity('Fairview', 'Union County', cities).city?.id).toBe('us-city-37-fairview-37179');
    expect(matchMarketCity('Fairview', null, cities)).toEqual({ city: null, ambiguous: true });
    expect(matchMarketCity('Charlotte', null, cities)).toEqual({ city: null, ambiguous: false });
  });

  it('orders areas most local first and compares with the state', () => {
    const areas = orderMarketAreas([expandArea(TEXAS), expandArea(ZIP), expandArea(TEXAS)]);
    expect(areas.map((a) => a.id)).toEqual(['us-zip-78701', 'us-state-48']);
    expect(marketComparisonArea(areas[0], areas)?.id).toBe('us-state-48');
    expect(marketComparisonArea(areas[1], areas)).toBeNull();
  });

  it('pairs areas with the Census Bureau’s for value-to-income figures', () => {
    expect(acsAreaIdFor({ id: 'us-zip-78701', level: 'zip_code', code: '78701' }, 'zillow')).toBe('us-zcta-78701');
    expect(acsAreaIdFor({ id: 'us-county-48453', level: 'county', code: '48453' }, 'zillow')).toBe('us-county-48453');
    expect(acsAreaIdFor({ id: 'us-metro-12420', level: 'metro_area', code: '12420' }, 'redfin')).toBe('us-cbsa-12420');
    expect(acsAreaIdFor({ id: 'us-metro-394355', level: 'metro_area', code: '394355' }, 'zillow')).toBeNull(); // Zillow's own region id
    expect(acsAreaIdFor({ id: 'us-city-48-austin', level: 'city', code: '10221' }, 'zillow')).toBeNull();
  });
});

describe('Published series', () => {
  it('expands consecutive months and keeps unpublished months empty', () => {
    const rent = expandSeries(ZIP.series[1]);
    expect(rent.points.slice(0, 5)).toEqual([['2016-05', 2581, null], ['2016-06', 2658, null], ['2016-07', 2610, null], ['2016-08', 2607, null], ['2016-09', null, null]]);
    expect(rent.points.at(-1)).toEqual(['2026-10', 3212, null]);
    expect(shiftMonth('2026-11', 2)).toBe('2027-01');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
  });
});

describe('Key figures', () => {
  it('never compares counts of homes with a larger area', () => {
    // A ZIP code's 230 homes for sale say nothing next to Texas's 150,444; shares, ratios and days do compare.
    expect([...PRICE_HIGHLIGHTS, ...ACTIVITY_HIGHLIGHTS].filter((h) => h.count).map((h) => h.metric)).toEqual(['inventory', 'new_listings', 'homes_sold']);
  });
});

describe('Freshness', () => {
  it('reports the newest observed month, leaving out forecasts that run ahead of the data', () => {
    // The live Zillow release: values to October 2026, forecasts to October 2027.
    expect(newestObservedMonth([
      { topic: 'values', lastDate: '2026-10' }, { topic: 'rent', lastDate: '2026-10' }, { topic: 'forecast', lastDate: '2027-10' },
    ])).toBe('2026-10');
    expect(newestObservedMonth([{ topic: 'activity', lastDate: '2026-09' }, { topic: 'prices', lastDate: '2026-10' }])).toBe('2026-10');
    expect(newestObservedMonth([{ topic: 'forecast', lastDate: '2027-10' }])).toBeNull();
    expect(newestObservedMonth([])).toBeNull();
  });
});

describe('Calculated figures', () => {
  const area = expandArea(ZIP);
  const [value, rent] = area.series;

  it('appreciation from the same month 1, 5 and 10 years earlier', () => {
    const year = appreciation(value, 1)!;
    expect([year.from.date, year.from.value, year.to.date, year.to.value]).toEqual(['2025-10', 671970, '2026-10', 648246]);
    expect(year.change).toBeCloseTo(-3.5305, 3);
    const five = appreciation(value, 5)!;
    expect(five.from).toMatchObject({ date: '2021-10', value: 723316 });
    expect(five.change).toBeCloseTo(-10.3786, 3);
    expect(five.annualized).toBeCloseTo(-2.1677, 3);
    expect(appreciation(value, 10)!.change).toBeCloseTo(15.7328, 3);
    expect(appreciation(value, 20)).toBeNull(); // the series starts in 2015 here: no value to compare with
  });

  it('price to rent and gross yield for the newest month both publish', () => {
    expect(latestCommonMonth(value, rent)).toBe('2026-10');
    const ratio = priceToRent(value, rent)!;
    expect(ratio.ratio).toBeCloseTo(16.8183, 3);
    expect(ratio.grossYield).toBeCloseTo(5.9459, 3);
    const history = priceToRentSeries(value, rent);
    expect(history[0].date).toBe('2016-05');
    expect(history.some((point) => point.date === '2016-09')).toBe(false); // no rent published that month
  });

  it('listings compared with a benchmark', () => {
    const summary = summarizeListings([
      { askingPrice: 625_000, interiorAreaSqft: 1250 }, { askingPrice: 899_000, interiorAreaSqft: null }, { askingPrice: 475_000, interiorAreaSqft: 950 }, { askingPrice: null, interiorAreaSqft: 800 },
    ]);
    expect(summary).toEqual({ count: 3, medianPrice: 625_000, sizedCount: 2, medianPricePerSqft: 500 });
    expect(differenceFrom(625_000, 648_246)).toBeCloseTo(-3.586, 2);
    expect(differenceFrom(1, 0)).toBeNull();
    expect(median([])).toBeNull();
  });

  it('benchmarks come from the most local area that publishes them', () => {
    const zhvi = PRICE_HIGHLIGHTS.find((h) => h.id === 'zhvi')!;
    const picked = pickHighlight(zhvi, orderMarketAreas([expandArea(TEXAS), area]))!;
    expect([picked.area.id, picked.latest.value, picked.previous?.value]).toEqual(['us-zip-78701', 648246, 671970]);
    const rentTile = PRICE_HIGHLIGHTS.find((h) => h.id === 'rent')!;
    expect(pickHighlight(rentTile, [expandArea(TEXAS)])).toBeNull();
  });
});

describe('Area shape', () => {
  it('keeps the published area fields', () => {
    const area: CensusArea = expandArea(ZIP);
    expect([area.id, area.level, area.parents.length, area.series.length]).toEqual(['us-zip-78701', 'zip_code', 5, 3]);
  });
});
