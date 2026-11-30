# Contributing

Guidance for changing this codebase. See `README.md` for the product overview and setup.

## Commands

```bash
npm run dev         # rebuild the extension into dist/ on every change
npm run dev:web     # the dashboard alone on :5173 (UI work only; cannot collect)
npm run typecheck
npm run lint
npm test            # domain, collectors, storage, services and extension driver tests
npm run build       # typecheck + build the extension into dist/ (load unpacked at chrome://extensions)
npm run stats       # a local statistics server (8788); the app uses the hosted one unless VITE_STATISTICS_URL says otherwise
.\.venv\Scripts\python.exe -m unittest discover -s statistics-server -p "test_*.py"
```

Run typecheck, lint, and tests (TypeScript and Python) before finishing any change.

## A standalone Chrome extension

PropertyScout is a Manifest V3 Chrome extension that needs no server of ours. `public/manifest.json` is the manifest; `npm run build` writes the extension to `dist/`. The dashboard is the extension page `index.html`, opened by the toolbar button (`src/extension/background.ts`, the service worker, does nothing else).

- **No server-side state or logic.** There is no app server. Never add one for storage, accounts, business rules or extraction.
- **Permissions stay minimal:** `scripting` plus host access to zillow.com, redfin.com and redfin.ca. Add a permission only with the feature that needs it. Extension pages allow no inline scripts (MV3 CSP): keep `index.html` free of them (`public/theme.js` applies the theme).
- **Area statistics are a separate service** (`statistics-server/`): imports, databases, published files and the read-only `serve.py`. The app reaches it only over HTTP at `STATISTICS_URL` (`src/config/statistics.ts`, `VITE_STATISTICS_URL`; default: the hosted server `https://192-18-158-93.sslip.io/statistics`), so it can move to another machine by changing that URL. It answers with `Access-Control-Allow-Origin: *`, so the extension needs no host permission for it. Nothing in `src/` imports from or reads files in `statistics-server/`, and it imports nothing from `src/`; the HTTP interface in `statistics-server/README.md` is the only contract.
- **Collectors use standard DOM APIs only** (`querySelectorAll`, `textContent`, `getAttribute`…) on a `ParentNode`. No `fetch`, `chrome.*`, Node APIs, React, or storage inside `src/collectors`.
- **Pages come through `PageDriver`** (`src/collectors/core/types.ts`). The app uses `createExtensionTabDriver` (`src/integrations/extensionTab`), wired in `src/services/sources/index.ts`. Only `src/integrations/extensionTab` and `src/extension` use `chrome.*`.
- **Storage goes through `StorageDriver`** (`src/storage/driver.ts`) and `WorkspaceRepository`, in the extension page's IndexedDB. Never store from code that runs inside a site's page.
- **No browser-global singletons in domain or collector code.** Timers, clocks and ids are injectable where tests need them.

## Ground rules

- **Only Zillow and Redfin are connected,** for the US and Canada. `src/config/sources.ts` lists exactly these two, each with a collector in `src/collectors/index.ts`; there are no placeholder entries (a test checks the two lists match). Canadian searches are squares inside the location's city: Zillow `/<city>-<province>/?searchQueryState={mapBounds}`, Redfin `redfin.ca/<province>/<city>/filter/viewport=…`. Canadian records are CA/CAD (Zillow decides the country from the address, then the currency); prices are never converted. Stored results of removed sources (e.g. REMAX) are hidden by `connectedFeeds`, not deleted. Never generate fallback housing data or enable another provider without being asked. No scheduled searches exist.
- **Only real data.** There are no mock generators, demo data or simulated records anywhere; never add them, not even as test fixtures for the app (tests build small pages in each site's real format). Records have real listing links and collector observation timestamps; do not describe those as provider-published update times. `connectedFeeds` hides stored results of sources that are no longer connected, without deleting them.
- **Unavailable means unavailable.** Geography has no invented coordinates/boundaries; listing prices, sizes, beds/baths, types, status and dates may be null. Completed sales, comparable-sales estimates and listing price history are not available, so there are no deal flags or valuation estimates. Area market history comes only from Statistics Canada (Canada) and the U.S. Census Bureau's American Community Survey (US). No fake charts.
- **All user data lives in the browser's IndexedDB** through `src/storage`. Only the theme uses `localStorage`. There is no sign-in and no account.
- **Layering:** pure logic in `src/domain`, website collectors in `src/collectors`, persistence in `src/storage`, page drivers and static-data clients in `src/integrations`, app services in `src/services`, React hooks over the services in `src/hooks`, UI in `src/features` and `src/components`. Components never call storage, drivers or collectors directly; they read and change state through `src/hooks` (or a service method in an event handler).
- **A location is a geographic area**, identified by a stable id and country (`src/domain/models/geo.ts`), never a bare string. ZIP/postal codes are `us-zip-…`/`ca-postal-…`; geocoded addresses are points `us-pt-<lat>_<lng>[-<zip>]` (`src/domain/geo/point.ts`) that resolve without storage.
- **Geocoding** goes through the `Geocoder` interface (`src/integrations/geocoding/nominatim.ts`), one shared instance (`src/services/geography/provider.ts`), so every request uses the same queue. Nominatim's policy: at most one request per second, no search-as-you-type, attribution shown. Results are remembered in the `places` store. Never geocode per keystroke, and never geocode listings automatically (see *Listings map*).
- **CAD and USD are never converted or combined.**
- **Do not invent values.** Missing metrics are `null` with a reason.

## Layout

```
src/config/               sources.ts (the two connected sites), countries.ts (labels, locale, currency), statistics.ts (statistics server URL), map.ts (OpenFreeMap styles)
src/domain/
  sources/                models.ts, merge.ts (dedup + canonical price), unifiedFeed.ts (unified list + neighbourhood snapshots), listingKind.ts, connectedFeeds.ts
  listings/filters.ts     listing filters and sorting
  map/listingMap.ts       listings → GeoJSON points, price bands vs. the average asking price, search square, map extent
  geo/                    postal codes, points, squares, search areas, typed localities
  statistics/             models.ts (area + series shape shared by both countries), series.ts (latest values, comparisons, key-figure calculations, grouping)
  statcan/, acs/          per country: areas.ts (location → census areas), highlights.ts (key figures, topic order), models.ts (manifest)
src/collectors/
  core/types.ts           SourceCollector, PageDriver, CapturedPage, CollectionProgress, CollectionCheckpoint, CheckpointStore
  core/session.ts         CollectionSession: page loop, countdown, pause/resume, verification wait, checkpoints
  core/dom.ts             visible text, JSON script blocks, verification-page detection
  zillow/, redfin/          extract.ts (DOM → homes), records.ts (homes → SourceListingRecord), types.ts, index.ts (collector)
src/storage/
  driver.ts               StorageDriver + STORE_NAMES
  indexedDb.ts, memory.ts drivers (IndexedDB "propertyscout"; memory for tests and when IndexedDB is refused)
  workspaceRepository.ts  typed access; putLocation writes feed + unified listings + statistics in one transaction
src/extension/background.ts  service worker: the toolbar button shows the dashboard tab
src/integrations/
  extensionTab/           PageDriver over a Chrome tab: pageDriver.ts (chrome.tabs/scripting, DOMParser on returned HTML),
                          pageScripts.ts (self-contained functions run in the result page), pageUrls.ts (the only pages it opens)
  geocoding/nominatim.ts  Geocoder (rate-limited)
  statistics/staticFiles.ts  JSON reader for published statistics; statcan/client.ts and acs/client.ts build on it
src/services/
  workspace/workspace.ts  opens storage, hydrates the source manager and coordinator, debounced saves, save status
  sources/                SourceManager, feedPersistence, app instances (index.ts)
  collection/coordinator.ts  collectors → SourceAdapters, one-at-a-time queue, live progress, controls, interrupted list
  geography/              geographyProvider.ts (ZIP/postal codes and geocoded addresses), listingPositions.ts (map positions, "Locate by address"), provider.ts (the shared geocoder), React Query hooks
  statistics/             statcanQueries.ts, acsQueries.ts (React Query hooks over the published files)
src/main.tsx, App.tsx     entry (opens the workspace, then renders) and the shell: sidebar, open location or welcome page, mobile nav, property drawer
src/hooks/                useDashboardState (URL state), useSources (source manager + coordinator), useWorkspace (saved properties, preferences, snapshots, save status), useSavedSearches, useListingPositions, useTheme, useDebouncedValue
src/components/           shared UI: States (empty/unavailable/error, Skeleton, Section), CountryFlag, LocationTypeIcon
src/features/
  sidebar/                Sidebar (search box, size picker, save status, theme), LocationSearch, SearchSizePicker, SavedSearches (saved + recent)
  location/               LocationView (header, Listings / Market tabs), Welcome
  listings/               ListingsView (feed + sources panel), ListingsFeed, ListingFiltersBar, PropertyCard, PropertyDrawer, SourcesPanel, SourceBadge
  map/                    ListingsMap (lazy-loaded map above the feed), layers.ts (layer toggles, MapLibre sources/layers, marker colours), maplibre.ts (worker set-up)
  market/                 StatisticsDashboard (shared) with CanadaStatistics and UnitedStatesStatistics, charts, format
public/                   manifest.json (MV3), theme.js (copied to dist/ as-is)
scripts/python.mjs        runs a Python script with the .venv interpreter (npm run stats)
statistics-server/        separate read-only statistics service (README.md: layout, HTTP interface, hosting)
  serve.py                HTTP server for the published files: /health, /statcan/…, /acs/… (port 8788)
  publishing.py           shared by both imports: SQLite meta, versioned publish (manifest written last), pruning
  statcan/                Statistics Canada: importer.py (WDS download → SQLite → static JSON; STATCAN.md), datasets.py (tables)
  acs/                    U.S. Census Bureau ACS 5-year estimates: importer.py (Census Data API → SQLite → static JSON; ACS.md), datasets.py (tables)
  tests/                  test_serve.py, test_statcan.py, test_acs.py
  data/                   databases and published files (gitignored)
```

## Storage

Object stores (`STORE_NAMES`): `savedSearches`, `savedProperties`, `preferences`, `locationFeeds` (per-location, per-source state), `listings` (the unified deduplicated list per location), `neighbourhoodStats` (asking-price snapshots per location, newest first, capped at 60), `collectionCheckpoints`, `places` (geocoded addresses and ZIP centres by location id, and geocoded listing positions as `listing:<propertyKey>`), `meta`.

- Adding a store means adding it to `STORE_NAMES` **and** bumping `DB_VERSION` in `indexedDb.ts`. Upgrades only add stores and never delete data.
- `listings` and `neighbourhoodStats` are derived from `locationFeeds` and written with it in one transaction (`WorkspaceRepository.putLocation`). Never write them separately.
- Feeds are written only once a location's searches have settled (`feedPersistence.ts`), and only for changed locations. Stored `loading` states are settled on load.
- Records stored by older versions may carry fields the app no longer reads (e.g. `valuation`); leave them in place rather than migrating.
- A new kind of user document goes into `WorkspaceRepository` and `workspace.ts`; UI reads and writes it through `workspace`.

## Collection

Failed pages (error pages, dropped connections, a closed collection tab, unrecognised layouts) are retried once after `retryDelayMs` (30 s), shown as "trying again in Ns"; a `PermanentPageError` is not retried. Sites limit automated requests, so keep page delays polite and never add tight retry loops.

Searches start only from the sidebar **Search** button (`App` `search` → `SearchRequest` → `ListingsView`, handled once) or the sources panel buttons. Choosing a size, picking a suggestion, or opening a location by link, saved or recent search never collects. The size picker under the search box applies to the next search; the open location never locks it.

1. `SourceManager.refreshSource(query, sourceId, { resume })` calls the source's adapter, the coordinator, which creates a `CollectionSession` with a fresh `PageDriver`. Sessions queue so one collection tab is open at a time.
2. The session reads page 1, then each following page after a countdown (`SourceCollector.pageDelayMs`: 5 s for Zillow, 8 s for Redfin). `navigation` tells the driver how to reach a page: `initial`, `next` (use the site's own pagination, falling back to the URL), `direct` (resume), `reread` (after verification). It continues while the page links a next page or `page < lastPage`, so pages hidden behind "1 2 … 9" pagination are visited too.
3. `pause()` stops before the next page opens; a page being read is finished first. `resume()` continues the countdown.
4. A verification/captcha page (`isVerificationPage`) puts the session in `verification` until `confirmVerification()`. The same page is then read again without navigating.
5. A checkpoint (homes collected so far, next page, fingerprints) is saved after every page under `locationKey::sourceId`. On failure, Stop, or reload, it remains and the UI offers "Resume from page N". Completion removes it; a run that read nothing leaves none. Aborted (superseded or stopped) sessions never write.
6. **Search areas** are the same for every source. A US ZIP code always searches its own area; addresses and Canadian postal codes (geometry `point`) search a square (`searchAreaKindOf`, `effectiveSearchSize`). `collectionTarget` (coordinator) turns the query into `{ zipcode, squareKm?, bounds? }`: a ZIP's own area, or `squareAround(center, km)` for the size chosen under the search box (`SEARCH_SQUARE_SIZES_KM` 1/2/3/5; `SourceQuery.radius` carries it, and it is part of the location key). Zillow searches the square as `/homes/for_sale/?searchQueryState={mapBounds…}` (no `regionSelection`), or `/<city>-<province>/?searchQueryState=…` in Canada; Redfin as `/zipcode/<ZIP>/filter/viewport=N:S:E:W[/page-n]` (so it needs the address's ZIP), or in Canada `https://www.redfin.ca/<province>/<city-slug>/filter/viewport=N:S:E:W[/page-n]` (target `country: 'CA'`, `region`, `city`). redfin.ca records are CA/CAD; redfin.com records US/USD. A checkpoint resumes only the same ZIP and bounds.
7. **Reported result counts:** when a page reports the search's total (`PageExtraction.totalResults`; Zillow: `searchList.totalResultCount`, else the "N results" label; Redfin: the "N homes" summary, else "Showing … of N homes" / "(N homes)"), the session keeps only that many homes, in the site's order, and stops paginating once it has them. This drops the sites' "nearby"/recommended padding on small searches. Extractors must list real results before padding.
8. Homes become records only after every page is read. Partial collections never replace a source's results. Unrecognised pages, redirects to other pages, and repeated pages are errors.

Keep `src/collectors/**/*.test.ts`, `src/services/collection/coordinator.test.ts` and the extraction fixtures passing.

## Unified listings and prices

1. Each location has **one combined list** (`unifiedFeed`): records of the sources that apply to the location (`liveSourceOrder`), merged by `mergeSourceRecords`. The UI, the stored `listings`, the sidebar counts and the statistics all use it.
2. State is kept **per location key** (`locationId` plus radius): each source's status, last attempt, last success, error and records, plus a capped activity log. Refreshing one source replaces only that source's records. A failed refresh keeps the previous records and last-success time.
3. Each request has a token; a newer request for the same location and source supersedes the older one, and responses are always written to the location they were requested for.
4. `mergeSourceRecords` groups records by `propertyKey` (normalised street, unit, postal code, country).
5. **Canonical price rule** (freshness, then data quality): take the most recently checked record; every record checked within 24 hours of it counts as fresh; among fresh records the source ranked highest in the catalogue order supplies the price. Prices are never averaged. All source prices stay on `AggregatedProperty.sources` and are shown when a card is expanded. Change the rule only in `merge.ts`, with its tests and this section.
6. Statistics (`computeFeedStatistics`) and the "vs. area average" figure count each unique property once. The feed filters All / Homes / Lots & land (`listingKind.ts`), and its statistics describe the selected kind, so lot prices never skew home averages. The area-average figure is context only; it is not a valuation.

## Listings map

`src/features/map/ListingsMap.tsx`, shown above the cards in the listings tab (the **Map** button hides it; `showMap` preference). MapLibre GL JS renders OpenFreeMap's free vector tiles (`src/config/map.ts`: Positron for light, Dark for dark; no key, no host permission). The map chunk is loaded lazily with `React.lazy`.

- **One list.** The map draws `ListingsFeed`'s `visible` list: the unified feed after the kind, saved-only, source and filter choices, every page. Never build a separate dataset for the map. `listingFeatures` turns it into one GeoJSON FeatureCollection used by two sources (`listings`, clustered; `listing-points`, unclustered, for the selected marker).
- **Selection** is one state in `ListingsFeed` (`MapSelection`, with its origin). A marker click selects the card (highlight; "Show in list" scrolls to it); a card's map-pin button, or opening the details drawer, selects the marker; a selection from the list pans the map. A listing hidden by the filters is never selected.
- **Colours** compare the canonical asking price with the feed's average asking price for the selected kind (`differenceFromAveragePrice`, bands at ±5% and ±20%): blue below, grey near, red above, hollow without a price. Context only, not a valuation. The palettes in `layers.ts` were checked for contrast and colour blindness on both map styles; re-check any change.
- **Positions** are the sources' own coordinates. Listings without them stay in the list and are counted ("N without a position"). **Locate by address** geocodes them only when clicked: through the shared `Geocoder` (`locateAddress`: a structured search, then one free-text search), at most 40 per click, rejecting results more than 25 km from the search centre, stopping at the first service error. Found positions go to `places` as `listing:<propertyKey>`; misses are not retried in the session. Never invent or approximate a position.
- **Layers** (`MAP_LAYERS` in `layers.ts`) are installed when first switched on, and again after the theme swaps the style (`style.load`). Each declares whether its data exists. There are two: listings and nearby amenities (schools, grocery stores, hospitals and clinics from the tiles' `poi` layer, drawn at every zoom with no minimum, names included). Add a layer only with real data behind it; a layer without data shows its reason and cannot be switched on. Census boundaries would come through the statistics server (new published files and routes, documented in its README), never from `src/`.
- **Extension specifics:** MapLibre's worker is shipped as a file and named with `setWorkerUrl` (`maplibre.ts`), which the MV3 policy allows (no blob: or eval). MapLibre's stylesheet sets `position: relative` on the map element, so size the container with `h-full w-full`, not `absolute inset-0`.

## Collection tab (extension driver)

`src/integrations/extensionTab/pageDriver.ts`, one driver per `CollectionSession`:

- The first capture opens the checked URL in a new, active tab of the dashboard's window (`chrome.tabs.create`), in the person's own profile; never a separate window. `close()` removes the tab. A tab the person closed is reported as an error; the next attempt (retry or resume) opens a new one.
- Every URL goes through `checkedPageUrl` (`pageUrls.ts`) first: Zillow (`/<ZIP>/`, `/<ZIP>/<n>_p/`, or `/homes/for_sale/[<n>_p/]` or a Canadian `/<city>-<province>/[<n>_p/]` with `?searchQueryState=…` holding only `mapBounds` and display options) and Redfin (`/zipcode/<ZIP>/[page-<n>]`, `/zipcode/<ZIP>/filter/viewport=N:S:E:W[/page-<n>]` on redfin.com; `/<province>/<city>/filter/viewport=N:S:E:W[/page-<n>]` on redfin.ca) result pages whose page number matches the request. Map boxes must be at most about 5 km per side; square addresses are rebuilt from the checked values. No other query strings. Keep `pageUrls.test.ts` in step with any change.
- `pageScript` (`pageScripts.ts`) runs in the result page through `chrome.scripting.executeScript`. Chrome serialises the function by its source, so it must stay **self-contained** (no imports, outer constants or helpers). It waits for results/empty/verification, clicks the site's own pagination (`next`: Zillow's numbered links, Redfin's Next arrow, falling back to opening the URL), scrolls (Zillow's virtualised panel is captured as snapshots while scrolling), and returns the HTML. It never extracts. Waits run inside the visible result page, so the app tab's background timer throttling does not slow them.
- Before opening a URL in an existing tab the old document is marked (`mark`), so it is never read as the new page.
- A verification page brings the collection tab forward; the person completes it there and the session rereads the page without navigating.

## Area statistics (Statistics Canada and U.S. ACS)

All of it lives in `statistics-server/` (stdlib Python only; `README.md`, `STATCAN.md`, `ACS.md`). `statcan/importer.py` and `acs/importer.py` keep area statistics in `data/statcan/statcan.sqlite` and `data/acs/acs.sqlite` and publish them as static, versioned JSON through `publishing.py` (`manifest.json` written last); they are scheduled scripts. `serve.py` serves the published folders read-only: manifest `no-cache` with an ETag, versioned files immutable, gzip, `Access-Control-Allow-Origin: *`, JSON 404, GET/HEAD/OPTIONS only. A change to the published format or routes is a change to the HTTP interface: update `statistics-server/README.md`, the app's clients (`src/integrations/statcan`, `src/integrations/acs`) and their tests together, and keep already-published versions readable.

- **Separate from listings.** Aggregates never enter `src/storage` listing stores, `mergeSourceRecords` or feed statistics, and listings never enter the statistics databases.
- **Only published values.** Missing values stay `null` with the agency's status; tables are never combined or converted when stored. Bump the script's `PARSER_VERSION` when normalisation changes.
- **Incremental.** A table (StatCan) or period and area level (ACS) is downloaded only when its release changes or its definition changes; each import is a diff in one transaction.
- **One shape for both countries.** Published areas are `CensusArea` (`src/domain/statistics/models.ts`): id, level, name, parents and series of `[date, value, status, margin of error]` points. `src/domain/statistics/series.ts` holds everything country-neutral; `src/domain/statcan` and `src/domain/acs` hold only area matching, key figures and manifests. Both render through `src/features/market/StatisticsDashboard.tsx`, formatted in the location's currency.
- **Key figures** come from the most local matched area that publishes them and are compared with the province or state. They may combine published values (shares, ratios, 12-month totals, `Highlight.calculation`) but must list every table they use and stay unavailable when an input is unpublished; never fill in missing inputs.

Statistics Canada:

- **Area ids** are `ca-<level>-<code>` from the DGUID (`ca-pr-35`, `ca-csd-3539036`, `ca-cma-555`, `ca-fsa-N6A`), with the boundary year kept as `vintage`. Postal code → FSA is exact; city + province → census subdivision → parents. Tract/DA from a point needs files that are not downloadable by script (see STATCAN.md).
- Rents and vacancy rates use CMHC's broadest universe (row and apartment structures of three units and over); narrower subsets are not imported. Overlapping tables publish one series per area (`Dataset.defer_to`).
- A table definition must account for every dimension (measure, keep or breakdown); the import stops rather than mixing series. Add a test with lines copied from the real CSV for any new table or rule.

U.S. Census Bureau ACS:

- **The API key** is `CENSUS_API_KEY` in the environment or `statistics-server/.env` (gitignored). Only the import script uses it; never put it in code, `.env.example`, published files, logs or anything the browser loads. Follow the Census Data API Terms of Service: keep requests sequential and paced, and show the notice "This product uses the Census Bureau Data API but is not endorsed or certified by the Census Bureau." (in the manifest attribution, shown in the footer).
- **Survey estimates have margins of error.** Store and show the 90% MOE with each value. Compare only non-overlapping 5-year periods (the default periods are 5 years apart); dollar values are in each period's own dollars and are not inflation-adjusted between periods. Special values become `null` with a status (`n`, `x`); open-ended medians keep the published bound with `+`/`-`.
- **Variables are matched by label path** (`acs/datasets.py`), because codes change between years; an unmatched or ambiguous label skips the table for that year.
- **Areas:** ZIP → ZCTA → its published parents (county with most of its land, metro area, state, nation); city → Census place in the state (`src/domain/acs/areas.ts`, same rules as `lookup` in the script).

## Connecting another source later

1. Check the provider's terms and licensing first.
2. For a website: add `src/collectors/<source>/` with `extract.ts` (DOM only), `records.ts` (homes → `SourceListingRecord` with a real `listingUrl` and observation timestamps) and a `SourceCollector`, then register it in `src/collectors/index.ts`, add it to `src/config/sources.ts`, add its URL rules to `pageUrls.ts`, its readiness and pagination to `pageScripts.ts`, its hosts to `host_permissions` in `public/manifest.json`, and fixture tests. For an API: implement a `SourceAdapter` whose keys are never exposed to the browser. That needs a backend or the user's own key, so discuss it first.
3. Add the catalogue entry only together with its collector; never add a placeholder.
4. Provide a stronger identifier (parcel number, MLS id) when available and include it in `propertyKey`.

## Tests to keep passing

- `src/collectors/**`: extraction fixtures, mappers, session engine (pagination, countdown, pause/resume, verification, recovery, repeated pages, cancellation).
- `src/storage/storage.test.ts`: driver contract on IndexedDB (fake-indexeddb) and memory; unified listings and statistics snapshots.
- `src/services/**`: source manager, merging, canonical rule, feed persistence, coordinator queue/resume/controls, workspace load and save, listing positions (address lookup, caching, distance check, limit, cancel).
- `src/integrations/**`: the collection tab driver (URL rules, opening/closing the tab, pagination, rereads, closed tabs, cancellation, in-page scripts) and the statistics clients.
- `src/domain/**`: geometry, squares, typed city, filters, formatting, statistics, listing kinds, source catalogue, census area matching and key figures, map features (price bands, positions, extent).
- `statistics-server/tests/`: the statistics server (routes, caching, ETag, gzip, CORS, path safety, read-only, port in use), the Statistics Canada import (parsing, incremental diffs, retries, export, postal lookup) and the ACS import (label matching, special values, key handling, retries, incremental diffs, hierarchy, export).

Add a test with any change to these behaviours.
