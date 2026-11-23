# PropertyScout — Real Estate Search & Analytics (Canada + United States)

A private research dashboard: search an area, collect its for-sale listings from Zillow and Redfin into one deduplicated list, compare asking prices, see the area's official housing statistics, and keep saved searches and results in your browser.

PropertyScout is a Chrome extension. Its dashboard is an extension page, and it collects listings by opening the sites in a Chrome tab you can watch. It needs no server of ours; area statistics come from a separate statistics service. See **Architecture** below and `AGENTS.md`.

> **Connected data:** Zillow and Redfin for US ZIP codes and addresses; Zillow and Redfin Canada (redfin.ca) for Canadian addresses and postal codes. Area statistics come from Statistics Canada for Canadian locations and from the U.S. Census Bureau's American Community Survey for US locations. Completed sales are not available, so there are no valuation estimates. Nothing in the interface is generated or simulated.

## Installing

```bash
npm install
npm run build      # writes the extension to dist/
```

In Chrome, open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and select the `dist` folder. Click the PropertyScout toolbar button to open the dashboard in a tab. There is no sign-in. After rebuilding, click the reload icon on the extension's card (and reload the PropertyScout tab).

Area statistics come from the hosted statistics server, so the market tab works without running anything else (see Area statistics below).

**Your data stays in your browser.** Saved searches, saved properties, preferences, listing results, neighbourhood statistics and collection progress are stored in the extension's IndexedDB in this Chrome profile. Another profile or device has its own separate data. Removing the extension deletes it.

Development:

```bash
npm run dev        # rebuilds dist/ on every change (reload the extension)
npm run dev:web    # the dashboard alone on :5173 with hot reload, for UI work; it cannot collect listings
npm run typecheck
npm run lint
npm test
.\.venv\Scripts\python.exe -m unittest discover -s statistics-server -p "test_*.py"
```

## How collection works in the browser

Each search opens the site's result page in a **new tab** next to the dashboard, in the same window and your own Chrome profile (your cookies and sign-ins), and switches to it. Leave it open while the search runs; you can watch every page load, and switch back to the dashboard to follow progress. The extension waits for the results, scrolls the list (Zillow's list renders only as it scrolls), uses the site's own page buttons for the following pages, and sends the page HTML back to the dashboard, which extracts the listings. The tab closes when the source is done or stopped.

If a site asks you to verify that you are human, the tab is brought forward: complete the check there, then click **continue** in the sources panel. If you close the tab, the search stops with "Resume from page N"; resuming opens a new tab.

The extension asks for access to zillow.com, redfin.com and redfin.ca only, and only opens result pages of the searches you start.

## Collecting listings

Enter a US ZIP code, Canadian postal code or address, choose the area, and press **Search**: every enabled, connected source is collected, one tab at a time. Nothing else starts a search: choosing a size, picking a suggestion, or opening a saved or recent location (which shows its stored results) never does; use **Refresh all sources** in the sources panel to search a location again. The sources panel shows, for each source:

- **Page-by-page progress:** the page being read, pages read out of the pages shown by the site, and homes found so far.
- **A countdown before each following page** (5 seconds on Zillow, 8 on Redfin), like a person reading results.
- **Pause / Resume / Stop.** A pause takes effect once the current page has been read.
- **Verification alerts.** When a site shows a captcha or "press and hold" check, collection waits. Complete it in the collection tab and continue; the same page is read again.
- **Recovery.** Progress is saved after every page. After an error, a closed collection tab, Stop, or a reload of the dashboard, the source shows "Resume from page N" (or start over / discard).

**What to search:** type a US ZIP code, a Canadian postal code or a street address. ZIP and postal codes are suggested as you type; for an address choose **Find address** (or press Enter) to list matches. Picking a suggestion fills the box; the **Search** button then searches it. Search also works on typed text: a ZIP or postal code directly, or the best match for an address (an address that cannot be found shows a message and searches nothing). Addresses are geocoded with OpenStreetMap Nominatim, only on request, and remembered in the browser.

**Search area** (the picker under the search box), the same for **every source**:
- A **US ZIP code** searches its whole ZIP area; typing one selects "ZIP" automatically.
- An **address** or **Canadian postal code** searches a 1, 2, 3 or 5 km square centred on it (2 km by default; the last size you chose is remembered). Zillow searches the square as a map area (`mapBounds`): `zillow.com/homes/for_sale/?searchQueryState=…` in the US, and on the city's path in Canada, e.g. `zillow.com/toronto-on/?searchQueryState=…`. Redfin uses its viewport filter: `redfin.com/zipcode/<ZIP>/filter/viewport=N:S:E:W` in the US, and `redfin.ca/<province>/<city>/filter/viewport=N:S:E:W` in Canada. Province and city come from the geocoder. Canadian listings are kept in CAD and never combined with USD.

Each size is stored as its own location with its own unified list. Deleting a saved or recent search forgets the location completely: its stored results for every size and any interrupted collection are removed, and it does not come back under Recent searches.

Results replace a source's previous results only after every page has been read. A failed or partial collection keeps the previous complete results. No searches run on a timer.

Each location has **one unified, deduplicated listing list**: the same home found on Zillow and Redfin is shown once, with both prices and links (the canonical price rule is in `AGENTS.md`). The list is also stored per location. After each successful retrieval, the location's **asking-price statistics** are saved as a snapshot, shown under "Asking prices over time". These are asking prices, not sales.

Missing prices, bedroom/bath counts, sizes, coordinates, dates and property types stay unavailable rather than guessed. Averages and price per square foot use only observed values, count unique properties once, and never mix CAD and USD. The market analytics tab shows Statistics Canada area statistics for Canadian locations and U.S. Census Bureau ACS estimates for US locations (see Area statistics).

## Area statistics (statistics server)

The market analytics tab shows Statistics Canada statistics for Canadian locations (new housing price index, rents, vacancy, household income, shelter costs, ownership, assessment values, population, housing starts) and U.S. Census Bureau American Community Survey 5-year estimates for US locations (home values, rents, vacancy, household income, owner costs, homeownership, housing stock, population, with margins of error), for every census area containing the location.

They live in a separate service, [statistics-server/](statistics-server/README.md): the two imports, their databases, the published JSON files and a small read-only HTTP server (`serve.py`, Python standard library only). The app reads it over HTTP at `VITE_STATISTICS_URL`, by default the hosted server at `https://192-18-158-93.sslip.io/statistics`. To use another one (e.g. `npm run stats` locally on `http://127.0.0.1:8788`), set `VITE_STATISTICS_URL` in `.env` and rebuild; nothing else in the app changes.

```powershell
.\.venv\Scripts\python.exe statistics-server/statcan/importer.py update   # Statistics Canada: all tables, then only new releases
.\.venv\Scripts\python.exe statistics-server/acs/importer.py update       # ACS: needs CENSUS_API_KEY in statistics-server/.env
```

The Census API key is used only by the import and never reaches the browser. This product uses the Census Bureau Data API but is not endorsed or certified by the Census Bureau. Details: [STATCAN.md](statistics-server/STATCAN.md), [ACS.md](statistics-server/ACS.md).

## Architecture

```
public/manifest.json  The extension manifest (Manifest V3)
src/extension     The service worker: the toolbar button opens the dashboard tab
src/domain        Pure logic: models, merging/deduplication, filters, geography, area statistics (shared, Canada, US)
src/collectors    Zillow and Redfin collectors: DOM extraction + the page-by-page collection engine
src/storage       Storage driver abstraction (IndexedDB, in-memory) and the workspace repository
src/integrations  The collection tab driver (extensionTab), Nominatim geocoder, readers for the published statistics
src/services      App services: workspace (persistence), source manager, collection coordinator, geography, statistics
src/features      React UI
statistics-server/  Separate read-only service: census imports, their data and serve.py (see its README)
```

The collectors only use standard DOM APIs. The collection tab driver (`src/integrations/extensionTab`) opens and controls the tab with `chrome.tabs` and `chrome.scripting`, and returns rendered HTML that the collectors parse.

## Troubleshooting

- **"Collecting listings needs the PropertyScout Chrome extension"**: the dashboard was opened as an ordinary web page (e.g. `npm run dev:web`). Open it from the extension's toolbar button instead.
- **Collection seems slow or stuck**: leave the collection tab in front while it reads a page. Chrome slows down hidden pages, and some sites only render results that are on screen.
- **A source keeps failing with error pages or dropped connections**: the site is limiting automated requests. A failed page is retried once after 30 seconds; after that the collection stops, keeps the pages already read and can be resumed later. Wait a while (an hour is safe) before searching that source again, and avoid repeating big searches back to back.
- The market tab says the data **could not be reached**: the statistics server at `VITE_STATISTICS_URL` (by default `https://192-18-158-93.sslip.io/statistics`) is down or unreachable from this computer. Open `<that URL>/health` in a browser to check. For a local server, `npm run stats` and "Port 8788 is not available" means an older one still holds the port.
- **Changes don't show up**: rebuild (`npm run build`, or keep `npm run dev` running), then reload the extension at `chrome://extensions` and reload the dashboard tab.

## Tests

```bash
npm run typecheck
npm run lint
npm test
.\.venv\Scripts\python.exe -m unittest discover -s statistics-server -p "test_*.py"
```

Tests use small HTML pages in each site's real format and a fake Chrome API; they never contact the sites. There is no mock or demo data anywhere in the app.

Stack: React 19, TypeScript, Vite, Tailwind CSS v4, TanStack Query, lucide-react, IndexedDB, Chrome Manifest V3.
