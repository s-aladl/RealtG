# PropertyScout statistics server

The extension's **Market** tab reads area statistics from this service. Each source has an importer that downloads its data, checks it and publishes it as versioned JSON files; `serve.py` serves those files over read-only HTTP. The figures describe areas, never individual homes, and nothing here touches listings.

Python 3.10 or later, standard library only.

## Sources

| Source | What it provides | Areas | History | The source updates | We import |
|---|---|---|---|---|---|
| [Statistics Canada and CMHC](#statistics-canada-and-cmhc) | New-home price index, average and asking rents, vacancy rates, household incomes, owners' home values, assessment values, shelter costs, ownership, population, housing starts | Canada: provinces, metro areas, municipalities, census divisions, postal areas (FSA), census tracts, dissemination areas | Price index since 1981, starts since 1972, rents since 1987, census 2016 and 2021 | Table by table: monthly, quarterly, yearly or with each census | Only when a table is re-released (checked daily); only those tables are downloaded |
| [U.S. Census Bureau ACS](#us-census-bureau-acs) | Home values, rents, vacancy, household incomes, owner costs, ownership, housing stock, population: survey estimates with margins of error | U.S.: ZIP code areas, cities and towns, counties, metro areas, states, nation | Three 5-year periods: 2010–2014, 2015–2019, 2020–2024 | Once a year, in December | Only when a period is new or republished (checked daily); only those periods are downloaded |
| [Zillow Research](#zillow-research) | Typical home value (an estimate), typical asking rent, home value forecast | U.S.: ZIP codes, cities, counties, metro areas, states, nation | Values since 2000, rents since 2015 | Monthly, around the 16th | Only when its files change (checked daily); then rebuilt in full |
| [Redfin Data Center](#redfin-data-center) | Sale and asking prices, price per sq ft, days on market, sale-to-list ratio, homes sold, new listings, homes for sale, months of supply, price drops | U.S.: ZIP codes, cities, counties, metro areas, states, nation | Since 2012 | Monthly, in the second week | Same as Zillow |
| [MKTIQ Research](#mktiq-research) | Residential property tax rates, each copied from the municipality's or province's own published rates (for the calculators panel) | Canada: 817 municipalities in 8 provinces and territories | The current tax year (2026; 2025–26 in Nova Scotia) | When MKTIQ updates its table, mostly once a year as municipalities set their rates | Only when its file changes (checked daily); then rebuilt in full |

Not imported:
- CREA's MLS® Home Price Index and the Teranet–National Bank index: their terms do not allow republishing.
- HUD's Small Area Fair Market Rents: deferred, because the download site blocks scripts and the API needs a token.

The daily check is the **Statistics data** workflow (see *Hosting and deployment*); it downloads no data, and only a source with something new is imported. Each source's schedule and check are also recorded in [catalog.py](catalog.py), which `update.py` and `serve.py` read.

## Folder layout

```
statistics-server/
  README.md         this file
  serve.py          HTTP server for the published files (port 8788)
  update.py         runs imports by name and records each outcome in data/status.json
  catalog.py        the datasets: importer, release schedule and how it is checked
  sources/          one folder per source, each with
    statcan/          datasets.py   what is imported (tables, files, measures)
    acs/              importer.py   download, check, store and publish
    zillow/
    redfin/
    mktiq/
  shared/           code used by several importers
    publishing.py     versioned publishing (files first, manifest last) and old-version clean-up
    usgeo.py          U.S. geography: state codes, Census reference files, county and city names
    fetch.py          Zillow, Redfin and MKTIQ downloads: change checks, retries, size checks
    markets.py        Zillow and Redfin: staging, validation, publishing
  deploy/           GitHub Actions deployment: deploy.sh, state.sh (the Statistics Canada and ACS databases),
                    remote.py (runs on the server), verify.py, summary.py
  tests/            one test file per source and per shared module; fixtures are excerpts of real files
  .env.example      the Census API key for the ACS import (copy to .env, which git ignores)
  data/             git ignores it: databases, published files, status.json
```

## Running it

From the repository root:

```powershell
python statistics-server/serve.py                    # http://127.0.0.1:8788 (also: npm run stats)
python statistics-server/update.py --check           # which sources released new data (imports nothing)
python statistics-server/update.py zillow redfin     # import Zillow and Redfin
python statistics-server/update.py mktiq             # import MKTIQ's property tax rates
python statistics-server/update.py statcan acs       # import Statistics Canada and the ACS (their databases must be in data/)
python statistics-server/update.py redfin --force    # rebuild even if nothing changed
```

Each importer also runs on its own and has extra commands (`status`, `export`, `lookup`), listed under its source below: `python statistics-server/sources/<source>/importer.py …`.

The extension uses the hosted server by default. To use a local one, set `VITE_STATISTICS_URL=http://127.0.0.1:8788` in the repository's `.env` and rebuild the extension. Before the first import, a dataset's requests return 404.

`serve.py` takes its settings from options or environment variables (it does not read `.env`):

| Variable | Setting |
|---|---|
| `STATISTICS_HOST`, `STATISTICS_PORT` | Bind address (default `127.0.0.1`) and port (default 8788) |
| `STATISTICS_ALLOW_ORIGIN` | CORS origin (default `*`; the data is public) |
| `STATCAN_PUBLIC_DIR`, `ACS_PUBLIC_DIR`, `ZILLOW_PUBLIC_DIR`, `REDFIN_PUBLIC_DIR`, `MKTIQ_PUBLIC_DIR` | Published files of each dataset (default `data/<dataset>/public`) |
| `STATISTICS_STATUS_FILE` | Import status served at `/status.json` (default `data/status.json`) |

## How every import works

- **Only when the source releases.** `update.py --check` asks each source whether it released anything since the last import, without downloading data: Zillow, Redfin and MKTIQ by their files' fingerprints (ETag, else date and size) against the live manifests; Statistics Canada by every table's release time (one request) and the ACS by the Census Bureau's catalogue dates, against the `releases` the last import recorded in `status.json`. The daily workflow imports only the sources it reports.
- **Polite downloads.** One request at a time, with retries after timeouts, dropped connections and HTTP 429/5xx, and a size limit.
- **Only published values.** Missing values stay `null` (with the agency's status where it has one), never 0. Nothing is converted, inflation-adjusted, seasonally adjusted or filled in.
- **Versions.** An import writes a complete new version to `v/<version>/`, then replaces `manifest.json`. Clients read the manifest first, so they never see a half-written version. Old versions are kept for clients still reading them and for rollbacks: three for Statistics Canada and MKTIQ, two for the others.
- **No change, no new version.** Unchanged data writes nothing.
- **Failures keep what is published.** A failed download, format change or validation leaves the live version as it was.
- **Status.** `update.py` runs each dataset on its own (one failing does not stop the others) and writes `data/status.json`: per dataset the outcome, version, error, warnings, coverage, sizes, the releases a Statistics Canada or ACS database holds, and the last success. It is served at `/status.json`. A Statistics Canada or ACS run in which some tables fail still publishes the others, and the failed ones are retried on the next day.

## Statistics Canada and CMHC

`sources/statcan/` downloads 20 tables through Statistics Canada's [Web Data Service](https://www.statcan.gc.ca/en/developers/wds) into `data/statcan/statcan.sqlite` and publishes them. CMHC's rental and housing-start tables come through Statistics Canada.

| Topic | Tables | What is kept | Areas | Frequency |
|---|---|---|---|---|
| Prices | 18-10-0205 New housing price index | total, house only, land only | Canada, provinces, metro areas | monthly since 1981 |
| Prices | 46-10-0030 Property owners, buyers and sale prices | sale prices, assessment values, owners | provinces | yearly |
| Prices | 98-10-0256 Owner-estimated home value | median and average, by dwelling type | Canada, provinces, metro areas | 2021 census |
| Rent | 34-10-0133 CMHC average rents | by bedrooms | metro areas, municipalities | yearly since 1987 |
| Rent | 46-10-0092 Asking and paid rents (experimental) | by unit type | metro areas | quarterly since 2019 |
| Rent | 34-10-0130, -0131, -0132 CMHC vacancy rates | all units | metro areas, cities | yearly since 1989–1992 |
| Income | 98-10-0057, -0058 Household income | median total and after-tax income, households | provinces down to census tracts | 2016 and 2021 census |
| Affordability | 98-10-0252 Shelter cost to income | households by ratio and tenure | Canada, provinces, metro areas | 2021 census |
| Ownership | 98-10-0239 Dwelling type by tenure | owners and renters, dwelling type, condominiums | Canada, provinces, metro areas | 2021 census |
| Property | 46-10-0101 Residential properties by period of construction | properties, dwellings, assessment values | provinces, metro areas, municipalities | yearly (experimental) |
| Population | 17-10-0155, 17-10-0148 Population estimates | population | municipalities, metro areas | yearly since 2001 |
| Population | 98-10-0003, -0014, -0015, -0019 Census counts | population, dwellings, land area, and the area hierarchy | metro areas down to dissemination areas, postal areas | census |
| Construction | 34-10-0154 CMHC housing activity | starts, under construction, completions by dwelling type | metro areas | monthly since 1972 |

- **Updates.** One request returns every table's release time. A table is downloaded only when it was re-released, its definition in `datasets.py` changed, or its last attempt failed. Its changes are applied in one transaction: new values added, revisions updated, withdrawn values removed. The daily check applies the same rules to the release times recorded in `status.json`, so the database is fetched only when a table changed.
- **Areas.** Ids come from Statistics Canada's DGUIDs: `ca-pr-35`, `ca-cd-3539`, `ca-csd-3539036`, `ca-cma-555`, `ca-ct-5550001.00`, `ca-da-35390001`, `ca-fsa-N6A`. The boundary year is kept as `vintage`.
- **Matching a location.** A postal code's first three characters are its FSA, which is exact. A city and province match a municipality by name, which leads to its census division, metro area and province (`src/domain/statcan/areas.ts`). Tracts and dissemination areas can't be found from an address: the postal-code file is licensed, and the free area files sit behind a browser check.
- **One series per measure.** CMHC rents and vacancy rates use CMHC's broadest universe: rows and apartments in structures of three units or more. Where tables overlap for an area, `defer_to` in `datasets.py` picks the one that is published.
- **Statuses.** `..` not available, `x` suppressed, `F` too unreliable, `E` use with caution, `r` revised, `A`–`D` quality grades.
- **Left out because the downloads are too large:** building permits (34-10-0292), detailed property characteristics (46-10-0093 to -0095) and buyers' price to income (46-10-0099).

```powershell
python statistics-server/sources/statcan/importer.py update [--tables 18100205,98100019] [--force]
python statistics-server/sources/statcan/importer.py status                 # each table's release, import time, errors
python statistics-server/sources/statcan/importer.py export --force         # publish again without downloading
python statistics-server/sources/statcan/importer.py lookup "N6A 1J3" --city London --province ON
```

**Adding a table:** find it in the Web Data Service and check its size. Add a `Dataset` to `datasets.py` that names the measure, the dimensions to keep at one member and the breakdowns. Run `update --tables <id>`; it stops on any dimension left unaccounted for. Add a test with lines from the real file to `tests/test_statcan.py`.

**Licence:** [Statistics Canada Open Licence](https://www.statcan.gc.ca/en/reference/licence), with the attribution in the manifest.

## U.S. Census Bureau ACS

`sources/acs/` downloads American Community Survey 5-year estimates from the Census Data API into `data/acs/acs.sqlite` and publishes them.

| Topic | Tables | What is kept |
|---|---|---|
| Prices | B25077, B25076, B25078 | median, lower- and upper-quartile home value (owners' estimates) |
| Rent | B25064, B25031, B25058, DP04 | median gross rent, by bedrooms; median contract rent; homeowner and rental vacancy rates |
| Income | B19013, B25119 | median household income, by tenure |
| Affordability | B25071, B25092, B25088, B25070, B25103 | rent and owner costs as a share of income; owner costs with and without a mortgage; renters by rent burden; median real estate taxes paid, in total and with and without a mortgage (the U.S. property tax calculator divides it by B25077's median value) |
| Ownership | B25003 | occupied homes by tenure |
| Property | B25024, B25034, B25035, B25018 | homes by units in structure and year built; median year built; median rooms |
| Population | B01003, B01002, B11001 | population, median age, households |

- **API key.** Set `CENSUS_API_KEY` in the environment or in `statistics-server/.env` (see `.env.example`; get a key at [api.census.gov](https://api.census.gov/data/key_signup.html)); in GitHub Actions it is a repository secret. Only the importer uses it. It never appears in code, logs, databases or published files.
- **Terms.** Requests go one at a time, with a 1-second pause. The app shows the required notice: *"This product uses the Census Bureau Data API but is not endorsed or certified by the Census Bureau."*
- **Periods.** The newest release plus the two before it that do not overlap, five years apart. Dollar figures are in each period's own dollars.
- **Margins of error.** Every value keeps its published 90% margin of error. Special values become `null` with status `n` (too few samples) or `x` (not applicable). Open-ended medians keep their bound, marked `+` or `-`.
- **Updates.** One period and area level is downloaded again only when the Census catalogue date changes, the table definitions change, or the last attempt failed. The daily check reads the catalogue dates (no key needed) and compares them with the periods recorded in `status.json`. When December's release adds a newer period, the three periods move on five years, so that import downloads all three.
- **Areas.** `us-nation`, `us-state-`, `us-cbsa-` (metro areas), `us-county-`, `us-place-` (cities and towns) and `us-zcta-` (ZIP code areas). A ZIP code area belongs to the county holding most of its land, and counties belong to metro areas, both from Census files. Tracts are not imported.
- **Matching a location.** ZIP code → ZIP code area → its county, metro area, state and nation. The city name → the place of that name in the state (`src/domain/acs/areas.ts`).
- **Variables are matched by label,** because codes change between years. A label that matches nothing, or more than one variable, skips that table for that year.

```powershell
python statistics-server/sources/acs/importer.py update [--years 2024] [--levels nation state] [--force]
python statistics-server/sources/acs/importer.py status
python statistics-server/sources/acs/importer.py export --force
python statistics-server/sources/acs/importer.py lookup 78701 --city Austin --state TX
```

**Adding a table:** add a `Table` to `datasets.py` with label paths copied from `https://api.census.gov/data/<year>/acs/acs5/groups/<table>.json` for each year. Add its metrics and a test with the real labels.

**Terms:** [Census Data API Terms of Service](https://www.census.gov/data/developers/about/terms-of-service.html).

## Zillow Research

`sources/zillow/` imports 11 CSV files from [Zillow Research](https://www.zillow.com/research/data/).

| Measure | Kind | Areas | Since |
|---|---|---|---|
| Typical home value (ZHVI): homes in the middle third of values, smoothed, seasonally adjusted | estimated value | ZIP codes, cities, counties, metro areas, states, nation | 2000 |
| Typical asking rent (ZORI): listed rentals, all homes and apartments | asking rent | ZIP codes, cities, counties, metro areas, nation | 2015 |
| Home value forecast (ZHVF): change 1, 3 and 12 months ahead | forecast | ZIP codes, metro areas, nation | newest forecast only |

- Dollar values are rounded to whole dollars. Zillow publishes no state rents and no city, county or state forecasts.
- Several cities with the same name in one state get their county in the id; cities sharing both name and county are left out.
- Zillow's sales and inventory files are not imported, because Redfin's cover the same measures down to ZIP codes.

**Licence:** free for public use with attribution to Zillow.

## Redfin Data Center

`sources/redfin/` imports 12 CSV files from the [Redfin Data Center](https://www.redfin.com/news/data-center/): the Housing Market Tracker and Price Drops, for six area levels each.

| Measure | Kind |
|---|---|
| Median sale price, median sale price per sq ft | sale price |
| Median asking price of new listings | asking price |
| Homes sold, new listings, homes for sale, months of supply, median days on market | activity |
| Sale-to-list ratio, share sold above list, share under contract within two weeks | activity |
| Share of active listings with a price drop, average price drop | activity |

All measures cover ZIP codes, cities, counties, metro areas, states and the nation, since 2012.

- **Without seasonal adjustment only.** Redfin's adjusted rows leave prices out. Its month-over-month and year-over-year columns are not imported; the app calculates changes itself.
- **ZIP code and city figures cover three months,** dated by their last month. Other areas cover single months.
- **Cities.** Redfin gives no county for a city, so a name shared by several cities in one state is left out (216 names in November 2026).
- **Impossible price-drop shares.** Redfin publishes the share of listings with a price drop above 100% for some small areas: 0.28% of city and 0.24% of ZIP code values in November 2026. Those values are left out and listed in the manifest's warnings. The import stops only if more than 1% of them are impossible; all other measures stop at 0.1%.

**Licence:** non-commercial use with attribution to Redfin. PropertyScout is a personal tool.

## Zillow and Redfin: shared rules

Both sources republish their whole history every month, so each import is a full rebuild (`shared/markets.py`):

1. **Change check.** One HEAD request per file. The fingerprints are compared with the live manifest's (GitHub Actions passes `--previous-base <public URL>`, since its runners keep nothing). If nothing changed, nothing is downloaded or published.
2. **Download and stage.** Files are streamed to disk, read into a temporary SQLite database and deleted. A changed file layout stops the import.
3. **Validate.** Each table must:
   - reach its minimum number of areas;
   - keep at least 80% of the previous release's areas;
   - not end on an older month than before;
   - have at most 0.1% impossible values;
   - match at least 95% of its regions to areas.

   A value appearing twice for the same area, measure and month also stops the import.
4. **Publish** a new version. The manifest records each source file's fingerprint and the release's checksum.

Area ids are shared by both sources:

| Level | Id | Matched by |
|---|---|---|
| ZIP code | `us-zip-<ZIP>` | code |
| City | `us-city-<state FIPS>-<name>[-<county FIPS>]` | name within the state, ignoring case, accents and St./Ft./Mt. |
| County | `us-county-<FIPS>` | FIPS (Zillow) or name against the Census county list (Redfin) |
| Metro area | `us-metro-<code>` | each source's own code, so Zillow and Redfin metro ids differ |
| State, nation | `us-state-<FIPS>`, `us-nation` | name |

`zips/<first 3 digits>.json` lists, for every ZIP code area, the published areas that contain it. A ZIP code a source does not cover still finds its county, metro area and state. `cities/<state FIPS>.json` lists each state's cities for the app's city matching. Regions that can't be matched with certainty are left out and listed in the manifest's warnings, never guessed.

```powershell
python statistics-server/sources/zillow/importer.py update [--force] [--previous <manifest file or URL>] [--keep-work]
python statistics-server/sources/redfin/importer.py status
python statistics-server/sources/redfin/importer.py lookup 78701 --city Austin --state TX
```

## MKTIQ Research

`sources/mktiq/` imports MKTIQ Research's table [Municipal property tax rates across Canada](https://mktiq.ca/research/property-tax-rates-by-municipality/) (one CSV file, about 220 KB). The extension's property tax calculator uses it for Canadian locations, and the Market tab lists the province's rates in an MKTIQ Research tab under Data by source. Each row is one municipality's residential rate for its tax year, as a percentage of assessed value and as tax per $100,000 of assessment, with the publisher and link it was copied from.

| Province | Municipalities | Scope of the rate | Applied to |
|---|---|---|---|
| Ontario | 63 | Residential total (municipal, regional or county, education) | MPAC's assessed value, still based on January 1, 2016 values |
| British Columbia | 161 | Residential total | BC Assessment's market value as of July 1 of the year before |
| Alberta | 317 | Residential total | the assessed market value as of July 1 of the year before |
| Quebec | 190 | General property tax only (water, sewer, waste and school tax billed separately) | the municipal assessment |
| Nova Scotia | 49 | Residential total; area rates for special services are extra | the assessment |
| New Brunswick | 35 | Local rate only, without the provincial levy | the assessment |
| Newfoundland and Labrador, Northwest Territories | 1 each (St. John's, Yellowknife) | Residential total | the assessment |

Manitoba, Saskatchewan, Prince Edward Island, Yukon and Nunavut have no rates in the table, so the calculator says so there.

- **Check.** One HEAD request; the file's fingerprint (ETag, else date and size) is compared with the live manifest's. An unchanged file publishes nothing.
- **Validation.** The columns must be exactly the expected ones, or the import stops; the `#` lines above them give the file's version, period, sources, licences and citation, which go into the manifest. Each row needs a known province, a readable tax year, a rate between 0.01% and 10%, and a rate that agrees with its tax per $100,000. Rejected rows are listed in the manifest; more than 2% rejected, a municipality listed twice in a province, fewer than 500 municipalities, under 80% of the previous release, or an older newest tax year stops the import.
- **Only published values.** Rates are kept as published, never adjusted, averaged or filled in. A municipality the table does not list has no rate.
- **Matching a location** happens in the app: the location's city, then its Statistics Canada census subdivision, by name within the province (ignoring case, accents and MKTIQ's qualifiers such as "(District)"). When several municipalities share the name, or none has it, the person chooses from the province's list.

```powershell
python statistics-server/sources/mktiq/importer.py update [--force] [--previous <manifest file or URL>] [--keep-work]
python statistics-server/sources/mktiq/importer.py status
python statistics-server/sources/mktiq/importer.py lookup ON London
```

**Licence and citation.** MKTIQ compiles the rates from public sources and lists each one's terms in the file header: the open government licences of British Columbia, Alberta and Nova Scotia; Creative Commons Attribution 4.0 for Québec's (Données Québec); New Brunswick's copyright notice; and, for municipalities that publish their own rate schedules, no open licence ("rate reproduced as a published fact with attribution"). The manifest keeps those licences, the source publications and MKTIQ's citation. The app shows MKTIQ's attribution, and each rate names and links its publisher. PropertyScout is a personal tool; check these terms again before any other use.

## HTTP interface

This is the only contract between the server and the extension. The response types are in `src/domain/statistics/models.ts`, `src/domain/statcan/models.ts`, `src/domain/acs/models.ts`, `src/domain/markets/models.ts` and `src/domain/mktiq/models.ts`. A change here means updating those types, the app's clients and their tests together, and keeping already-published versions readable.

| Request | Response |
|---|---|
| `GET /health` | service name and each dataset's current version (`null` or left out if unpublished) |
| `GET /status.json` | the last import of each dataset (`no-cache`) |
| `GET /<dataset>/manifest.json` | current version, file paths, tables, measures, statuses, licence, attribution, coverage |
| `GET /<dataset>/v/<version>/geo/<area id>.json` | one area: id, level, code, name, parents (most local first) and series |
| `GET /statcan/v/<version>/geographies.json` | every Canadian area except dissemination areas |
| `GET /statcan/v/<version>/da/<census division>.json` | the dissemination areas of one census division |
| `GET /acs/v/<version>/places/<state FIPS>.json` | `[{id, name}]`: places in a state, for matching city names |
| `GET /<zillow\|redfin>/v/<version>/zips/<first 3 digits>.json` | `{zip: [area ids]}` |
| `GET /<zillow\|redfin>/v/<version>/cities/<state FIPS>.json` | `[{id, name, county?}]` |
| `GET /mktiq/manifest.json` | version, source (file, version, update date, period, status), `licences`, `sources`, attribution, citation, `paths.rates`, `scopes` and `assessment` (what a rate covers, and what value it applies to by province code), coverage, validation |
| `GET /mktiq/v/<version>/rates.json` | `{"provinces": {"<province code>": [{name, year, rate, per100k, scope, publisher, url}]}}`: each province's municipalities sorted by name; `rate` in percent of assessed value (2 decimals), `per100k` the tax per $100,000 as published |

- **Series.** Statistics Canada points are `[date, value, status]`; ACS points add the margin of error. Zillow and Redfin series are compact: consecutive months from `start`, with `null` for months without a value.
- **Caching.** `manifest.json` is sent with `Cache-Control: no-cache` and an ETag, so a revalidation is a 304. Files under `v/` are `immutable`.
- **Errors.** 404 with `{"error": "Not found."}` means not published. Only GET, HEAD and OPTIONS are answered.
- **Other headers.** `Access-Control-Allow-Origin: *`, gzip when accepted, and `X-Content-Type-Options: nosniff`.

## Hosting and deployment

Only the published folders need to be public. The Statistics Canada and ACS databases are kept on the server too, in a private folder (`DEPLOY_STATE`), and copied to GitHub Actions only for an import. Build the extension with `VITE_STATISTICS_URL=<public URL>`. There are two ways to serve them, and deployment supports both (`DEPLOY_LAYOUT`):

| Layout | The server folder (`DEPLOY_PATH`) | Served by |
|---|---|---|
| `static` (default; the hosted server) | the folder served as the statistics URL: `<dataset>/manifest.json`, `<dataset>/v/<version>/`, `status.json`, `health.json` | any static web server, with the headers in *HTTP interface* (manifests `no-cache`, `v/` immutable, CORS, gzip) and `/health` rewritten to `health.json`. The hosted server is Caddy, under `/statistics/`. Deployment rewrites `health.json` after every change. |
| `data` | the server's `statistics-server/data` folder: `<dataset>/public/…` | `serve.py`, as a service behind a reverse proxy with HTTPS (for example nginx `proxy_pass http://127.0.0.1:8788;`) |

Either way new files are picked up as they appear: a deployment never restarts or reloads the web server.

| Workflow | When | What |
|---|---|---|
| `.github/workflows/statistics-data.yml` | daily at 18:17 UTC, or by hand | `check`: asks every source whether it released new data (`update.py --check`; no data downloaded, no connection to the server). `update`, only for the sources with something new: tests, import, validation, deployment and a job summary |
| `.github/workflows/statistics-rollback.yml` | by hand | makes an earlier kept version live again |
| `.github/workflows/tests.yml` | every push to `main` and every pull request | all extension and server tests |

Data jobs share one concurrency group, so two deployments never overlap. Nothing is installed on the runner, and no data is committed to the repository.

A run started by hand checks too, so it imports nothing new unless **force** is ticked (which also makes Statistics Canada and the ACS download everything again).

**Secrets** (repository settings). Until `DEPLOY_HOST` is set, scheduled runs stop after the tests, and Statistics Canada and the ACS are never imported (their databases are on the server).

| Name | Value |
|---|---|
| `DEPLOY_HOST` | the server's SSH host |
| `DEPLOY_USER` | an SSH user that can write to `DEPLOY_PATH` |
| `DEPLOY_PATH` | the absolute path of the server folder (see the layouts above) |
| `DEPLOY_SSH_KEY` | a private key (ed25519) whose public key is in that user's `~/.ssh/authorized_keys` |
| `DEPLOY_KNOWN_HOSTS` | the server's host key line, from `ssh-keyscan -t ed25519 <host>` |
| `DEPLOY_PORT` | optional; SSH port (default 22) |
| `CENSUS_API_KEY` | the ACS import's Census API key (the daily check needs none) |
| `STATISTICS_PUBLIC_URL` | optional variable (not a secret): public base URL (default `https://192-18-158-93.sslip.io/statistics`) |
| `DEPLOY_LAYOUT` | optional variable (not a secret): `static` (default) or `data` |
| `DEPLOY_STATE` | optional variable (not a secret): the databases' folder on the server, relative to `DEPLOY_USER`'s home or absolute (default `state`) |

**Server set-up (once).** The server needs Python 3.10 or later, `rsync`, and SSH access for `DEPLOY_USER`, who must be able to write to `DEPLOY_PATH` and `DEPLOY_STATE`. Put the Statistics Canada and ACS databases in `DEPLOY_STATE` once, as `statcan/statcan.sqlite` and `acs/acs.sqlite`, copied from where they were built, together with the versions published from them; from then on the workflow keeps them. To build one from nothing, run its importer (`sources/<source>/importer.py update`) where the database should be, since `update.py` never starts an empty one.

- **`static`:** nothing else. `DEPLOY_STATE` must not be inside `DEPLOY_PATH`, which is public.
- **`data`:** put a copy of this folder, without `data/`, on the server, run `serve.py` from it, and set `DEPLOY_STATE` to its `data` folder (the databases are `data/<source>/<source>.sqlite` there). Do not run the importers from cron as well: two writers would diverge.

**Deployment.** `deploy/deploy.sh` uploads a new version next to the live one with `rsync --link-dest`, so unchanged files are hard links. `remote.py activate` then swaps `manifest.json` atomically under a lock. `verify.py` reads the result through the public URL; if that fails, the previous version goes live again. An interrupted upload leaves only a `.partial` folder, which the next deployment removes.

For Statistics Canada and the ACS, `deploy/state.sh fetch` copies the database and the live manifest to the runner before the import (so finding nothing new publishes nothing), and `state.sh save` copies the database back once the new versions are live, keeping the one it replaces as `<source>.sqlite.previous`. The status file is published last. A failure before then leaves the server's databases and status as they were, so the next day's check tries again.

**Rollback.** Run the **Statistics rollback** workflow with a dataset (and optionally a version). On the server: `python3 remote.py [--layout data] rollback <server folder> <dataset> [version]`.

## Storage

Measured on the releases live on 7 December 2026:

| | Statistics Canada | ACS | Zillow | Redfin | MKTIQ |
|---|---|---|---|---|---|
| Daily check | one 5 MB table list | a few catalogue requests | HEAD requests | HEAD requests | one HEAD request |
| Download per import | only re-released tables | only new or republished periods | 249 MB | 5.7 GB | 220 KB |
| Database | 228 MB (kept on the server) | 2.7 GB (kept on the server) | 480 MB (temporary) | over 3.1 GB (temporary) | none |
| Published version | 88 MB, 13,826 files | 966 MB, 70,822 files | 117 MB, 58,141 files | 681 MB, 68,659 files | 225 KB, 1 file |
| Versions kept | 3 | 2 | 2 | 2 | 3 |
| Values | | | 13.4 million | 105.7 million | 817 rates |
| Full import | | | under 3 minutes | 23 minutes | seconds |

Small files take more room on disk than their size: with 4 KB blocks, the kept versions take about 360 MB (Statistics Canada), 2.2 GB (ACS), 470 MB (Zillow) and 1.7 GB (Redfin). On the server, plan for about 5 GB of published files, plus the Statistics Canada and ACS databases: about 3 GB, and up to twice that with the previous copies `state.sh` keeps. An ACS import copies its database to the runner and back: up to 2.7 GB each way, compressed in transit, and only the changed parts on the way back. A Redfin import needs about 6 GB of free space on the machine running it.

## Tests

```powershell
npm run test:statistics
# or: python -m unittest discover -s statistics-server -p "test_*.py"
```

The tests need no network. They use local sockets, temporary folders and excerpts of the sources' real files (`tests/market_fixtures.py` and the responses in each test file).

## Limitations

- **Canada.** No source for Canadian sale prices or price indexes can be republished, so Canada keeps Statistics Canada and CMHC (plus MKTIQ's tax rates).
- **Property tax.** Canadian rates cover the municipalities in MKTIQ's table only, and some are partial (Quebec's general tax, New Brunswick's local rate). The U.S. figure is an area's median taxes paid divided by its median home value (ACS), not any home's rate.
- **Metro areas** are each source's own, so Zillow and Redfin metro figures are not matched to each other.
- **City matching.** Cities are matched by name within a state, and a ZIP code that crosses county lines belongs to one county.
- **What the figures are.** Zillow's figures are model estimates and indexes. Redfin's are medians of the homes sold or listed in each period, so they move with the mix of homes. ACS figures are survey estimates. None is adjusted for inflation, and none values a particular home.
