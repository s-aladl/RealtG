/**
 * Code that runs inside the result page, in the collection tab, through
 * `chrome.scripting.executeScript`. Chrome serialises each function on its own,
 * so they must be self-contained: no imports, no outer variables or helpers.
 *
 * They only control the page (wait for results, use the site's pagination,
 * scroll virtualised lists) and return HTML. Listing extraction stays in
 * `src/collectors`, which parses that HTML in the app.
 */

export type PageScriptOp = 'mark' | 'ready' | 'next' | 'zillowSnapshots' | 'redfinScroll' | 'read';

export interface PageRead {
  html: string;
  url: string;
  /** HTTP status of the document's own navigation, when Chrome reports it. */
  status: number | null;
}

/**
 * - `mark`: flag the current document, so `ready` ignores it until a new document has loaded.
 * - `ready`: wait (up to `timeoutMs`) for 'results', 'empty' or 'verification'; '' if none appeared.
 * - `next`: use the site's own control for results page `page`: 'moved', 'none' (no control) or 'timeout'.
 * - `zillowSnapshots`: the results panel's HTML at each scroll position (Zillow's list is virtualised), or null.
 * - `redfinScroll`: scroll the results panel and page to the end so every card renders.
 * - `read`: the rendered page (`PageRead`).
 */
export async function pageScript(op: PageScriptOp, source: string, page: number, timeoutMs: number): Promise<unknown> {
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const STALE = 'data-propertyscout-stale';
  const ZILLOW_RESULTS = '#search-page-list-container, [data-testid="search-list-container"], .search-page-list-container, #grid-search-results';
  const ZILLOW_PAGINATION = 'nav[role="navigation"], nav[aria-label*="agination"], .search-pagination, [class*="Pagination"]';
  const REDFIN_CARDS = 'tr.tableRow, .bp-Homecard, .HomeCard, .HomeCardContainer, [data-rf-test-name="basicNode-homeCard"]';
  const text = (root: Element | null | undefined) => (root as HTMLElement | null | undefined)?.innerText ?? root?.textContent ?? '';
  const visible = (element: Element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden';
  const usable = (element: Element) => visible(element) && !element.hasAttribute('disabled') && element.getAttribute('aria-disabled') !== 'true';
  const hrefs = (selector: string) => [...document.querySelectorAll(selector)].map((link) => link.getAttribute('href')).sort().join('|');

  const verification = () => Boolean(document.querySelector('#px-captcha, [id^="px-captcha"], .g-recaptcha, iframe[src*="captcha"], iframe[src*="challenge"], #challenge-form'))
    || /press\s*(?:&|and)\s*hold|verify\s+(?:that\s+)?you(?:'|’)?\s*(?:are|re)\s+(?:a\s+)?(?:human|not a robot)|are you a (?:robot|human)|access to this page has been denied/i.test(text(document.body));

  /** Identifies the listings shown, to notice when another page has rendered. */
  const fingerprint = (): string => {
    if (source === 'zillow') return hrefs('#search-page-list-container a[href*="_zpid"], #grid-search-results a[href*="_zpid"]');
    return [...document.querySelectorAll(REDFIN_CARDS)].flatMap((card) => [...card.querySelectorAll('a[href*="/home/"]')].map((link) => link.getAttribute('href'))).sort().join('|');
  };

  const state = (): string => {
    if (!document.documentElement || document.documentElement.hasAttribute(STALE)) return '';
    if (source === 'zillow') {
      const results = document.querySelector(ZILLOW_RESULTS);
      if (results?.querySelector('article, .list-card')) return 'results';
      if (/\b(?:0 (?:homes|results)|no (?:matching )?(?:homes|results) (?:found|match))\b/i.test(text(results))) return 'empty';
    } else if (source === 'redfin') {
      if ([...document.querySelectorAll(REDFIN_CARDS)].some((card) => card.querySelector('a[href*="/home/"]'))) return 'results';
      if ([...document.querySelectorAll('script[type="application/ld+json"]')].some((script) => (script.textContent ?? '').includes('/home/'))) return 'results';
      if (/\b(?:0 homes?|no (?:homes|results|listings) (?:found|match))\b/i.test(text(document.body))) return 'empty';
    }
    return verification() ? 'verification' : '';
  };

  /** The site's own control that shows results page `page`, if one is shown. */
  const nextControl = (): HTMLElement | null => {
    let candidates: Element[] = [];
    if (source === 'zillow') {
      const label = String(page);
      // Scoped to the results pagination, never the homepage's recommendation carousel.
      candidates = [...document.querySelectorAll(ZILLOW_PAGINATION)].flatMap((nav) => [...nav.querySelectorAll('a, [role="link"]')])
        .filter((link) => (link.getAttribute('aria-label') ?? link.textContent ?? '').trim() === label || (link.textContent ?? '').trim() === label);
      candidates.push(...document.querySelectorAll(`a[title="Page ${label}"], a[aria-label="Page ${label}"]`));
      candidates = candidates.filter((link) => link.getAttribute('aria-current') !== 'page');
    } else if (source === 'redfin') {
      candidates = [...document.querySelectorAll('button.PageArrow__direction--next:not(.PageArrow--hidden)')];
    }
    return (candidates.find(usable) as HTMLElement | undefined) ?? null;
  };

  const urlPage = () => Number(location.pathname.match(/\/page-(\d+)\/?$/)?.[1] ?? 1);

  switch (op) {
    case 'mark':
      document.documentElement?.setAttribute(STALE, '');
      return true;
    case 'ready': {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const current = state();
        if (current || Date.now() >= deadline) return current;
        await sleep(500);
      }
    }
    case 'next': {
      const control = nextControl();
      if (!control) return 'none';
      const before = fingerprint();
      control.scrollIntoView({ block: 'center' });
      control.click();
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        await sleep(300);
        const now = fingerprint();
        if (now && now !== before && (source !== 'redfin' || urlPage() === page)) return 'moved';
      }
      return 'timeout';
    }
    case 'zillowSnapshots': {
      await sleep(2000); // let the first cards settle before scrolling
      const snapshots: string[] = [];
      const positions = new Set<string>();
      let stable = 0;
      for (let step = 0; step < 60; step++) {
        const html = document.querySelector(ZILLOW_RESULTS)?.outerHTML ?? '';
        if (html && !snapshots.includes(html)) snapshots.push(html);
        let panel = document.querySelector(ZILLOW_RESULTS);
        while (panel && !(panel.scrollHeight > panel.clientHeight + 5 && /(auto|scroll)/.test(getComputedStyle(panel).overflowY))) panel = panel.parentElement;
        const scrolling = panel ?? document.scrollingElement ?? document.documentElement;
        scrolling.scrollBy(0, Math.max(500, scrolling.clientHeight * 0.8));
        const position = [scrolling.scrollTop, scrolling.scrollHeight, scrolling.clientHeight].join('|');
        stable = positions.has(position) ? stable + 1 : 0;
        positions.add(position);
        await sleep(700); // lazy cards render after each step
        if (stable >= 2) return snapshots;
      }
      return null;
    }
    case 'redfinScroll': {
      await sleep(3000);
      const pagination = document.querySelector('.SearchPagination, .Pagination');
      // The results can scroll independently of the outer page beside the map.
      for (let panel = pagination?.parentElement; panel; panel = panel.parentElement) {
        if (/(auto|scroll)/.test(getComputedStyle(panel).overflowY)) panel.scrollTo(0, panel.scrollHeight);
      }
      window.scrollTo(0, document.scrollingElement?.scrollHeight ?? document.body.scrollHeight);
      await sleep(2000);
      return true;
    }
    case 'read': {
      const navigation = performance.getEntriesByType('navigation')[0] as (PerformanceEntry & { responseStatus?: number }) | undefined;
      const doctype = document.doctype ? `<!DOCTYPE ${document.doctype.name}>` : '';
      const read: PageRead = { html: doctype + document.documentElement.outerHTML, url: location.href, status: navigation?.responseStatus || null };
      return read;
    }
  }
}
