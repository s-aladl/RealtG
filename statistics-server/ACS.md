# U.S. Census Bureau ACS data

`acs/importer.py` is the U.S. counterpart of `statcan/importer.py`. It downloads American Community Survey (ACS) 5-year estimates from the Census Data API, keeps them in SQLite (`statistics-server/data/acs/acs.sqlite`) and publishes static, versioned JSON (`statistics-server/data/acs/public`) for the market analytics tab of U.S. locations. It uses only the Python standard library.

These are area statistics (home values, rents, vacancy, incomes, owner costs, tenure, housing stock, population), never listings. They do not enter listing storage, feed merging or feed statistics, and listings never enter this database.

## API key and terms of use

- The key is read from `CENSUS_API_KEY` in the environment or in `statistics-server/.env` (gitignored; see `.env.example` here). Request a free key at <https://api.census.gov/data/key_signup.html>.
- The key is sent only to `api.census.gov`, only with data queries (catalogue and variable metadata are requested without it), and is removed from every error message. It is never stored in the database, the published files or logs, and never reaches the browser.
- One request at a time, a 1-second pause between requests, and retries after 10 s and 60 s on HTTP 429/5xx or dropped connections. Responses are size-bounded.
- The app shows the notice the [Terms of Service](https://www.census.gov/data/developers/about/terms-of-service.html) require: *"This product uses the Census Bureau Data API but is not endorsed or certified by the Census Bureau."* Census Bureau logos are not used.

## Usage

```bash
.venv/Scripts/python.exe statistics-server/acs/importer.py update                    # new or changed periods, then publish
.venv/Scripts/python.exe statistics-server/acs/importer.py update --years 2024 --levels nation state   # small sample
.venv/Scripts/python.exe statistics-server/acs/importer.py update --force            # re-download everything
.venv/Scripts/python.exe statistics-server/acs/importer.py export --force            # publish again
.venv/Scripts/python.exe statistics-server/acs/importer.py status
.venv/Scripts/python.exe statistics-server/acs/importer.py lookup 78701 --city Austin --state TX
```

A full import (3 periods × 6 area levels) takes about 15 minutes and makes a few hundred API requests; the publish writes about 70,000 small area files.

**Refresh schedule.** The Census Bureau releases each new 5-year period in December (the 2021–2025 period in December 2026). Run `update` once a month, e.g. `0 6 2 * *`; unchanged periods cost one catalogue request each. Without `--years`, `update` finds the newest release and imports it with the two non-overlapping periods before it.

## What is imported

**Periods.** By default the newest 5-year period and the two before it that do not overlap it (2010–2014, 2015–2019, 2020–2024). The Census Bureau advises against comparing overlapping 5-year periods, so "change" in the app always compares non-overlapping ones. Dollar values are in each period's own inflation-adjusted dollars and are **not** adjusted between periods; the app says so.

**Areas.** Nation, states, metropolitan/micropolitan areas (CBSAs), counties, places (cities, towns, villages, CDPs) and ZIP Code Tabulation Areas (ZCTAs). Census tracts are not imported: matching an address to a tract needs a geocoder lookup the app does not make.

**Tables** (detailed tables from `acs/acs5`, the profile from `acs/acs5/profile`):

| Topic | Table | Kept |
|---|---|---|
| prices | B25077, B25076, B25078 | median, lower- and upper-quartile home value (owner-occupied, owners' estimates) |
| rent | B25064, B25031, B25058 | median gross rent, by bedrooms; median contract rent |
| rent | DP04 | homeowner and rental vacancy rates |
| income | B19013, B25119 | median household income, by tenure |
| affordability | B25071, B25092, B25088, B25070 | median rent and owner costs as a share of income; median owner costs with/without a mortgage; renters by rent burden |
| ownership | B25003 | occupied homes by tenure |
| property | B25024, B25034, B25035, B25018 | homes by units in structure and by year built; median year built; median rooms |
| population | B01003, B01002, B11001 | population, median age, households |

B25031 (rent by bedrooms) is not published for 2010–2014; such tables are recorded as missing for that year, never filled in.

**Variables are found by label, not code.** Codes and label punctuation change between years ("Total" vs "Total:", "(in 2014 Inflation-adjusted dollars)"), so each variable is a label path that must match exactly one estimate of its table in that year (`acs/datasets.py`); otherwise the table is reported and skipped for that year. Resolved variables are cached per year in the `tables` table.

## Stored format

`observations(grp, geo_id, metric, dimensions, ref_date, value, status, moe, unit, vintage)` with `ref_date` the period's last year and `moe` the published 90% margin of error.

- **Missing values stay null with a status:** `n` too few sample observations, `x` not applicable.
- **Open-ended medians** (the API's `2000001` with annotation "2,000,000+") are stored as the published bound (2,000,000) with status `+` (or `-` for the lowest interval). The internal code is never shown.
- **Margins of error** that are special values (controlled estimates, open intervals) are null.
- Area ids are `us-nation`, `us-state-<fips>`, `us-county-<fips>`, `us-cbsa-<code>`, `us-place-<state fips + place fips>`, `us-zcta-<zip>`; `vintage` is the boundary year (ZCTAs: 2010 before the 2020–2024 period, 2020 after).

**Incremental.** The unit of import is one period and one area level. It is downloaded again only when the Census Bureau's catalogue date for the dataset changes, the registry or `PARSER_VERSION` changes, the last attempt failed, or with `--force`. Each import applies only the differences in one transaction (no duplicates), and `data_version` changes only when something did.

**Area hierarchy** comes from two free Census Bureau files (no key): the 2020 ZCTA–county relationship file (each ZCTA belongs to the county holding most of its land) and the July 2023 CBSA delineation file (county → metro/micro area). Connecticut's counties were replaced by planning regions from 2022, so the 2020–2024 period has planning-region "counties" that the 2020 relationship file does not name; Connecticut ZIP areas then show the old county's earlier periods only.

## Published files

```
statistics-server/data/acs/public/
  manifest.json                       written last; names the current version, tables, metrics, statuses, attribution
  v/<version>/geo/<area id>.json      { id, level, code, name, parents: [containing areas, most local first], series: [...] }
  v/<version>/places/<state fips>.json  [{ id, name }] places of the state, for matching a city name
```

Each series is `{ metric, dimensions, unit, source (table id), boundaries, points: [[period end year, value, status, moe], …] }`. Areas without a single published value are not written. Two versions are kept. Serve the folder as plain files exactly like the Statistics Canada one (see STATCAN.md): `manifest.json` with `Cache-Control: no-cache`, everything under `v/` immutable. `serve.py` serves it at `/acs` (README.md); the app reads it from `VITE_STATISTICS_URL`.

## How the app matches a location

`src/domain/acs/areas.ts` (and `lookup` here):

1. The location's 5-digit ZIP code → ZCTA with the same code. ZCTAs approximate ZIP delivery areas; PO Box and single-building ZIP codes have none, which the app says.
2. The ZCTA's `parents`: county, metro/micro area, state, nation.
3. The geocoder's city → the place of that name in the state (`places/<fips>.json`), ignoring the place type ("Kansas City city"), case, accents and St./Ft./Mt.; an incorporated place wins over a CDP of the same name, and real ties are reported instead of guessed.
4. The state from the location's state code.

## Adding a table

Add a `Table` to `acs/datasets.py` with label paths copied from `https://api.census.gov/data/<year>/acs/acs5/groups/<table>.json` for every imported year, add its metrics to `METRICS`, add a test with the real labels, and run `update`. The definition change re-imports every period.
