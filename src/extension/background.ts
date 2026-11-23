/**
 * The extension's service worker. Its only job is the toolbar button: it shows
 * the PropertyScout app tab (the extension page `index.html`), opening one if
 * none is open. Everything else, collection included, runs in that app tab.
 */
interface BackgroundChrome {
  action: { onClicked: { addListener(listener: () => void): void } };
  runtime: {
    getURL(path: string): string;
    getContexts(filter: { contextTypes: string[] }): Promise<{ tabId: number; windowId: number; documentUrl?: string }[]>;
  };
  tabs: {
    create(options: { url: string }): Promise<unknown>;
    update(tabId: number, options: { active: boolean }): Promise<unknown>;
  };
  windows: { update(windowId: number, options: { focused: boolean }): Promise<unknown> };
}

const chrome = (globalThis as unknown as { chrome: BackgroundChrome }).chrome;

async function showApp() {
  const app = chrome.runtime.getURL('index.html');
  const [open] = (await chrome.runtime.getContexts({ contextTypes: ['TAB'] }))
    .filter((context) => context.tabId >= 0 && context.documentUrl?.startsWith(app));
  if (!open) {
    await chrome.tabs.create({ url: app });
    return;
  }
  await chrome.tabs.update(open.tabId, { active: true });
  await chrome.windows.update(open.windowId, { focused: true });
}

chrome.action.onClicked.addListener(() => { void showApp(); });
