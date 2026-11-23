// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import type { CapturedPage } from '../core/types';
import { extractRedfinPage, redfinNumber, redfinPageUrl } from './extract';
import { redfinCollector } from './index';
import { resultPage } from '../testing/redfinFixtures';

const at = '2026-11-16T10:00:00.000Z';
const doc = (html: string) => new DOMParser().parseFromString(html, 'text/html');
const extract = (html: string, zipcode = '01234', page = 1) =>
  extractRedfinPage({ url: redfinPageUrl(zipcode, page), documents: [doc(html)] } satisfies CapturedPage, { target: { zipcode }, page, observedAt: at });

describe('Redfin page extraction', () => {
  it('reads the ZIP from the request and keeps leading zeros', () => {
    for (const zipcode of ['02108', '60657', '90210', '99501']) {
      const result = extract(resultPage({ zipcode, nextPage: 2 }), zipcode);
      expect(result.homes[0].postal_code).toBe(zipcode);
      expect(result).toMatchObject({ outcome: 'results', hasNextPage: true, lastPage: 2 });
    }
    expect(redfinPageUrl('02108', 1)).toBe('https://www.redfin.com/zipcode/02108/');
    expect(redfinPageUrl('02108', 3)).toBe('https://www.redfin.com/zipcode/02108/page-3');
  });

  it('reads the table layout', () => {
    const { homes } = extract(resultPage({ nextPage: 2 }));
    expect(homes).toHaveLength(1);
    expect(homes[0]).toMatchObject({ price: 600000, beds: 2, baths: 2.5, square_feet: 1400, days_on_redfin: 107, neighborhood: 'Downtown', last_checked_at: at });
    expect(homes[0].raw_fields?.unknown).toBe('Keep this value');
  });

  it('reads legacy grid cards and ignores nested wrappers', () => {
    const { homes } = extract(`<div class="HomeCardContainer"><div class="HomeCard">
      <a class="homeAddressV2" href="/MA/Boston/5-Example-St-02108/home/987">5 Example St, Boston, MA 02108</a>
      <div class="homecardV2Price">$750,000</div><div class="HomeStatsV2">
      <span class="stats">3 beds</span><span class="stats">2.5 baths</span><span class="stats">1,500 sq ft</span>
      </div></div></div>`, '02108');
    expect(homes).toHaveLength(1);
    expect([homes[0].price, homes[0].beds, homes[0].baths, homes[0].square_feet]).toEqual([750000, 3, 2.5, 1500]);
  });

  it('does not guess locked or ambiguous numbers', () => {
    for (const value of ['� sq ft', '—', '$500,000–$600,000', '2-3 beds', 'Contact for price', '9'.repeat(400)]) expect(redfinNumber(value)).toBeNull();
    const { homes } = extract(resultPage({ sqft: '�', beds: 'Studio' }));
    expect(homes[0].square_feet).toBeNull();
    expect(homes[0].beds).toBe(0);
  });

  it('enriches the table row with its card and JSON-LD without duplicating the home', () => {
    const html = resultPage({ sqft: '—' }) + `
      <div class="TableViewHomecardSection"><div class="bp-Homecard">
        <a class="bp-Homecard__Address" href="/MA/Test/1-Main-St-01234/home/123">1 Main St, Test, MA 01234</a>
        <span class="bp-Homecard__Price--value">$600,000</span>
        <span class="bp-Homecard__Stats--sqft">� sq ft</span>
        <img src="https://ssl.cdn-redfin.com/photo.jpg">
      </div><div class="TableViewHomecardContent__ListingRemarks">A home &amp; garden.</div>
      <span data-rf-test-name="homecard-amenities-year-built">1999</span></div>
      <script type="application/ld+json">[
        {"@type":["Residence","House"],"url":"https://www.redfin.com/MA/Test/1-Main-St-01234/home/123",
         "numberOfRooms":8,"geo":{"latitude":42.1,"longitude":-71.2},"floorSize":{"unitCode":"FTK"}},
        {"@type":"Event","url":"https://www.redfin.com/MA/Test/1-Main-St-01234/home/123","name":"Open house"}
      ]</script>`;
    const { homes } = extract(html);
    expect(homes).toHaveLength(1);
    expect(homes[0].beds).toBe(2); // numberOfRooms is not bedrooms
    expect(homes[0].square_feet).toBeNull();
    expect(homes[0].longitude).toBe(-71.2);
    expect(homes[0].description).toBe('A home & garden.');
    expect(homes[0].raw_fields?.['homecard-amenities-year-built']).toBe('1999');
    expect(homes[0].images).toEqual([{ attribute: 'src', value: 'https://ssl.cdn-redfin.com/photo.jpg' }]);
  });

  it('limits pagination to the same ZIP and site and ignores a disabled or hidden Next arrow', () => {
    const html = resultPage() + `<a href="https://evil.example/zipcode/01234/page-99">Bad</a>
      <a href="/zipcode/99999/page-3">Other ZIP</a><a href="/zipcode/01234/page-2">Next</a>
      <button class="PageArrow__direction--next" disabled>Next</button>`;
    expect(extract(html)).toMatchObject({ lastPage: 2, hasNextPage: true });
    const last = resultPage({ homeId: '3' }) + '<button class="PageArrow__direction--next PageArrow--hidden" aria-label="next">Next</button>';
    expect(extract(last, '01234', 3)).toMatchObject({ hasNextPage: false, lastPage: null });
  });

  it('reads redfin.ca pages: Canadian postal codes, CAD prices and city pagination', () => {
    const url = 'https://www.redfin.ca/on/london/filter/viewport=43.01423:42.94309:-81.19658:-81.23289';
    const html = `<table><tbody><tr class="tableRow">
      <td class="col_address"><a href="/ON/London/200-Queens-Ave-N6A-1J3/home/123" title="200 Queens Ave, London, ON N6A 1J3">200 Queens Ave</a></td>
      <td class="col_price">$649,000</td><td class="col_beds">3</td></tr></tbody></table>
      <a href="/on/london/filter/viewport=43.01423:42.94309:-81.19658:-81.23289/page-2">2</a>
      <a href="/on/toronto/filter/viewport=1:0:1:0/page-9">elsewhere</a>`;
    const result = extractRedfinPage({ url, documents: [doc(html)] }, { target: { country: 'CA', zipcode: null, region: 'ON', city: 'London' }, page: 1, observedAt: at });
    expect(result).toMatchObject({ outcome: 'results', hasNextPage: true, lastPage: 2 });
    expect(result.homes[0]).toMatchObject({ listing_url: 'https://www.redfin.ca/ON/London/200-Queens-Ave-N6A-1J3/home/123', price: 649000, currency: 'CAD',
      postal_code: 'N6A 1J3', state: 'ON', city: 'London', street_address: '200 Queens Ave' });
  });

  it('recognises verification and unknown pages', () => {
    expect(extract('<html><body>Please verify you are human</body></html>').outcome).toBe('verification');
    expect(extract('<html><body>Nothing here</body></html>').outcome).toBe('unrecognized');
    expect(extract('<html><body>0 homes</body></html>').outcome).toBe('empty');
  });

  it('accepts only the requested results page as the destination', () => {
    expect(redfinCollector.isExpectedDestination('https://www.redfin.com/zipcode/01234/page-2', { zipcode: '01234' }, 2)).toBe(true);
    expect(redfinCollector.isExpectedDestination('https://www.redfin.com/zipcode/01234/', { zipcode: '01234' }, 2)).toBe(false);
    expect(redfinCollector.isExpectedDestination('https://www.redfin.com/login', { zipcode: '01234' }, 1)).toBe(false);
  });
});
