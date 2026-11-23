# Statistics Canada housing statistics

`statcan/importer.py` downloads Statistics Canada tables through the official [Web Data Service (WDS)](https://www.statcan.gc.ca/en/developers/wds), normalises them into one SQLite table, and publishes static JSON files that `serve.py` (or any web server) serves to the app. See [README.md](README.md) for the server and its HTTP interface.

These are **aggregate statistics about areas** (price indexes, median incomes, average rents, counts). They are stored in their own database and files and are never joined with, or stored next to, the individual property listings that the collectors gather. Nothing is estimated or filled in: a value Statistics Canada did not publish is stored as `null` with its status symbol.

Only the Python standard library is used (Python 3.10+, with SQLite 3.33+, which Python bundles).

## Running it

From the project folder:

```powershell
# A small sample first: one price table and the postal-code (FSA) populations
.\.venv\Scripts\python.exe statistics-server/statcan/importer.py update --tables 18100205,98100019

# Every table in statcan/datasets.py (about 250 MB of downloads the first time)
.\.venv\Scripts\python.exe statistics-server/statcan/importer.py update

.\.venv\Scripts\python.exe statistics-server/statcan/importer.py status        # each table's release, import time and errors
.\.venv\Scripts\python.exe statistics-server/statcan/importer.py export --force # publish again without importing
.\.venv\Scripts\python.exe statistics-server/statcan/importer.py lookup "N6A 1J3" --city London --province ON
```

Everything goes to `statistics-server/data/statcan/` (ignored by git): `statcan.sqlite`, temporary downloads and the published files in `public/`. `--data-dir` moves all of it; `--out` moves only the published files, e.g. to a web server's folder.

`update` exits with status 1 when any table failed, so a scheduler can alert on it. A failed table keeps its previous values and is tried again on the next run.

## Refreshing

Run `update` on a schedule. It is cheap when nothing is new:

1. One request (`getAllCubesListLite`) returns every table's release time.
2. A table is downloaded only when its release time differs from the last successful import, when its definition in `statcan/datasets.py` changed (or `PARSER_VERSION` was bumped), or when its last attempt failed. `--force` downloads everything.
3. Each table is applied in one transaction, as a difference against what is stored: new values are inserted, revised values or statuses updated, values Statistics Canada withdrew removed. The primary key (table, area, metric, breakdown, reference date) makes duplicates impossible.
4. When anything changed, a new version of the files is published. Otherwise nothing is written.

Tables are released on their own schedules (monthly price index and housing starts, quarterly asking rents, annual rents and population estimates, five-yearly census tables). The release-time check handles all of them, so one daily run is enough. Statistics Canada publishes at 8:30 Eastern time; run after that, for example from cron on the server:

```cron
30 10 * * *  cd /opt/propertyscout && python3 statistics-server/statcan/importer.py --out /var/www/propertyscout-data/statcan update >> /var/log/statcan-import.log 2>&1
```

Downloads go one table at a time with a pause between them. Timeouts, dropped connections, HTTP 429 and 5xx are retried twice (after 5 and 30 s); other errors fail that table only. Downloads larger than `--max-download-mb` (200 MB) stop.

## Tables

| Topic | Table | What is kept | Areas | Frequency |
|---|---|---|---|---|
| prices | [18-10-0205-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=1810020501) New housing price index | total, house only, land only | Canada, provinces, CMAs | monthly since 1981 |
| prices | [46-10-0030-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=4610003001) Residential property owners, buyers and sale prices | average/median market sale price, owners' total assessment value, owners | provinces | annual |
| prices | [98-10-0256-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=9810025601) Owner-estimated dwelling value | median and average value by structural type | Canada, provinces, CMAs, CAs | 2021 census |
| rent | [34-10-0133-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=3410013301) CMHC average rents | row and apartment structures of three units and over, by bedrooms | CMAs, CAs, municipalities | annual since 1987 |
| rent | [46-10-0092-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=4610009201) Asking and paid rent (experimental) | by unit type | CMAs | quarterly since 2019 |
| rent | [34-10-0130-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=3410013001), [34-10-0131-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=3410013101), [34-10-0132-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=3410013201) CMHC vacancy rates | row and apartment structures of three units and over | CMAs; CAs of 50,000+; smaller CAs and cities | annual since 1989–92 |
| income | [98-10-0057-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=9810005701) and [98-10-0058-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=9810005801) Household income | median total and after-tax household income (2020, 2015), households (2021, 2016) | provinces, census divisions, municipalities, CMAs, CAs, **census tracts** | census |
| affordability | [98-10-0252-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=9810025201) Shelter-cost-to-income ratio | households by ratio and tenure | Canada, provinces, CMAs, CAs | 2021 census |
| ownership | [98-10-0239-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=9810023901) Structural type of dwelling by tenure | households by owner/renter, dwelling type and condominium status | Canada, provinces, CMAs, CAs | 2021 census |
| property | [46-10-0101-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=4610010101) Residential properties by period of construction | properties, dwellings, average/median assessment value | provinces, CMAs, municipalities | annual (experimental) |
| population | [17-10-0155-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=1710015501), [17-10-0148-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=1710014801) Population estimates | total population | municipalities; CMAs and CAs | annual since 2001 |
| population | [98-10-0003-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=9810000301), [98-10-0014-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=9810001401), [98-10-0015-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=9810001501), [98-10-0019-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=9810001901) Census counts | population, private dwellings, occupied dwellings, land area | CMAs and municipalities, census tracts, **dissemination areas**, **FSAs** | census |
| construction | [34-10-0154-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=3410015401) CMHC starts, under construction, completions | by dwelling type | CMAs | monthly since 1972 |

The four census count tables also supply the **geography hierarchy** (dissemination area → municipality → census division → province; municipality → CMA/CA; census tract → CMA/CA; FSA) from the parent links in their metadata.

Not included yet: building permits (34-10-0292, 375 MB zipped), detailed property characteristics (46-10-0093/0094/0095, 350–590 MB) and buyers' price-to-income ratio (46-10-0099, 350 MB). They exceed the default download limit. Adding one means inspecting its dimensions first, then adding a `Dataset` (see below).

## Stored format

`statcan.sqlite`:

- `observations`: one row per value: `product_id` (source table), `geo_id`, `metric`, `dimensions` (JSON breakdown, e.g. `{"Type of unit":"Two bedroom units"}`, `{}` when none), `ref_date` (`YYYY`, `YYYY-MM`; quarters use their first month), `value` (`null` when not published), `status` (Statistics Canada symbol), `unit`, `vintage` (the boundary year of the area).
- `geographies`: `geo_id`, `level`, `code`, `name`, `dguid`. Names from the 2021 census hierarchy tables win over names in other tables.
- `geo_parents`: `geo_id` → `parent_id`, per source table.
- `datasets`: release time, import time, last error, values and skipped-row counts per table.

**Area ids** come from the Statistics Canada DGUID and don't include the boundary year (stored separately as `vintage`): `ca-country`, `ca-pr-35`, `ca-cd-3539`, `ca-csd-3539036`, `ca-cma-555` (CMAs and CAs), `ca-cmapart-35505` (a CMA's part in one province), `ca-ct-5550001.00`, `ca-da-35390001`, `ca-fsa-N6A`. Older tables use 2011 or 2016 boundaries for the same code; compare `vintage` when that matters. Rows without a usable DGUID (for example "Saint John, Fredericton, and Moncton" in the price index, or "All census metropolitan areas") are skipped and counted, never assigned to an area.

**Only the relevant series are kept.** CMHC rents and vacancy rates use CMHC's broadest rental universe (row and apartment structures of three units and over); narrower subsets such as apartments of six units and over are not imported. Where tables overlap for the same area and metric (the three vacancy tables, the census count tables, the two population estimate tables), `Dataset.defer_to` names the preferred table and only its series is published for that area; the database keeps both. A table removed from `statcan/datasets.py` is deleted from the database on the next `update`, so it stops being published.

**Stored values are never combined across tables.** The same metric from two tables (population from the annual estimates and from the census) stays two series with their own `source`. The app's key figures may calculate from published values (owner share of households, home value ÷ household income, 12-month housing-start totals) and always list every table used.

**Status symbols** (`statuses` in the manifest): `..` not available, `...` not applicable, `x` suppressed (confidentiality), `F` too unreliable to publish, `E` use with caution, `r` revised, `A`–`D` data quality grades. Values multiplied by a scale factor (thousands, millions) are stored in units.

## Published files

```
public/
  manifest.json                      replaced last; short cache
  v/<version>/geographies.json       every area except dissemination areas: id, level, code, name, parents
  v/<version>/geo/<geo_id>.json      one area: its parents and all its series
  v/<version>/da/<census division>.json   dissemination areas of one census division (first 4 digits of the DA code)
```

An area file:

```json
{"id":"ca-cma-535","level":"census_metropolitan_area","code":"535","name":"Toronto","parents":[],
 "series":[{"metric":"new_housing_price_index","dimensions":{},"unit":"Index, 201612=100",
            "source":"18-10-0205-01","boundaries":"2011","points":[["1981-01",28,null],["2026-10",104.7,null]]}]}
```

`manifest.json` lists the version and file paths, every table (number, title, topic, frequency, release time, link), the metric labels and units, the status meanings, the licence and the attribution text. Clients read the manifest, then the files of the version it names. A new version is written in full before the manifest points to it, and the last three versions are kept (`--keep-versions`), so a client that read the old manifest can finish.

### Serving them

`serve.py` serves the folder at `/statcan` (README.md). To serve it as plain files instead, point a web server at the published folder, e.g. nginx:

```nginx
# The app reads <VITE_STATISTICS_URL>/statcan/… and /acs/…
location /statcan/ {
    alias /var/www/propertyscout-data/statcan/;
    gzip on; gzip_types application/json;
    add_header Access-Control-Allow-Origin "*";
    location ~ /v/ { add_header Cache-Control "public, max-age=31536000, immutable"; add_header Access-Control-Allow-Origin "*"; }
    location = /statcan/manifest.json { add_header Cache-Control "no-cache"; add_header Access-Control-Allow-Origin "*"; }
}
# /acs/ the same way, with alias /var/www/propertyscout-data/acs/;
```

The data is open (Statistics Canada Open Licence), so allowing every origin is fine. If you run the import on another machine, copy the version folders first and the manifest last (`rsync -a public/v/ server:/var/www/propertyscout-data/statcan/v/ && rsync public/manifest.json server:/var/www/propertyscout-data/statcan/`).

## Postal codes

The first three characters of a postal code are its forward sortation area (FSA), and the census publishes counts for every FSA. That mapping is exact. Finer areas need a location:

- **Municipality and everything above it.** Give `lookup` the city and province that the app's geocoder already returns. It matches the census subdivision by name in that province (accents and punctuation ignored), then follows the hierarchy to the census division, CMA/CA and province. An ambiguous name returns every match.
- **Census tract and dissemination area.** Statistics Canada's postal-code-to-area file (PCCF) is licensed and not free. The free Geographic Attribute File and boundary files (with dissemination-area points and their tract, municipality and CMA) are only on `www12.statcan.gc.ca`, which shows a browser security check to scripts, so they are not downloaded automatically. Tract and dissemination-area values are imported and published. A point lookup can be added once that file is downloaded by hand.

The app's market analytics tab does exactly this (`src/domain/statcan/areas.ts`). Postal codes that the geocoder cannot place have no city, so only the postal area, province and Canada are shown for them. The extension can do the same with the published files: postal code → `geo/ca-fsa-XXX.json`; city and province → match a census subdivision in `geographies.json` (whose code begins with the province code), then follow `parents`.

## Adding or changing a table

1. Find it with WDS (`getAllCubesListLite`) and check its size (`getFullTableDownloadCSV/<id>/en` gives the zip link).
2. Read its CSV header and dimension members.
3. Add a `Dataset` to `statcan/datasets.py`: the measure dimension and its metrics, the dimensions to keep at one member (usually "Total"), and the breakdown dimensions. Add new metric ids to `METRICS`.
4. Run `update --tables <id>`. The import stops with a clear error if a dimension is unaccounted for, a kept member is missing, or two values would share a key. Changing a definition re-imports that table on the next run.
5. Add a test with a few lines copied from the real file to `tests/test_statcan.py`.

Run the tests with:

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s scripts -p "test_*.py"
```

## Licence

Statistics Canada data is used under the [Statistics Canada Open Licence](https://www.statcan.gc.ca/en/reference/licence). Show the attribution from the manifest wherever the data appears ("Source: Statistics Canada, table …"). CMHC tables are republished by Statistics Canada under the same licence.
