// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import type { CapturedPage } from '../core/types';
import { extractZillowPage, zillowHomeFromResult, zillowMetric, zillowPropertyUrl } from './extract';
import { zillowCollector } from './index';

const URL_1 = 'https://www.zillow.com/chicago-il-60657/';
const at = '2026-11-16T10:00:00.000Z';
const context = (page = 1) => ({ target: { zipcode: '60657' }, page, observedAt: at });
const doc = (html: string) => new DOMParser().parseFromString(html, 'text/html');
const captured = (...html: string[]): CapturedPage => ({ url: URL_1, documents: html.map(doc) });

function card(zpid = '123', price = '$600,000') {
  return `<article data-test="property-card"><a href="/homedetails/1-Example-St-Chicago-IL-60657/${zpid}_zpid/">
    <address data-test="property-card-addr">1 Example St, Chicago, IL 60657</address>
    <span data-test="property-card-price">${price}</span>
    <ul><li>2 bds</li><li>1.5 ba</li><li>1,200 sqft</li></ul>
    <img src="https://photos.zillowstatic.com/photo.jpg"></a></article>`;
}

const statePage = (results: unknown[], totalPages?: number) => {
  const data = { props: { pageProps: { searchPageState: { cat1: { searchResults: { listResults: results }, searchList: totalPages ? { totalPages } : {} } } } } };
  return `<div id="search-page-list-container"></div><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(data)}</script>`;
};

describe('Zillow page extraction', () => {
  it('reads rendered cards without inventing missing details', () => {
    const result = extractZillowPage(captured(`<div id="search-page-list-container">${card()}</div>`), context());
    expect(result.outcome).toBe('results');
    expect(result.homes).toHaveLength(1);
    const [home] = result.homes;
    expect(home.zpid).toBe('123');
    expect([home.price, home.beds, home.baths, home.square_feet]).toEqual([600000, 2, 1.5, 1200]);
    expect(home.currency).toBe('USD');
    expect(home.postal_code).toBe('60657');
    expect(home.images).toEqual(['https://photos.zillowstatic.com/photo.jpg']);
    expect(home.year_built).toBeNull();
    expect(home.days_on_zillow).toBeNull();
    expect(home.last_checked_at).toBe(at);
  });

  it('merges result JSON and cards by zpid', () => {
    const result = { zpid: '123', detailUrl: '/homedetails/1-Example-St-Chicago-IL-60657/123_zpid/', unformattedPrice: 600000, price: '$600K',
      hdpData: { homeInfo: { zpid: 123, bedrooms: 2, bathrooms: 1.5, livingArea: 1200, latitude: '41.9', longitude: '-87.6', homeType: 'CONDO', zipcode: '60657' } } };
    const { homes } = extractZillowPage(captured(statePage([result]) + card()), context());
    expect(homes).toHaveLength(1);
    expect(homes[0]).toMatchObject({ price: 600000, longitude: -87.6, property_type: 'CONDO' });
  });

  it('combines several scroll snapshots of a virtualised list', () => {
    const { homes } = extractZillowPage(captured(card('1'), card('2'), card('1')), context());
    expect(homes.map((h) => h.zpid).sort()).toEqual(['1', '2']);
  });

  it('ignores homepage recommendations', () => {
    const html = card().replace('data-test="property-card"', 'data-testid="home-rec-card-0"');
    expect(extractZillowPage(captured(html), context()).homes).toEqual([]);
  });

  it('does not guess missing or ranged values, and keeps a real zero bed count', () => {
    for (const value of ['—', '1-3 bds', '$500,000 - $600,000', 'From $100K', '$400,000+', Number.NaN, -1]) expect(zillowMetric(value)).toBeNull();
    expect(zillowMetric('C$649,000')).toBe(649000);
    const home = zillowHomeFromResult({ zpid: 2, beds: 0, price: 'Contact for price', area: null }, URL_1);
    expect(home.beds).toBe(0);
    expect(home.price).toBeNull();
    expect(home.listing_url).toBeNull();
  });

  it('treats Zillow zero sentinels as unavailable', () => {
    const home = zillowHomeFromResult({ zpid: 4, unformattedPrice: 0, area: 0, beds: 0, yearBuilt: 0, latLong: { latitude: 0, longitude: 0 } }, URL_1);
    expect(home.beds).toBe(0);
    expect([home.price, home.square_feet, home.year_built, home.latitude, home.longitude]).toEqual([null, null, null, null, null]);
  });

  it('keeps ZIP leading zeros and blocks external or script links', () => {
    const home = zillowHomeFromResult({ zpid: 3, addressZipcode: '02108', detailUrl: 'https://evil.example/3_zpid/' }, URL_1);
    expect(home.postal_code).toBe('02108');
    expect(home.listing_url).toBeNull();
    expect(zillowPropertyUrl('javascript:alert(1)', URL_1)).toBeNull();
  });

  it('follows numbered pagination links and falls back to the page count in the data', () => {
    const pagination = '<nav role="navigation"><a aria-current="page">1</a><a href="/60657/2_p/">2</a><a href="/60657/3_p/">3</a></nav>';
    expect(extractZillowPage(captured(card() + pagination), context())).toMatchObject({ hasNextPage: true, lastPage: 3 });
    expect(extractZillowPage(captured(card() + '<nav role="navigation"><a href="/60657/">1</a><a aria-current="page">2</a></nav>'), context(2)))
      .toMatchObject({ hasNextPage: false });
    expect(extractZillowPage(captured(statePage([], 4) + card()), context(2))).toMatchObject({ hasNextPage: true, lastPage: 4 });
  });

  it('reads Canadian homes: postal codes, and "$" as CAD on a Canadian search', () => {
    const torontoCard = card('77', '$899,000').replace('1 Example St, Chicago, IL 60657', '301 Front St W, Toronto, ON M5V2X3').replace('Chicago-IL-60657', 'Toronto-ON-M5V2X3');
    const canada = { target: { country: 'CA' as const, zipcode: null, region: 'ON', city: 'Toronto' }, page: 1, observedAt: at };
    const [home] = extractZillowPage({ url: 'https://www.zillow.com/toronto-on/', documents: [doc(torontoCard)] }, canada).homes;
    expect(home).toMatchObject({ price: 899000, currency: 'CAD', state: 'ON', city: 'Toronto', postal_code: 'M5V 2X3' });
    // "C$" is Canadian on any search; "$" stays USD on a US search.
    expect(zillowHomeFromResult({ zpid: 5, price: 'C$649,000' }, URL_1).currency).toBe('CAD');
    expect(zillowHomeFromResult({ zpid: 5, price: '$649,000' }, URL_1).currency).toBe('USD');
  });

  it('recognises empty results, verification pages and unknown layouts', () => {
    expect(extractZillowPage(captured('<div id="search-page-list-container">No matching homes found</div>'), context()).outcome).toBe('empty');
    expect(extractZillowPage(captured('<div id="px-captcha"></div><p>Press &amp; Hold to confirm you are a human</p>'), context()).outcome).toBe('verification');
    expect(extractZillowPage(captured('<p>Something else</p>'), context()).outcome).toBe('unrecognized');
  });

  it('builds page URLs and rejects a redirect to the homepage', () => {
    expect(zillowCollector.pageUrl({ zipcode: '02108' }, 1)).toBe('https://www.zillow.com/02108/');
    expect(zillowCollector.pageUrl({ zipcode: '02108' }, 3)).toBe('https://www.zillow.com/02108/3_p/');
    expect(zillowCollector.isExpectedDestination('https://www.zillow.com/', { zipcode: '02108' }, 1)).toBe(false);
    expect(zillowCollector.isExpectedDestination('https://www.zillow.com/boston-ma-02108/', { zipcode: '02108' }, 1)).toBe(true);
  });
});
