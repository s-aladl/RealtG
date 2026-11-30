# PropertyScout statistics server

The Market tab reads Statistics Canada and U.S. Census Bureau ACS data from this service. Python importers store the data in SQLite and publish versioned JSON files; `serve.py` serves those files over HTTP. The extension connects through `VITE_STATISTICS_URL`.

Requires Python 3.10 or later. Uses the standard library only.

```
statistics-server/
  serve.py              read-only HTTP server for the published files (port 8788)
  publishing.py         shared by both imports: SQLite meta, versioned publish (manifest last), pruning
  statcan/              Statistics Canada import and table definitions
    importer.py           WDS → SQLite → JSON
    datasets.py           which tables and metrics are imported
  acs/                  U.S. Census Bureau ACS import and table definitions
    importer.py           Census Data API → SQLite → JSON
    datasets.py           which tables and variables are imported
  tests/                test_serve.py, test_statcan.py, test_acs.py (no network)
  .env                  CENSUS_API_KEY (gitignored; see .env.example)
  data/                 gitignored
    statcan/              statcan.sqlite, public/
    acs/                  acs.sqlite, public/
```

## Local development

The extension uses `https://192-18-158-93.sslip.io/statistics` by default. To use a local server, set `VITE_STATISTICS_URL=http://127.0.0.1:8788` in the root `.env` file and rebuild the extension.

From the repository root:

```powershell
python statistics-server/serve.py
python statistics-server/serve.py --host 0.0.0.0 --port 8788 --verbose
```

`npm run stats` also starts the server, using the project's `.venv` interpreter when available. The server listens on `127.0.0.1:8788` by default and exits if the port is in use.

| Environment variable | Setting |
|---|---|
| `STATISTICS_HOST` | Bind address |
| `STATISTICS_PORT` | HTTP port |
| `STATISTICS_ALLOW_ORIGIN` | CORS origin; defaults to `*` |
| `STATCAN_PUBLIC_DIR` | Statistics Canada published files |
| `ACS_PUBLIC_DIR` | ACS published files |

`serve.py` reads these from the process environment or command-line options, rather than loading a `.env` file.

The server serves existing files. Import data separately:

```powershell
python statistics-server/statcan/importer.py update
python statistics-server/acs/importer.py update
```

The ACS importer requires `CENSUS_API_KEY`. See [STATCAN.md](STATCAN.md) and [ACS.md](ACS.md) for tables, storage formats and import options. Paths default to this folder regardless of the working directory. The importers can also run as modules from here, such as `python -m statcan.importer update`.

Each import writes the version's files before replacing `manifest.json`. The running server picks up published versions without restarting. Before the first import, dataset requests return 404.

## HTTP interface

The extension's response types are defined in `src/domain/statistics/models.ts`, `src/domain/statcan/models.ts` and `src/domain/acs/models.ts`.

| Request | Response |
|---|---|
| `GET /health` | Service name and the current version of each dataset, or `null` if unpublished |
| `GET /statcan/manifest.json` | current version, file paths (`paths.geography`, `paths.geographies`), tables, metrics, statuses, licence, attribution |
| `GET /statcan/v/<version>/geographies.json` | Canadian areas except dissemination areas: id, level, code, name, parents |
| `GET /statcan/v/<version>/geo/<area id>.json` | one area with all its series |
| `GET /statcan/v/<version>/da/<census division>.json` | dissemination areas in one census division |
| `GET /acs/manifest.json` | current version, `paths.geography`, `paths.places`, tables, metrics, statuses, attribution |
| `GET /acs/v/<version>/geo/<area id>.json` | one U.S. area with its parents and series |
| `GET /acs/v/<version>/places/<state fips>.json` | `[{id, name}]` places in a state, for matching city names |

- Clients read the manifest, then the versioned files it names. By default, three Statistics Canada versions and two ACS versions are retained for clients still reading an older manifest.
- `manifest.json`: `Cache-Control: no-cache` with an ETag (a revalidation is a 304). Files under `v/`: `public, max-age=31536000, immutable`.
- 404 with `{"error": "Not found."}` means not published, e.g. an area without statistics. Only `GET`, `HEAD` and `OPTIONS` are answered; other methods get 405.
- `Access-Control-Allow-Origin: *` (the data is public), responses gzipped when accepted, `X-Content-Type-Options: nosniff`.
- Statistics Canada points are `[date, value, status]`. ACS points add the 90% margin of error as a fourth field. Missing values are `null` with the agency's status.

## Hosting

Set the service URL when building the extension:

```
VITE_STATISTICS_URL=https://stats.example.com
```

Two ways to host it:

1. **Run `serve.py`** behind a reverse proxy that adds HTTPS (e.g. nginx `proxy_pass http://127.0.0.1:8788;`, or a path such as `/propertyscout-stats/` on a server that already hosts another site). Run it as a service (systemd) and the imports from cron on the same machine.
2. **Static hosting.** Serve `data/statcan/public` at `/statcan/` and `data/acs/public` at `/acs/` using nginx, object storage or a CDN. Preserve the cache and CORS headers; [STATCAN.md](STATCAN.md#serving-them) includes an nginx example. The `/health` route is provided by `serve.py`, rather than a published file.

The SQLite databases stay on the machine running the imports. Only the published folders need to be served. When copying a release to another host, copy `v/` first and `manifest.json` last.

## Tests

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s statistics-server -p "test_*.py"
```

On other platforms, use `python` or `python3` in place of the Windows virtual-environment path. Server tests use local sockets and temporary folders. Import tests use saved response excerpts and run without contacting the agencies.
