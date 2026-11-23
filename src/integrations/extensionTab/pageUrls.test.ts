import { describe, expect, it } from 'vitest';
import { checkedPageUrl, PageUrlError } from './pageUrls';

const refused = (source: string, url: string, page: number) => expect(() => checkedPageUrl(source, url, page)).toThrow(PageUrlError);

describe('pages the extension may open', () => {
  it('opens Zillow and Redfin ZIP result pages with a matching page number only', () => {
    expect(checkedPageUrl('redfin', 'https://www.redfin.com/zipcode/02108/page-2', 2)).toBe('https://www.redfin.com/zipcode/02108/page-2');
    expect(checkedPageUrl('zillow', 'https://www.zillow.com/60657/2_p/', 2)).toBe('https://www.zillow.com/60657/2_p/');
    refused('redfin', 'https://www.redfin.com/zipcode/02108/page-2', 3);
    refused('redfin', 'https://evil.example/zipcode/02108/', 1);
    refused('redfin', 'https://www.redfin.com/login', 1);
    refused('redfin', 'https://www.zillow.com/02108/', 1);
    refused('redfin', 'https://www.redfin.com/zipcode/00000/', 1);
    refused('redfin', 'https://www.redfin.com/zipcode/02108/?x=1', 1);
    refused('redfin', 'http://www.redfin.com/zipcode/02108/', 1);
    refused('remax', 'https://www.remax.ca/on/london-real-estate', 1);
    refused('realtor', 'https://www.realtor.com/', 1);
    refused('zillow', 'https://www.zillow.com/60657/', 0);
  });

  it('accepts small Zillow square map searches only, and rebuilds their address', () => {
    const square = (state: unknown, path = '/homes/for_sale/') => `https://www.zillow.com${path}?searchQueryState=${encodeURIComponent(JSON.stringify(state))}`;
    const bounds = { north: 42.3909, south: 42.3729, east: -83.0689, west: -83.0932 };
    const good = { pagination: {}, isMapVisible: true, isListVisible: true, mapBounds: bounds, mapZoom: 15, filterState: { sort: { value: 'globalrelevanceex' } } };
    expect(checkedPageUrl('zillow', square(good), 1)).toBe(square(good));
    expect(checkedPageUrl('zillow', square({ ...good, pagination: { currentPage: 2 } }, '/homes/for_sale/2_p/'), 2)).toContain('/homes/for_sale/2_p/');
    expect(new URL(checkedPageUrl('zillow', square(good, '/toronto-on/'), 1)).pathname).toBe('/toronto-on/');
    expect(checkedPageUrl('zillow', square({ ...good, pagination: { currentPage: 3 } }, '/saint-jerome-qc/3_p/'), 3)).toContain('/saint-jerome-qc/3_p/');
    for (const [url, page] of [
      [square({ ...good, pagination: { currentPage: 2 } }), 1],
      [square({ ...good, mapBounds: { ...bounds, north: 43 } }), 1],
      [square({ ...good, regionSelection: [{ regionId: 1 }] }), 1],
      [square({ ...good, mapBounds: { ...bounds, east: 'x' } }), 1],
      [`${square(good)}&extra=1`, 1],
      [square(good, '/homes/for_rent/'), 1],
      [square(good, '/toronto-zz/'), 1],
      [square(good, '/toronto/'), 1],
    ] as const) refused('zillow', url, page);
  });

  it('accepts small Redfin viewport searches only', () => {
    const viewport = 'https://www.redfin.com/zipcode/48202/filter/viewport=42.38627:42.36829:-83.06397:-83.09605';
    expect(checkedPageUrl('redfin', viewport, 1)).toBe(viewport);
    expect(checkedPageUrl('redfin', `${viewport}/page-2`, 2)).toBe(`${viewport}/page-2`);
    for (const [url, page] of [
      [`${viewport}/page-2`, 1],
      ['https://www.redfin.com/zipcode/48202/filter/viewport=43.5:42.36829:-83.06397:-83.09605', 1],
      ['https://www.redfin.com/zipcode/48202/filter/viewport=42.36:42.38:-83.06397:-83.09605', 1],
      ['https://www.redfin.com/zipcode/48202/filter/property-type=house', 1],
      [`${viewport}?x=1`, 1],
    ] as const) refused('redfin', url, page);
  });

  it('accepts small Redfin Canada city viewport searches only', () => {
    const london = 'https://www.redfin.ca/on/london/filter/viewport=43.01423:42.94309:-81.19658:-81.23289';
    expect(checkedPageUrl('redfin', london, 1)).toBe(london);
    expect(checkedPageUrl('redfin', `${london}/page-3`, 3)).toBe(`${london}/page-3`);
    for (const url of [
      'https://www.redfin.ca/zz/london/filter/viewport=43.01423:42.94309:-81.19658:-81.23289',
      'https://www.redfin.ca/on/london',
      'https://www.redfin.ca/on/london/filter/viewport=44.5:42.94309:-81.19658:-81.23289',
      'https://www.redfin.ca/zipcode/48202/',
      'https://www.redfin.com/on/london/filter/viewport=43.01423:42.94309:-81.19658:-81.23289',
    ]) refused('redfin', url, 1);
  });
});
