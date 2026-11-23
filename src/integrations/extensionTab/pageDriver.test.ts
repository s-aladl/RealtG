// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { createExtensionTabDriver, NOT_AN_EXTENSION, TAB_CLOSED, type ExtensionChrome } from './pageDriver';
import type { PageRead } from './pageScripts';

const ZIP_1 = 'https://www.zillow.com/60657/';
const ZIP_2 = 'https://www.zillow.com/60657/2_p/';
const REDFIN_1 = 'https://www.redfin.com/zipcode/02108/';
const REDFIN_2 = 'https://www.redfin.com/zipcode/02108/page-2';

/** A fake Chrome: tabs in one window (id 1), scripts answered by `answer(op, url)`. */
function fakeChrome(answer: (op: string, url: string) => unknown = () => undefined) {
  const calls: string[] = [];
  const tabs = new Map<number, { url: string; windowId: number }>();
  let next = 1;
  const chrome: ExtensionChrome = {
    windows: {
      async update(windowId) { calls.push(`focus window ${windowId}`); },
    },
    tabs: {
      async create({ url, active }) {
        const tabId = next++;
        tabs.set(tabId, { url, windowId: 1 });
        calls.push(`open ${url}${active ? '' : ' (background)'}`);
        return { id: tabId, windowId: 1 };
      },
      async remove(tabId) {
        calls.push(`close ${tabId}`);
        tabs.delete(tabId);
      },
      async get(tabId) {
        const tab = tabs.get(tabId);
        if (!tab) throw new Error(`No tab with id: ${tabId}.`);
        return { id: tabId, windowId: tab.windowId };
      },
      async update(tabId, { url, active }) {
        if (active) calls.push(`show ${tabId}`);
        if (url) {
          calls.push(`go ${url}`);
          tabs.get(tabId)!.url = url;
        }
      },
    },
    scripting: {
      async executeScript({ target, args }) {
        const tab = tabs.get(target.tabId);
        if (!tab) throw new Error(`No tab with id: ${target.tabId}.`);
        const op = String(args?.[0]);
        if (op !== 'ready' && op !== 'read') calls.push(op);
        const result = answer(op, tab.url) ?? defaults(op, tab);
        return [{ result }];
      },
    },
  };
  const defaults = (op: string, tab: { url: string }) => {
    if (op === 'ready') return 'results';
    if (op === 'next') return 'none';
    if (op === 'zillowSnapshots') return ['<div id="panel">a</div>', '<div id="panel">b</div>'];
    if (op === 'read') return { html: `<html><body><p>${tab.url}</p></body></html>`, url: tab.url, status: 200 } satisfies PageRead;
    return true;
  };
  const closeAllTabs = () => tabs.clear();
  return { chrome, calls, closeAllTabs };
}

const signal = () => new AbortController().signal;
const driverFor = (chrome: ExtensionChrome | null) => createExtensionTabDriver({ chrome, sleep: async () => undefined, timeoutMs: 1000 });

describe('extension tab page driver', () => {
  it('opens the first page in a new active tab and returns Zillow scroll snapshots after the page', async () => {
    const fake = fakeChrome();
    const driver = driverFor(fake.chrome);
    const page = await driver.capture({ sourceId: 'zillow', url: ZIP_1, page: 1, navigation: 'initial' }, signal());
    expect(fake.calls).toEqual([`open ${ZIP_1}`, 'zillowSnapshots']);
    expect(page.url).toBe(ZIP_1);
    expect(page.httpStatus).toBe(200);
    expect(page.documents).toHaveLength(3);
    expect(page.documents[0].querySelector('p')?.textContent).toBe(ZIP_1);
    expect(page.documents[2].querySelector('#panel')?.textContent).toBe('b');
    await driver.close();
    expect(fake.calls.at(-1)).toBe('close 1'); // the tab, not the window
  });

  it("uses the site's pagination, and opens the address when there is no control", async () => {
    let moved = true;
    const fake = fakeChrome((op) => (op === 'next' ? (moved ? 'moved' : 'none') : undefined));
    const driver = driverFor(fake.chrome);
    await driver.capture({ sourceId: 'redfin', url: REDFIN_1, page: 1, navigation: 'initial' }, signal());
    const second = await driver.capture({ sourceId: 'redfin', url: REDFIN_2, page: 2, navigation: 'next' }, signal());
    expect(second.httpStatus).toBeNull(); // the page changed in place
    moved = false;
    await driver.capture({ sourceId: 'redfin', url: REDFIN_2, page: 2, navigation: 'next' }, signal());
    expect(fake.calls).toEqual([`open ${REDFIN_1}`, 'redfinScroll', 'next', 'redfinScroll', 'next', 'mark', `go ${REDFIN_2}`, 'redfinScroll']);
  });

  it('rereads the page shown after a verification, and brings the tab forward for the check', async () => {
    let verified = false;
    const fake = fakeChrome((op) => (op === 'ready' && !verified ? 'verification' : undefined));
    const driver = driverFor(fake.chrome);
    await driver.capture({ sourceId: 'zillow', url: ZIP_1, page: 1, navigation: 'initial' }, signal());
    expect(fake.calls).toEqual([`open ${ZIP_1}`, 'show 1', 'focus window 1']);
    verified = true;
    await driver.capture({ sourceId: 'zillow', url: ZIP_1, page: 1, navigation: 'reread' }, signal());
    expect(fake.calls.slice(3)).toEqual(['zillowSnapshots']);
  });

  it('opens a new tab when the person closed the previous one', async () => {
    const fake = fakeChrome();
    const driver = driverFor(fake.chrome);
    await driver.capture({ sourceId: 'zillow', url: ZIP_1, page: 1, navigation: 'initial' }, signal());
    fake.closeAllTabs();
    const retried = await driver.capture({ sourceId: 'zillow', url: ZIP_2, page: 2, navigation: 'next' }, signal());
    expect(retried.url).toBe(ZIP_2);
    expect(fake.calls.filter((call) => call.startsWith('open'))).toEqual([`open ${ZIP_1}`, `open ${ZIP_2}`]);
  });

  it('fails with a clear message when the tab closes while a page is read', async () => {
    const fake = fakeChrome((op) => { if (op === 'zillowSnapshots') fake.closeAllTabs(); return undefined; });
    const original = fake.chrome.scripting.executeScript;
    fake.chrome.scripting.executeScript = async (injection) => {
      const [result] = await original(injection);
      if (injection.args?.[0] === 'zillowSnapshots') throw new Error('No tab with id: 2.');
      return [result];
    };
    await expect(driverFor(fake.chrome).capture({ sourceId: 'zillow', url: ZIP_1, page: 1, navigation: 'initial' }, signal())).rejects.toThrow(TAB_CLOSED);
  });

  it('opens only checked result pages, and only inside the extension', async () => {
    const fake = fakeChrome();
    await expect(driverFor(fake.chrome).capture({ sourceId: 'zillow', url: 'https://evil.example/', page: 1, navigation: 'initial' }, signal())).rejects.toThrow(/Zillow/);
    expect(fake.calls).toEqual([]);
    await expect(driverFor(null).capture({ sourceId: 'zillow', url: ZIP_1, page: 1, navigation: 'initial' }, signal())).rejects.toThrow(NOT_AN_EXTENSION);
  });

  it('stops waiting when the collection is cancelled', async () => {
    const fake = fakeChrome();
    const controller = new AbortController();
    const original = fake.chrome.scripting.executeScript;
    fake.chrome.scripting.executeScript = async (injection) => {
      if (injection.args?.[0] === 'ready') { controller.abort(); return new Promise(() => undefined); }
      return original(injection);
    };
    await expect(driverFor(fake.chrome).capture({ sourceId: 'zillow', url: ZIP_1, page: 1, navigation: 'initial' }, controller.signal)).rejects.toThrow();
  });
});
