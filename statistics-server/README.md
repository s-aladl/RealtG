# PropertyScout statistics server

The area statistics behind the market tab, kept apart from the web app: the Statistics Canada and U.S. Census Bureau ACS imports, their databases, the published files and a small read-only HTTP server. The app reaches it only over the network (`VITE_STATISTICS_URL`), and nothing here imports from `src/` or the other way round, so this folder can move to its own machine without changing the app.

```
statistics-server/
  serve.py              read-only HTTP server for the published files (port 8788)
  publishing.py         shared by both imports: SQLite meta, versioned publish (manifest last), pruning
  statcan/              Statistics Canada (STATCAN.md)
    importer.py           WDS → SQLite → JSON
    datasets.py           which tables and metrics are imported
  acs/                  U.S. Census Bureau ACS 5-year estimates (ACS.md)
    importer.py           Census Data API → SQLite → JSON
    datasets.py           which tables and variables are imported
  tests/                test_serve.py, test_statcan.py, test_acs.py (no network)
  .env                  CENSUS_API_KEY (gitignored; see .env.example)
  data/                 gitignored
    statcan/              statcan.sqlite, public/
    acs/                  acs.sqlite, public/
```

Everything is Python standard library (3.10+). No packages to install.

## Running it

The app uses the hosted server (`https://192-18-158-93.sslip.io/statistics`) by default. `npm run stats` starts one locally; point the app at it with `VITE_STATISTICS_URL=http://127.0.0.1:8788` and rebuild. Directly:

```powershell
python statistics-server/serve.py                       # http://127.0.0.1:8788
python statistics-server/serve.py --host 0.0.0.0 --port 8788 --verbose
```

Options can also come from the environment: `STATISTICS_HOST`, `STATISTICS_PORT`, `STATISTICS_ALLOW_ORIGIN`, `STATCAN_PUBLIC_DIR`, `ACS_PUBLIC_DIR`. A port already in use stops it with a message rather than letting two servers answer.

Refresh the data with the imports, from the project folder or anywhere else (paths are relative to this folder):

```powershell
python statistics-server/statcan/importer.py update     # daily is enough; see STATCAN.md
python statistics-server/acs/importer.py update         # monthly; needs CENSUS_API_KEY; see ACS.md
```

The importers can also be run as modules from this folder (`python -m statcan.importer update`). A running server picks up a new version immediately: the imports write the version's files first and `manifest.json` last.

## HTTP interface

This is the whole contract between the app and the statistics server. The app's types for it are in `src/domain/statistics/models.ts`, `src/domain/statcan/models.ts` and `src/domain/acs/models.ts`.

| Request | Response |
|---|---|
| `GET /health` | `{"service": "propertyscout-statistics", "datasets": {"statcan": "<version>" \| null, "acs": …}}` |
| `GET /statcan/manifest.json` | current version, file paths (`paths.geography`, `paths.geographies`), tables, metrics, statuses, licence, attribution |
| `GET /statcan/v/<version>/geographies.json` | every Canadian area: id, level, code, name, parents |
| `GET /statcan/v/<version>/geo/<area id>.json` | one area with all its series |
| `GET /acs/manifest.json` | current version, `paths.geography`, `paths.places`, tables, metrics, statuses, attribution |
| `GET /acs/v/<version>/geo/<area id>.json` | one U.S. area with its parents and series |
| `GET /acs/v/<version>/places/<state fips>.json` | `[{id, name}]` places in a state, for matching city names |

- Clients read the manifest, then only files under the version it names. Older versions stay for a while (3 for Statistics Canada, 2 for ACS) so a client mid-way through an old version can finish.
- `manifest.json`: `Cache-Control: no-cache` with an ETag (a revalidation is a 304). Files under `v/`: `public, max-age=31536000, immutable`.
- 404 with `{"error": "Not found."}` means not published, e.g. an area without statistics. Only `GET`, `HEAD` and `OPTIONS` are answered; other methods get 405.
- `Access-Control-Allow-Origin: *` (the data is public), responses gzipped when accepted, `X-Content-Type-Options: nosniff`.
- Series points are `[date, value, status, margin of error]`; missing values are `null` with the agency's status. Details per dataset in STATCAN.md and ACS.md.

## Moving it to a server

The app only needs the URL, set when the app is built:

```
VITE_STATISTICS_URL=https://stats.example.com
```

Two ways to host it:

1. **Run `serve.py`** behind a reverse proxy that adds HTTPS (e.g. nginx `proxy_pass http://127.0.0.1:8788;`, or a path such as `/propertyscout-stats/` on a server that already hosts another site). Run it as a service (systemd) and the imports from cron on the same machine.
2. **Plain files.** Because every response is a static file, nginx, object storage or a CDN can serve `data/statcan/public` at `/statcan/` and `data/acs/public` at `/acs/` directly, with the same headers (example in STATCAN.md). `serve.py` is then not needed in production.

The databases (`*.sqlite`, about 3 GB) stay where the imports run; only `public/` has to be served (about 1 GB with two ACS versions). When the imports run on another machine, copy the `v/` folders first and `manifest.json` last.

## Tests

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s statistics-server -p "test_*.py"
```

The server is tested against a real socket and temporary folders; the imports against real response lines copied into the tests. Nothing contacts the agencies.
