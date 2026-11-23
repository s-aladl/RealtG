/**
 * `PageDriver` for the Chrome extension: each collection opens the result page
 * in a new tab of the dashboard's window, so the person can watch it and
 * complete a verification check there. The site's pagination is used from that tab,
 * and the rendered HTML comes back to the app, where the collectors parse it
 * with `DOMParser` (inert: scripts do not run and images do not load).
 *
 * The page runs in the person's own Chrome profile (their cookies and
 * sign-ins), not a separate automated browser.
 */
import type { CapturedPage, PageDriver, PageRequest } from '@/collectors/core/types';
import { pageScript, type PageRead, type PageScriptOp } from './pageScripts';
import { checkedPageUrl } from './pageUrls';

/** The part of the `chrome` extension API this driver uses. */
export interface ExtensionChrome {
  windows: {
    update(windowId: number, options: { focused?: boolean; drawAttention?: boolean }): Promise<unknown>;
  };
  tabs: {
    create(options: { url: string; active?: boolean }): Promise<{ id?: number; windowId?: number }>;
    get(tabId: number): Promise<{ id?: number; windowId?: number }>;
    update(tabId: number, options: { url?: string; active?: boolean }): Promise<unknown>;
    remove(tabId: number): Promise<void>;
  };
  scripting: {
    executeScript(injection: { target: { tabId: number }; func: (...args: never[]) => unknown; args?: unknown[] }): Promise<{ result?: unknown }[]>;
  };
}

/** The extension API when the app runs as an extension page; null in an ordinary web page. */
export function extensionChrome(): ExtensionChrome | null {
  const api = (globalThis as { chrome?: Partial<ExtensionChrome> }).chrome;
  return api?.windows && api.tabs && api.scripting ? (api as ExtensionChrome) : null;
}

export interface ExtensionTabOptions {
  /** Defaults to the global `chrome`; null behaves like an ordinary web page. */
  chrome?: ExtensionChrome | null;
  parse?: (html: string) => ParentNode;
  /** How long to wait for a page's results (default 45 s). */
  timeoutMs?: number;
  /** Pause before checking a page that is still loading again. */
  sleep?: (ms: number) => Promise<void>;
}

export const NOT_AN_EXTENSION = 'Collecting listings needs the PropertyScout Chrome extension. Build it with `npm run build`, load the `dist` folder '
  + 'at chrome://extensions (Developer mode → Load unpacked), and open PropertyScout from its toolbar button.';
export const TAB_CLOSED = 'The collection tab was closed. Pages already read are kept; resume to continue.';

const parseHtml = (html: string): ParentNode => new DOMParser().parseFromString(html, 'text/html');
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Rejects as soon as `signal` aborts, even while the page is still working. */
function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

export function createExtensionTabDriver(options: ExtensionTabOptions = {}): PageDriver {
  const parse = options.parse ?? parseHtml;
  const timeoutMs = options.timeoutMs ?? 45_000;
  const sleep = options.sleep ?? wait;
  let tabId: number | null = null;

  const api = (): ExtensionChrome => {
    const chrome = options.chrome === undefined ? extensionChrome() : options.chrome;
    if (!chrome) throw new Error(NOT_AN_EXTENSION);
    return chrome;
  };

  async function tabOpen(): Promise<boolean> {
    if (tabId === null) return false;
    try {
      await api().tabs.get(tabId);
      return true;
    } catch {
      tabId = null;
      return false;
    }
  }

  /** Runs `pageScript` in the collection tab; undefined when the page went away meanwhile (e.g. it navigated). */
  async function run<T>(op: PageScriptOp, source: string, page: number, wait = 0): Promise<T | undefined> {
    if (tabId === null) throw new Error(TAB_CLOSED);
    try {
      const [frame] = await api().scripting.executeScript({ target: { tabId }, func: pageScript, args: [op, source, page, wait] });
      return frame?.result as T | undefined;
    } catch (error) {
      if (!(await tabOpen())) throw new Error(TAB_CLOSED, { cause: error });
      return undefined; // the document was replaced or cannot be scripted yet (still loading)
    }
  }

  async function open(url: string) {
    const chrome = api();
    if (await tabOpen()) {
      await run('mark', '', 0); // so the old document is never mistaken for the new one
      await chrome.tabs.update(tabId!, { url });
      return;
    }
    // A new, active tab in the current window (the dashboard's), so the person sees the site.
    const created = await chrome.tabs.create({ url, active: true });
    if (created.id === undefined) throw new Error('Chrome did not open the collection tab.');
    tabId = created.id;
  }

  /** 'results', 'empty', 'verification', or '' when nothing appeared in time. */
  async function waitUntilReady(source: string, signal: AbortSignal): Promise<string> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const state = await abortable(run<string>('ready', source, 0, Math.max(0, deadline - Date.now())), signal);
      if (state || Date.now() >= deadline) return state ?? '';
      await sleep(250);
    }
  }

  return {
    async capture(request: PageRequest, signal: AbortSignal): Promise<CapturedPage> {
      const chrome = api();
      const url = checkedPageUrl(request.sourceId, request.url, request.page);
      const source = request.sourceId;
      let loaded = true; // a new document, whose HTTP status applies
      if (!(await tabOpen())) {
        await open(url); // a first page, or a tab that was closed: open the page itself
      } else if (request.navigation === 'reread') {
        loaded = false;
      } else if (request.navigation === 'next' && (await abortable(run<string>('next', source, request.page, timeoutMs), signal)) === 'moved') {
        loaded = false;
      } else {
        await open(url); // initial, direct, or no usable pagination control
      }

      const state = await waitUntilReady(source, signal);
      if (state === 'verification' && tabId !== null) {
        // Bring the tab forward for the check.
        const tab = await chrome.tabs.get(tabId).catch(() => null);
        await chrome.tabs.update(tabId, { active: true }).catch(() => undefined);
        if (tab?.windowId !== undefined) await chrome.windows.update(tab.windowId, { focused: true, drawAttention: true }).catch(() => undefined);
      }
      const documents: ParentNode[] = [];
      if (state === 'results' && source === 'zillow') {
        const snapshots = await abortable(run<string[] | null>('zillowSnapshots', source, 0), signal);
        if (!snapshots) throw new Error('The Zillow result list did not finish scrolling; the page would be incomplete.');
        documents.push(...snapshots.map(parse));
      } else if (state === 'results' && source === 'redfin') {
        await abortable(run('redfinScroll', source, 0), signal);
      }
      const read = await abortable(run<PageRead>('read', source, 0), signal);
      if (!read) throw new Error(`Page ${request.page} could not be read from the collection tab.`);
      return { url: read.url, httpStatus: loaded ? read.status : null, documents: [parse(read.html), ...documents] };
    },

    async close() {
      const id = tabId;
      tabId = null;
      if (id !== null) await api().tabs.remove(id).catch(() => undefined);
    },
  };
}
