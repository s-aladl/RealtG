# U.S. Census Bureau ACS data

`acs/importer.py` downloads American Community Survey (ACS) 5-year estimates from the Census Data API. It stores observations in `data/acs/acs.sqlite` and publishes versioned JSON in `data/acs/public` for the Market tab. Paths are relative to `statistics-server/`.

The dataset covers area home values, rents, vacancy, incomes, owner costs, tenure, housing stock and population. Listing collection and storage are separate. See [README.md](README.md) for server setup and the HTTP interface.

## API key and terms of use

- Set `CENSUS_API_KEY` in the environment or in `statistics-server/.env`; see [.env.example](.env.example). Request a key at <https://api.census.gov/data/key_signup.html>.
- The importer sends the key to `api.census.gov` with data queries. Catalogue and variable metadata requests do not require it. Error messages redact the key; databases, published files and browser code do not contain it.
- One request at a time, a 1-second pause between requests, and retries after 10 s and 60 s on HTTP 429/5xx or dropped connections. Responses are size-bounded.
- The app shows the notice the [Terms of Service](https://www.census.gov/data/developers/about/terms-of-service.html) require: *"This product uses the Census Bureau Data API but is not endorsed or certified by the Census Bureau."* Census Bureau logos are not used.

## Usage

Run from the repository root with Python 3.10 or later:

```bash
python statistics-server/acs/importer.py update
python statistics-server/acs/importer.py update --years 2024 --levels nation state
python statistics-server/acs/importer.py update --force
python statistics-server/acs/importer.py export --force
python statistics-server/acs/importer.py status
python statistics-server/acs/importer.py lookup 78701 --city Austin --state TX
```

`update` imports new or changed periods and publishes them. `--force` downloads unchanged periods as well. `export --force` republishes the stored data without downloading it.

Without `--years`, the importer discovers the newest published release and includes the two preceding non-overlapping periods. A monthly scheduled `update` checks the catalogue and skips unchanged imports.

## What is imported

**Periods.** Three non-overlapping 5-year periods, spaced five years apart. For a newest release ending in 2024, these are 2010–2014, 2015–2019 and 2020–2024. Comparisons use non-overlapping periods. Dollar values use each period's own dollars, without adjustment between periods.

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

B25031 (rent by bedrooms) is not published for 2010–2014 and is recorded as missing for that period.

**Variable matching.** Codes and label punctuation change between years, so `acs/datasets.py` identifies variables by label path. Each path must match exactly one estimate in that year's table. Missing or ambiguous matches are reported, and the table is skipped for that year. Resolved variables are cached by year in the `tables` table.

## Stored format

`observations(grp, geo_id, metric, dimensions, ref_date, value, status, moe, unit, vintage)` with `ref_date` the period's last year and `moe` the published 90% margin of error.

- **Missing values:** `null` with status `n` for too few sample observations or `x` for not applicable.
- **Open-ended medians** (the API's `2000001` with annotation "2,000,000+") are stored as the published bound (2,000,000) with status `+`, or `-` for the lowest interval.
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

Each series contains `metric`, `dimensions`, `unit`, `source` (table id), `boundaries` and `points`. Points are `[period end year, value, status, moe]`. Areas without a published value are omitted. Two versions are retained.

`serve.py` serves the files at `/acs`; the extension uses `VITE_STATISTICS_URL` as the service base URL. For static hosting, use `Cache-Control: no-cache` for the manifest and immutable caching for `v/`. See [README.md](README.md#hosting) and the [nginx example](STATCAN.md#serving-them).

## How the app matches a location

The extension matches locations in `src/domain/acs/areas.ts`. The importer's `lookup` command also accepts a ZIP code or city and state.

1. The location's 5-digit ZIP code → ZCTA with the same code. ZCTAs approximate ZIP delivery areas; PO Box and single-building ZIP codes have none, which the app says.
2. The ZCTA's `parents`: county, metro/micro area, state, nation.
3. The geocoder's city → the place of that name in the state (`places/<fips>.json`), ignoring the place type ("Kansas City city"), case, accents and St./Ft./Mt. The extension prefers an incorporated place over a CDP of the same name and reports ambiguous matches.
4. The state from the location's state code.

## Adding a table

Add a `Table` to `acs/datasets.py` with label paths copied from `https://api.census.gov/data/<year>/acs/acs5/groups/<table>.json` for every imported year, add its metrics to `METRICS`, add a test with the real labels, and run `update`. The definition change re-imports every period.
