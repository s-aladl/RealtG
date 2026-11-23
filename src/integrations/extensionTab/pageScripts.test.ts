// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { pageScript, type PageRead } from './pageScripts';

const show = (html: string) => { document.body.innerHTML = html; };

afterEach(() => {
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('data-propertyscout-stale');
});

describe('scripts run in the collection tab', () => {
  it('recognises Zillow and Redfin results, empty searches and verification pages', async () => {
    show('<div id="search-page-list-container"><article><a href="/homedetails/1_zpid/">1 Main St</a></article></div>');
    expect(await pageScript('ready', 'zillow', 0, 0)).toBe('results');
    show('<div class="HomeCardContainer"><a href="/MI/Detroit/1-Main-St-48202/home/123">1 Main St</a></div>');
    expect(await pageScript('ready', 'redfin', 0, 0)).toBe('results');
    show('<div id="search-page-list-container">No matching results found</div>');
    expect(await pageScript('ready', 'zillow', 0, 0)).toBe('empty');
    show('<div id="px-captcha"></div><p>Press &amp; Hold to confirm you are a human</p>');
    expect(await pageScript('ready', 'redfin', 0, 0)).toBe('verification');
    show('<p>Loading…</p>');
    expect(await pageScript('ready', 'zillow', 0, 0)).toBe('');
  });

  it('ignores a document marked before navigating away from it', async () => {
    show('<div class="HomeCardContainer"><a href="/MI/Detroit/1-Main-St-48202/home/123">1 Main St</a></div>');
    await pageScript('mark', '', 0, 0);
    expect(await pageScript('ready', 'redfin', 0, 0)).toBe('');
  });

  it('reports no pagination control when the site shows none', async () => {
    show('<div id="search-page-list-container"><article></article></div>');
    expect(await pageScript('next', 'zillow', 2, 0)).toBe('none');
    expect(await pageScript('next', 'redfin', 2, 0)).toBe('none');
  });

  it('returns the rendered page and its address', async () => {
    show('<main>results</main>');
    const read = (await pageScript('read', 'zillow', 0, 0)) as PageRead;
    expect(read.html).toContain('<main>results</main>');
    expect(read.url).toBe(location.href);
  });
});
