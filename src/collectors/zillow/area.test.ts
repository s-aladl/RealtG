// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { squareAround } from '@/domain/geo/geometry';
import type { SourceQuery } from '@/domain/sources/models';
import { collectionTarget } from '@/services/collection/coordinator';
import { CollectionSession } from '../core/session';
import type { CheckpointStore, CollectionCheckpoint, PageDriver, PageRequest } from '../core/types';
import { redfinCollector } from '../redfin';
import { parseRedfinResultsPath, redfinCanadaPageUrl, redfinCitySlug, redfinPageUrl } from '../redfin/extract';
import { zillowCanadaCityPath, zillowSquareUrl } from './area';
import { zillowCollector } from './index';

const doc = (html: string) => new DOMParser().parseFromString(html, 'text/html');
const centre = { lat: 42.3753026, lng: -83.0801815 };
const card = (zpid: string) => `<article data-test="property-card"><a href="/homedetails/${zpid}-Example-St-Detroit-MI-48202/${zpid}_zpid/">
  <address>${zpid} Example St, Detroit, MI 48202</address><span data-test="property-card-price">$100,000</span></a></article>`;
const query = (overrides: Partial<SourceQuery> = {}): SourceQuery => ({ locationKey: 'us-zip-48202', locationId: 'us-zip-48202', radius: null, countryCode: 'US', admin1Code: null, label: '48202', ...overrides });

describe('square search areas', () => {
  it('is a square of the chosen size around the centre', () => {
    for (const size of [1, 2, 3, 5]) {
      const box = squareAround(centre, size);
      expect((box.north - box.south) * 110.574).toBeCloseTo(size, 6);
      expect((box.east - box.west) * 111.32 * Math.cos((centre.lat * Math.PI) / 180)).toBeCloseTo(size, 6);
      expect((box.north + box.south) / 2).toBeCloseTo(centre.lat, 10);
    }
  });

  it('gives every source the same target: the ZIP area, or one square around a ZIP or an address', () => {
    expect(collectionTarget(query(), 'Zillow')).toEqual({ country: 'US', zipcode: '48202' });
    const square = collectionTarget(query({ radius: { value: 2, unit: 'km' }, center: centre }), 'Zillow');
    expect(square).toEqual({ country: 'US', zipcode: '48202', squareKm: 2, bounds: squareAround(centre, 2) });
    const london = { lat: 42.97866, lng: -81.21474 };
    expect(collectionTarget(query({ locationId: 'ca-pt-42.97866_-81.21474-n6a1j3', countryCode: 'CA', admin1Code: 'ON', city: 'London', center: london, radius: { value: 1, unit: 'km' } }), 'Redfin'))
      .toEqual({ country: 'CA', zipcode: null, region: 'ON', city: 'London', squareKm: 1, bounds: squareAround(london, 1) });
    const address = collectionTarget(query({ locationId: 'us-pt-42.35000_-83.06000-48202', radius: { value: 1, unit: 'km' }, center: { lat: 42.35, lng: -83.06 }, postalCode: '48202' }), 'Zillow');
    expect(address).toMatchObject({ zipcode: '48202', squareKm: 1 });
    expect(() => collectionTarget(query({ radius: { value: 2, unit: 'km' } }), 'Zillow')).toThrow('position');
    expect(() => collectionTarget(query({ locationId: 'us-pt-42.35000_-83.06000', center: { lat: 42.35, lng: -83.06 } }), 'Zillow')).toThrow('search size');
    expect(() => zillowCollector.pageUrl({ country: 'CA', zipcode: null, squareKm: 1, bounds: squareAround(centre, 1) }, 1)).toThrow('city, province');
  });

  it('builds Zillow map searches with mapBounds only and page numbers', () => {
    const box = squareAround(centre, 2);
    const first = new URL(zillowSquareUrl(box, 2, 1));
    expect(first.pathname).toBe('/homes/for_sale/');
    expect(JSON.parse(first.searchParams.get('searchQueryState')!)).toEqual({ pagination: {}, isMapVisible: true, isListVisible: true, mapBounds: box, mapZoom: 15, filterState: { sort: { value: 'globalrelevanceex' } } });
    const third = new URL(zillowCollector.pageUrl({ zipcode: null, squareKm: 2, bounds: box }, 3));
    expect(third.pathname).toBe('/homes/for_sale/3_p/');
    expect(JSON.parse(third.searchParams.get('searchQueryState')!).pagination).toEqual({ currentPage: 3 });
    expect(zillowCollector.pageUrl({ zipcode: '48202' }, 2)).toBe('https://www.zillow.com/48202/2_p/');
  });

  it('builds Redfin viewport searches in the site format and checks the destination', () => {
    const box = { north: 42.38627, south: 42.36829, east: -83.06397, west: -83.09605 };
    expect(redfinPageUrl('48202', 1, box)).toBe('https://www.redfin.com/zipcode/48202/filter/viewport=42.38627:42.36829:-83.06397:-83.09605');
    expect(redfinCollector.pageUrl({ zipcode: '48202', squareKm: 2, bounds: box }, 2)).toBe('https://www.redfin.com/zipcode/48202/filter/viewport=42.38627:42.36829:-83.06397:-83.09605/page-2');
    expect(parseRedfinResultsPath('/zipcode/48202/filter/viewport=1:0:1:0/page-4')).toEqual({ area: 'zipcode/48202', filter: 'viewport=1:0:1:0', page: 4 });
    expect(parseRedfinResultsPath('/on/london/filter/viewport=1:0:1:0/page-2')).toEqual({ area: 'on/london', filter: 'viewport=1:0:1:0', page: 2 });
    expect(parseRedfinResultsPath('/ON/London/200-Queens-Ave/home/9')).toBeNull();
    const target = { zipcode: '48202', squareKm: 2, bounds: box };
    expect(redfinCollector.isExpectedDestination('https://www.redfin.com/zipcode/48202/filter/viewport=42.386:42.368:-83.064:-83.096/page-2', target, 2)).toBe(true);
    expect(redfinCollector.isExpectedDestination('https://www.redfin.com/zipcode/48202/page-2', target, 2)).toBe(false);
    expect(() => redfinCollector.pageUrl({ zipcode: null, squareKm: 1, bounds: box }, 1)).toThrow('ZIP code');
  });

  it('builds Zillow Canada searches on the city path with mapBounds, like the site', () => {
    const toronto = { west: -79.4613568815918, east: -79.31973624560547, south: 43.62178187999328, north: 43.7668748648962 };
    const target = { country: 'CA' as const, zipcode: null, region: 'ON', city: 'Toronto', squareKm: 2, bounds: toronto };
    const first = new URL(zillowCollector.pageUrl(target, 1));
    expect(`${first.origin}${first.pathname}`).toBe('https://www.zillow.com/toronto-on/');
    const state = JSON.parse(first.searchParams.get('searchQueryState')!);
    expect(state).toMatchObject({ pagination: {}, isMapVisible: true, isListVisible: true, mapBounds: toronto, filterState: { sort: { value: 'globalrelevanceex' } } });
    expect(state.regionSelection).toBeUndefined();
    const second = new URL(zillowCollector.pageUrl(target, 2));
    expect(second.pathname).toBe('/toronto-on/2_p/');
    expect(JSON.parse(second.searchParams.get('searchQueryState')!).pagination).toEqual({ currentPage: 2 });
    expect(zillowCanadaCityPath('Saint-Jérôme', 'QC')).toBe('saint-jerome-qc');
  });

  it('builds Redfin Canada city searches with the viewport filter, like the site', () => {
    const london = { north: 43.01423, south: 42.94309, east: -81.19658, west: -81.23289 };
    const target = { country: 'CA' as const, zipcode: null, region: 'ON', city: 'London', squareKm: 5, bounds: london };
    expect(redfinCollector.pageUrl(target, 1)).toBe('https://www.redfin.ca/on/london/filter/viewport=43.01423:42.94309:-81.19658:-81.23289');
    expect(redfinCollector.pageUrl(target, 2)).toBe('https://www.redfin.ca/on/london/filter/viewport=43.01423:42.94309:-81.19658:-81.23289/page-2');
    expect(redfinCanadaPageUrl('QC', 'Montréal', 1, london)).toMatch(/^https:\/\/www\.redfin\.ca\/qc\/montreal\/filter\//);
    expect(redfinCitySlug('Richmond Hill')).toBe('richmond-hill');
    expect(redfinCollector.isExpectedDestination('https://www.redfin.ca/on/london/filter/viewport=43.014:42.943:-81.197:-81.233/page-2', target, 2)).toBe(true);
    expect(redfinCollector.isExpectedDestination('https://www.redfin.com/on/london/filter/viewport=43.014:42.943:-81.197:-81.233', target, 1)).toBe(false);
    expect(redfinCollector.isExpectedDestination('https://www.redfin.ca/on/toronto/filter/viewport=43.014:42.943:-81.197:-81.233', target, 1)).toBe(false);
    expect(() => redfinCollector.pageUrl({ ...target, city: null }, 1)).toThrow('city');
  });

  it('keeps only the results Zillow reports, dropping its "nearby"/recommended padding', async () => {
    const box = squareAround(centre, 1);
    const target = { zipcode: '48202', squareKm: 1, bounds: box };
    const real = ['1', '2', '3', '4'].map(card).join('');
    const padding = ['11', '12', '13', '14', '15', '16'].map(card).join('');
    const withData = `<script type="application/json">${JSON.stringify({ props: { searchPageState: { cat1: {
      searchList: { totalResultCount: 4, totalPages: 1 },
      searchResults: { listResults: ['1', '2', '3', '4'].map((z) => ({ zpid: z, detailUrl: `/homedetails/${z}-Example-St-Detroit-MI-48202/${z}_zpid/` })) } } } } })}</script>`;
    const withLabelOnly = '<span class="result-count">4 results</span>';
    const run = async (html: string[]) => {
      let page = 0;
      const driver: PageDriver = { async capture(request) { return { url: request.url, documents: [doc(html[page++] ?? '')] }; }, async close() {} };
      const store: CheckpointStore = { load: async () => undefined, save: async () => {}, remove: async () => {} };
      const records = await new CollectionSession({ collector: zillowCollector, driver, checkpoints: store, query: query(), target, resume: false, options: { delayMs: 0 } }).run(new AbortController().signal);
      return records.map((r) => r.sourceListingId).sort();
    };
    expect(await run([withData + real + padding])).toEqual(['1', '2', '3', '4']);
    expect(await run([withLabelOnly + real + padding])).toEqual(['1', '2', '3', '4']);
    // Across pages: 5 results in all, so page 2 adds one real home and its padding is dropped.
    const pager = '<nav role="navigation"><a aria-current="page">1</a><a href="#">2</a></nav>';
    expect(await run([withLabelOnly.replace('4', '5') + real + pager, withLabelOnly.replace('4', '5') + card('5') + padding])).toEqual(['1', '2', '3', '4', '5']);
    // Without a reported count, nothing is dropped.
    expect(await run([real + padding])).toHaveLength(10);
  });

  it('collects every page of a square and resumes only the same square', async () => {
    const box = squareAround(centre, 3);
    const target = { zipcode: '48202', squareKm: 3, bounds: box };
    const requests: PageRequest[] = [];
    const driver: PageDriver = {
      async capture(request) {
        requests.push(request);
        const pagination = request.page === 1 ? '<nav role="navigation"><a aria-current="page">1</a><a href="#">2</a></nav>' : '';
        return { url: request.url, documents: [doc(card(String(request.page)) + pagination)] };
      },
      async close() {},
    };
    const saved = new Map<string, CollectionCheckpoint>();
    const store: CheckpointStore = { load: async (id) => saved.get(id), save: async (c) => void saved.set(c.id, structuredClone(c)), remove: async (id) => void saved.delete(id) };
    const records = await new CollectionSession({ collector: zillowCollector, driver, checkpoints: store, query: query(), target, resume: false, options: { delayMs: 0 } }).run(new AbortController().signal);
    expect(records.map((r) => r.sourceListingId).sort()).toEqual(['1', '2']);
    expect(requests.map((r) => [r.page, r.navigation])).toEqual([[1, 'initial'], [2, 'next']]);
    expect(JSON.parse(new URL(requests[0].url).searchParams.get('searchQueryState')!).mapBounds).toEqual(box);

    saved.set('us-zip-48202::zillow', { id: 'us-zip-48202::zillow', sessionId: 'old', sourceId: 'zillow', query: query(), target, nextPage: 2, pagesRead: [{ page: 1, url: 'u', homes: 1 }],
      lastPage: 2, homes: [], fingerprints: [], startedAt: 't', updatedAt: 't', error: null });
    requests.length = 0;
    await new CollectionSession({ collector: zillowCollector, driver, checkpoints: store, query: query(), target: { zipcode: '48202', squareKm: 1, bounds: squareAround(centre, 1) }, resume: true, options: { delayMs: 0 } })
      .run(new AbortController().signal);
    expect(requests[0]).toMatchObject({ page: 1, navigation: 'initial' }); // a different square starts over
  });
});
