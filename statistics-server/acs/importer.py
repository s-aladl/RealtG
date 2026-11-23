"""U.S. Census Bureau American Community Survey (ACS) 5-year estimates for U.S. market data.

Downloads the tables in acs/datasets.py from the Census Data API for the nation, states,
metro/micro areas, counties, places (cities and towns) and ZIP code tabulation areas, keeps
them in SQLite (statistics-server/data/acs/acs.sqlite) and publishes static JSON for the app (statistics-server/data/acs/public).
Standard library only. See ACS.md.

    python statistics-server/acs/importer.py update            # import new or changed periods, then publish
    python statistics-server/acs/importer.py update --years 2024 --levels state
    python statistics-server/acs/importer.py export --force
    python statistics-server/acs/importer.py status
    python statistics-server/acs/importer.py lookup 78701 --city Austin --state TX

The API key comes from the CENSUS_API_KEY environment variable (or statistics-server/.env).
It is sent only to api.census.gov, never written to the database, the published files or logs.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import re
import sqlite3
import sys
import time
import unicodedata
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen
from xml.etree import ElementTree

# Runs as `python statistics-server/acs/importer.py …` or `python -m acs.importer …` (from statistics-server).
SERVER_DIR = Path(__file__).resolve().parent.parent
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))
from acs.datasets import (CBSA_DELINEATION_URL, LEVELS, METRICS, STATE_FIPS, STATUS_NOTES, TABLES,  # noqa: E402
                          ZCTA_COUNTY_URL, Table)
from publishing import bump_data_version, compact, get_meta, log, set_meta, start_release, utc_now, write_json  # noqa: E402

API = 'https://api.census.gov/data'
REFERENCE_HOST = 'https://www2.census.gov/'
USER_AGENT = 'PropertyScout-acs-import/1.0'
ROOT = SERVER_DIR
DATA_DIR = ROOT / 'data' / 'acs'
#: The API accepts at most 50 variables per request, the geography included.
MAX_VARIABLES = 48
#: Non-overlapping 5-year periods: the Census Bureau advises against comparing overlapping ones.
PERIOD_STEP = 5
PERIODS = 3
ATTRIBUTION = ('Source: U.S. Census Bureau, American Community Survey 5-year estimates (tables listed under datasets). '
               'This product uses the Census Bureau Data API but is not endorsed or certified by the Census Bureau.')
TERMS = {'name': 'Census Bureau Data API Terms of Service', 'url': 'https://www.census.gov/data/developers/about/terms-of-service.html'}


class ApiError(RuntimeError):
    pass


class TableError(RuntimeError):
    pass


def api_key(environ=os.environ, env_file: Path = ROOT / '.env'):
    if environ.get('CENSUS_API_KEY'):
        return environ['CENSUS_API_KEY'].strip()
    if env_file.exists():
        for line in env_file.read_text(encoding='utf-8').splitlines():
            name, _, value = line.partition('=')
            if name.strip() == 'CENSUS_API_KEY' and value.strip():
                return value.strip().strip('"\'')
    return None


class CensusApi:
    """Census Data API client: one request at a time, polite pauses, retries on 429/5xx and dropped
    connections, bounded response sizes. The key is never included in errors or logs."""

    def __init__(self, key, opener=urlopen, sleep=time.sleep, pause=1.0, retry_delays=(10, 60), timeout=180, limit=96 * 2**20):
        self.key, self.opener, self.sleep, self.pause = key, opener, sleep, pause
        self.retry_delays, self.timeout, self.limit = retry_delays, timeout, limit
        self._last = 0.0

    def _redact(self, text):
        return text.replace(self.key, '<key>') if self.key else text

    def _open(self, url, limit):
        for attempt, delay in enumerate((*self.retry_delays, None)):
            wait = self._last + self.pause - time.monotonic()
            if wait > 0:
                self.sleep(wait)
            try:
                with self.opener(Request(url, headers={'User-Agent': USER_AGENT}), timeout=self.timeout) as response:
                    status = getattr(response, 'status', 200)
                    body = response.read(limit + 1)
                self._last = time.monotonic()
                if len(body) > limit:
                    raise ApiError(f'response larger than {limit // 2**20} MB')
                return status, body
            except HTTPError as error:
                self._last = time.monotonic()
                try:
                    detail = error.read(500).decode('utf-8', 'replace').strip()
                except (OSError, ValueError):
                    detail = ''
                error.close()
                if (error.code == 429 or error.code >= 500) and delay is not None:
                    self.sleep(delay)
                    continue
                raise ApiError(self._redact(f'HTTP {error.code}: {detail[:300]}')) from None
            except (URLError, TimeoutError, ConnectionError) as error:
                self._last = time.monotonic()
                if delay is not None:
                    self.sleep(delay)
                    continue
                raise ApiError(self._redact(f'connection failed: {getattr(error, "reason", error)}')) from None
        raise ApiError('unreachable')  # pragma: no cover

    def json(self, path, params=None, keyed=True, limit=None):
        query = dict(params or {})
        if keyed and self.key:
            query['key'] = self.key
        url = f'{API}/{path}' + (('?' + urlencode(query, safe=':*,/', quote_via=quote)) if query else '')
        status, body = self._open(url, limit or self.limit)
        if status == 204 or not body.strip():
            return None
        try:
            return json.loads(body)
        except ValueError:
            raise ApiError(self._redact(f'not JSON: {body[:200].decode("utf-8", "replace")}')) from None

    def dataset_modified(self, year, dataset):
        """The dataset's catalogue modification date; changes when the Census Bureau republishes it."""
        info = self.json(f'{year}/{dataset}.json', keyed=False, limit=4 * 2**20)
        entries = (info or {}).get('dataset') or []
        return entries[0].get('modified') if entries else None

    def group(self, year, dataset, group):
        return self.json(f'{year}/{dataset}/groups/{group}.json', keyed=False, limit=16 * 2**20)

    def download(self, url, limit=32 * 2**20):
        if not url.startswith(REFERENCE_HOST):
            raise ApiError(f'unexpected download host: {url}')
        return self._open(url, limit)[1]


# ---------------------------------------------------------------- Variables

INFLATION = re.compile(r'\s*\(in \d{4} inflation-adjusted dollars\)', re.I)


def label_path(label):
    """'Estimate!!Median gross rent --!!Total:!!2 bedrooms' → ('median gross rent', 'total', '2 bedrooms')."""
    parts = [INFLATION.sub('', part).replace(' --', '').rstrip(':').strip() for part in label.split('!!')]
    if parts and parts[0].lower() == 'estimate':
        parts = parts[1:]
    return tuple(part.lower() for part in parts if part)


def display_label(label):
    return INFLATION.sub('', label.split('!!')[-1]).replace(' --', '').rstrip(':').strip()


def estimates(group_json):
    """{code: label} of the group's estimates (not percents, margins or annotations)."""
    return {code: info['label'] for code, info in (group_json or {}).get('variables', {}).items()
            if re.fullmatch(r'[A-Z0-9]+_\d+E', code)}


def resolve(table: Table, group_json):
    """[(estimate code, metric, dimensions, wants annotation)] for one year, or TableError."""
    found = estimates(group_json)
    if not found:
        raise TableError(f'{table.group}: not published for this year')
    paths = {code: label_path(label) for code, label in found.items()}
    if table.breakdown:
        resolved = []
        for code in sorted(found):
            path = paths[code]
            if path == ('total',):
                resolved.append((code, table.metric, {table.breakdown: 'Total'}, table.medians))
            elif len(path) == 2 and path[0] == 'total':
                resolved.append((code, table.metric, {table.breakdown: display_label(found[code])}, table.medians))
            elif len(path) > 2 and path[0] == 'total':
                raise TableError(f'{table.group}: nested member {found[code]!r}; give it its own variables')
        if not any(dims[table.breakdown] == 'Total' for _, _, dims, _ in resolved):
            raise TableError(f'{table.group}: no Total estimate')
        return resolved
    resolved = []
    for variable in table.variables:
        matches = [code for code, path in paths.items() if path[-len(variable.path):] == variable.path]
        if len(matches) != 1:
            raise TableError(f'{table.group}: {" > ".join(variable.path)!r} matches {len(matches)} estimates')
        resolved.append((matches[0], variable.metric, dict(variable.dimensions), variable.median))
    return resolved


#: Census API special values ("jam values") instead of an estimate.
SENTINELS = {-666666666: 'n', -999999999: 'n', -888888888: 'x', -222222222: 'n', -333333333: 'n', -555555555: 'x'}
OPEN_INTERVAL = re.compile(r'^([\d,]+(?:\.\d+)?)([+-])$')


def parse_value(raw, annotation=None):
    """(value, status) of one published estimate."""
    if annotation:
        match = OPEN_INTERVAL.match(annotation.strip())
        if match:
            return float(match.group(1).replace(',', '')), match.group(2)
    if raw in (None, '', 'null'):
        return None, 'n'
    value = float(raw)
    if value <= -100000000:
        return None, SENTINELS.get(int(value), 'n')
    return value, None


def parse_moe(raw):
    if raw in (None, '', 'null'):
        return None
    value = float(raw)
    return None if value < 0 else value


# ---------------------------------------------------------------- Areas

def area_id(level, row):
    """(geo id, code, name, state fips) from a response row (dict)."""
    name = row.get('NAME') or ''
    if level == 'nation':
        return 'us-nation', '1', 'United States', None
    if level == 'state':
        return f'us-state-{row["state"]}', row['state'], name, row['state']
    if level == 'county':
        code = row['state'] + row['county']
        return f'us-county-{code}', code, name, row['state']
    if level == 'place':
        code = row['state'] + row['place']
        return f'us-place-{code}', code, name, row['state']
    if level == 'cbsa':
        code = row['metropolitan statistical area/micropolitan statistical area']
        return f'us-cbsa-{code}', code, name, None
    code = row['zip code tabulation area']
    return f'us-zcta-{code}', code, code, row.get('state')


def boundaries(level, year):
    """Boundary vintage: ZCTAs are redrawn after each decennial census."""
    if level == 'zcta':
        return '2020' if year >= 2020 else '2010'
    return str(year)


# ---------------------------------------------------------------- Storage

SCHEMA = """
CREATE TABLE IF NOT EXISTS tables (
  grp TEXT NOT NULL, year INTEGER NOT NULL, dataset TEXT NOT NULL, topic TEXT NOT NULL, title TEXT, universe TEXT,
  variables TEXT, error TEXT, PRIMARY KEY (grp, year));
CREATE TABLE IF NOT EXISTS imports (
  year INTEGER NOT NULL, level TEXT NOT NULL, definition TEXT, modified TEXT, imported_at TEXT, attempted_at TEXT,
  observations INTEGER, error TEXT, PRIMARY KEY (year, level));
CREATE TABLE IF NOT EXISTS geographies (
  geo_id TEXT PRIMARY KEY, level TEXT NOT NULL, code TEXT NOT NULL, name TEXT NOT NULL, state TEXT);
CREATE TABLE IF NOT EXISTS geo_parents (
  geo_id TEXT NOT NULL, parent_id TEXT NOT NULL, source TEXT NOT NULL, share REAL,
  PRIMARY KEY (geo_id, parent_id)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS observations (
  grp TEXT NOT NULL, geo_id TEXT NOT NULL, metric TEXT NOT NULL, dimensions TEXT NOT NULL, ref_date TEXT NOT NULL,
  value REAL, status TEXT, moe REAL, unit TEXT NOT NULL, vintage TEXT NOT NULL,
  PRIMARY KEY (grp, geo_id, metric, dimensions, ref_date)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS observations_by_geo ON observations (geo_id);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
"""
KEY = ('grp', 'geo_id', 'metric', 'dimensions', 'ref_date')
SAME_KEY = ' AND '.join(f'o.{k} = i.{k}' for k in KEY)
#: Bump when parsing or normalisation changes, so every period is imported again.
PARSER_VERSION = 1


def connect(path: Path):
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path)
    db.executescript(SCHEMA)
    return db


def definition_hash(tables=TABLES):
    return hashlib.sha256(f'{PARSER_VERSION}:{tables!r}:{METRICS!r}'.encode()).hexdigest()[:16]


def store_level(db, year, level, rows, now):
    """Replaces one period's values for one area level in a single transaction.

    `rows`: iterable of (geo_id, code, name, state, grp, metric, dimensions, value, status, moe, unit).
    Returns change counts."""
    pattern = 'us-nation' if level == 'nation' else f'us-{level}-%'
    ref_date, vintage = str(year), boundaries(level, year)
    with db:
        db.execute('DROP TABLE IF EXISTS temp.incoming')
        db.execute('CREATE TEMP TABLE incoming (grp TEXT, geo_id TEXT, metric TEXT, dimensions TEXT, ref_date TEXT, value REAL,'
                   ' status TEXT, moe REAL, unit TEXT, vintage TEXT, PRIMARY KEY (grp, geo_id, metric, dimensions, ref_date)) WITHOUT ROWID')
        areas, batch = {}, []
        for geo_id, code, name, state, grp, metric, dimensions, value, status, moe, unit in rows:
            areas[geo_id] = (level_name(level), code, name, state)
            batch.append((grp, geo_id, metric, json.dumps(dimensions, ensure_ascii=False, sort_keys=True), ref_date, value, status, moe, unit, vintage))
            if len(batch) >= 5000:
                db.executemany('INSERT INTO incoming VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', batch)
                batch.clear()
        db.executemany('INSERT INTO incoming VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', batch)
        removed = db.execute(f'DELETE FROM observations AS o WHERE o.ref_date = ? AND o.geo_id LIKE ? AND NOT EXISTS '
                             f'(SELECT 1 FROM incoming i WHERE {SAME_KEY})', (ref_date, pattern)).rowcount
        updated = db.execute(f'UPDATE observations AS o SET value = i.value, status = i.status, moe = i.moe, unit = i.unit, vintage = i.vintage '
                             f'FROM incoming i WHERE {SAME_KEY} AND (o.value IS NOT i.value OR o.status IS NOT i.status OR '
                             f'o.moe IS NOT i.moe OR o.unit IS NOT i.unit OR o.vintage IS NOT i.vintage)').rowcount
        inserted = db.execute(f'INSERT INTO observations SELECT * FROM incoming i WHERE NOT EXISTS '
                              f'(SELECT 1 FROM observations o WHERE {SAME_KEY})').rowcount
        total = db.execute('SELECT count(*) FROM incoming').fetchone()[0]
        db.execute('DROP TABLE incoming')
        # The newest period's name wins (areas are renamed, e.g. metro areas).
        newest = db.execute('SELECT max(year) FROM imports WHERE level = ? AND imported_at IS NOT NULL', (level,)).fetchone()[0]
        overwrite = newest is None or year >= newest
        db.executemany('INSERT INTO geographies VALUES (?, ?, ?, ?, ?) ON CONFLICT(geo_id) DO UPDATE SET name = excluded.name '
                       + ('' if overwrite else 'WHERE 0'), [(g, *info) for g, info in areas.items()])
        db.execute('INSERT INTO imports VALUES (?, ?, ?, NULL, ?, ?, ?, NULL) ON CONFLICT(year, level) DO UPDATE SET '
                   'definition = excluded.definition, imported_at = excluded.imported_at, attempted_at = excluded.attempted_at, '
                   'observations = excluded.observations, error = NULL', (year, level, definition_hash(), now, now, total))
        if inserted or updated or removed:
            bump_data_version(db)
    return {'observations': total, 'inserted': inserted, 'updated': updated, 'removed': removed}


def level_name(level):
    return LEVELS[level][0]


def record_failure(db, year, level, error, now):
    with db:
        db.execute('INSERT INTO imports (year, level, attempted_at, error) VALUES (?, ?, ?, ?) ON CONFLICT(year, level) '
                   'DO UPDATE SET attempted_at = excluded.attempted_at, error = excluded.error', (year, level, now, str(error)))


# ---------------------------------------------------------------- Update

def latest_year(api: CensusApi, start=None):
    """The newest ACS 5-year release (released each December for the period ending the previous year)."""
    year = start or datetime.now(timezone.utc).year
    for candidate in range(year, year - 4, -1):
        try:
            if api.dataset_modified(candidate, 'acs/acs5') is not None:
                return candidate
        except ApiError as error:
            if not str(error).startswith('HTTP 404'):
                raise
    raise ApiError('no ACS 5-year release found in the last four years')


def default_years(latest):
    return [latest - PERIOD_STEP * i for i in range(PERIODS)][::-1]


def table_variables(db, api: CensusApi, year, tables=TABLES):
    """Resolved variables per table for one year, cached in the database (released tables do not change)."""
    out = {}
    for table in tables:
        row = db.execute('SELECT variables, error FROM tables WHERE grp = ? AND year = ?', (table.group, year)).fetchone()
        if row and row[0] is not None:
            out[table] = [tuple(v) for v in json.loads(row[0])]
            continue
        title = universe = None
        try:
            info = api.group(year, table.dataset, table.group)
            first = next(iter((info or {}).get('variables', {}).values()), {})
            title, universe = first.get('concept'), first.get('universe')
            resolved = resolve(table, info)
            error = None
        except ApiError as failure:
            if not str(failure).startswith('HTTP 404'):
                raise
            resolved, error = None, f'{table.group}: not published for {year}'
        except TableError as failure:
            resolved, error = None, str(failure)
        with db:
            db.execute('INSERT INTO tables VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(grp, year) DO UPDATE SET '
                       'dataset = excluded.dataset, topic = excluded.topic, title = excluded.title, universe = excluded.universe, '
                       'variables = excluded.variables, error = excluded.error',
                       (table.group, year, table.dataset, table.topic, title and title.title(), universe,
                        json.dumps(resolved) if resolved else None, error))
        if resolved:
            out[table] = resolved
        else:
            log(f'{year} {error}')
    return out


def fetch_level(api: CensusApi, year, level, variables):
    """Yields observation rows for one period and area level (see store_level)."""
    geography = LEVELS[level][1]
    by_dataset: dict[str, list] = {}
    for table, resolved in variables.items():
        for code, metric, dims, median in resolved:
            by_dataset.setdefault(table.dataset, []).append((table.group, code, metric, dims, median))
    values: dict[str, dict] = {}
    for dataset, wanted in by_dataset.items():
        chunks, chunk = [], []
        for group, code, metric, dims, median in wanted:
            needed = 2 + int(median)
            if len(chunk) + needed > MAX_VARIABLES - 1:
                chunks.append(chunk)
                chunk = []
            chunk += [code, code[:-1] + 'M'] + ([code + 'A'] if median else [])
        chunks.append(chunk)
        for chunk in chunks:
            for row in query(api, year, dataset, ['NAME', *chunk], geography, level):
                values.setdefault(area_key(level, row), {}).update(row)
    for row in values.values():
        geo_id, code, name, state = area_id(level, row)
        for table, resolved in variables.items():
            for estimate, metric, dims, median in resolved:
                if estimate not in row:
                    continue
                value, status = parse_value(row.get(estimate), row.get(estimate + 'A') if median else None)
                moe = parse_moe(row.get(estimate[:-1] + 'M'))
                yield geo_id, code, name, state, table.group, metric, dims, value, status, moe, METRICS[metric][1]


def area_key(level, row):
    return area_id(level, row)[0]


def query(api: CensusApi, year, dataset, get, geography, level):
    """Rows as dicts. Some geographies must be nested in a state in older years (e.g. ZCTAs before 2019)."""
    params = {'get': ','.join(get), 'for': geography}
    if level in ('county', 'place'):
        params['in'] = 'state:*'
    try:
        tables = [api.json(f'{year}/{dataset}', params)]
    except ApiError as error:
        if level != 'zcta' or 'ambiguous' not in str(error):
            raise
        tables = [api.json(f'{year}/{dataset}', {**params, 'in': f'state:{fips}'}) for fips in sorted(set(STATE_FIPS.values()))]
    for table in tables:
        if not table:
            continue
        header = table[0]
        for raw in table[1:]:
            yield dict(zip(header, raw))


def update(db, api: CensusApi, years, levels, force=False, now=utc_now):
    """Imports periods and levels that are new, changed or failed. Returns [(year, level, outcome, details)]."""
    results = []
    for year in years:
        try:
            modified = '|'.join(str(api.dataset_modified(year, dataset)) for dataset in sorted({t.dataset for t in TABLES}))
            variables = table_variables(db, api, year)
        except ApiError as error:
            for level in levels:
                record_failure(db, year, level, error, now())
                results.append((year, level, 'failed', str(error)))
            continue
        for level in levels:
            previous = db.execute('SELECT definition, modified, error FROM imports WHERE year = ? AND level = ?', (year, level)).fetchone()
            if not force and previous and previous[0] == definition_hash() and previous[1] == modified and not previous[2]:
                results.append((year, level, 'unchanged', f'modified {modified}'))
                continue
            started = time.monotonic()
            log(f'{year} {level}: downloading')
            try:
                counts = store_level(db, year, level, fetch_level(api, year, level, variables), now())
                with db:
                    db.execute('UPDATE imports SET modified = ? WHERE year = ? AND level = ?', (modified, year, level))
                log(f'{year} {level}: {counts["observations"]} values in {time.monotonic() - started:.0f} s')
                results.append((year, level, 'imported', counts))
            except (ApiError, sqlite3.Error, KeyError, ValueError) as error:
                record_failure(db, year, level, error, now())
                results.append((year, level, 'failed', str(error)))
    return results


# ---------------------------------------------------------------- Area hierarchy

def zcta_counties(text):
    """{zcta: (county fips, share of the ZCTA's land)} — the county holding most of each ZCTA's land."""
    lines = text.lstrip('﻿').splitlines()
    header = lines[0].split('|')
    zi, ci, part, total = (header.index(name) for name in ('GEOID_ZCTA5_20', 'GEOID_COUNTY_20', 'AREALAND_PART', 'AREALAND_ZCTA5_20'))
    best = {}
    for line in lines[1:]:
        cells = line.split('|')
        if len(cells) < len(header) or not cells[zi] or not cells[ci]:
            continue
        land, whole = float(cells[part] or 0), float(cells[total] or 0)
        if cells[zi] not in best or land > best[cells[zi]][1]:
            best[cells[zi]] = (cells[ci], land, whole)
    return {z: (c, round(land / whole, 4) if whole else None) for z, (c, land, whole) in best.items()}


def xlsx_rows(data: bytes):
    """Rows of the first worksheet of an .xlsx file as lists of strings (standard library only)."""
    ns = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
    with zipfile.ZipFile(io.BytesIO(data)) as book:
        shared = []
        if 'xl/sharedStrings.xml' in book.namelist():
            for item in ElementTree.fromstring(book.read('xl/sharedStrings.xml')).findall('m:si', ns):
                shared.append(''.join(node.text or '' for node in item.iter(f'{{{ns["m"]}}}t')))
        sheet = ElementTree.fromstring(book.read('xl/worksheets/sheet1.xml'))
    rows = []
    for row in sheet.iter(f'{{{ns["m"]}}}row'):
        cells = {}
        for cell in row.findall('m:c', ns):
            column = re.match(r'[A-Z]+', cell.get('r')).group(0)
            index = 0
            for char in column:
                index = index * 26 + ord(char) - 64
            value = cell.find('m:v', ns)
            text = cell.find('m:is/m:t', ns)
            raw = value.text if value is not None else (text.text if text is not None else '')
            cells[index - 1] = shared[int(raw)] if cell.get('t') == 's' and raw else (raw or '')
        rows.append([cells.get(i, '') for i in range(max(cells) + 1)] if cells else [])
    return rows


def county_cbsas(rows):
    """{county fips: cbsa code} from the OMB delineation file."""
    header_at = next(i for i, row in enumerate(rows) if 'CBSA Code' in row and 'FIPS County Code' in row)
    header = rows[header_at]
    code, state, county = header.index('CBSA Code'), header.index('FIPS State Code'), header.index('FIPS County Code')
    out = {}
    for row in rows[header_at + 1:]:
        if len(row) > county and row[code].strip().isdigit() and row[state].strip() and row[county].strip():
            out[row[state].strip().zfill(2) + row[county].strip().zfill(3)] = row[code].strip()
    return out


def store_hierarchy(db, zctas, cbsas):
    """Parent links: ZCTA → county (most land), county → metro area and state, place → state, state/metro → nation."""
    links = set()
    for zcta, (county, share) in zctas.items():
        links.add((f'us-zcta-{zcta}', f'us-county-{county}', 'zcta-county-2020', share))
    for county, cbsa in cbsas.items():
        links.add((f'us-county-{county}', f'us-cbsa-{cbsa}', 'cbsa-delineation-2023', None))
    with db:
        before = set(db.execute("SELECT geo_id, parent_id, source, share FROM geo_parents WHERE source IN ('zcta-county-2020', 'cbsa-delineation-2023')"))
        if before != links:
            db.execute("DELETE FROM geo_parents WHERE source IN ('zcta-county-2020', 'cbsa-delineation-2023')")
            db.executemany('INSERT INTO geo_parents VALUES (?, ?, ?, ?)', sorted(links))
            bump_data_version(db)
    return len(links)


def refresh_hierarchy(db, api: CensusApi, force=False):
    if not force and get_meta(db, 'hierarchy_loaded'):
        return None
    log('area hierarchy: downloading the ZCTA-county relationship and metro area delineation files')
    zctas = zcta_counties(api.download(ZCTA_COUNTY_URL).decode('utf-8-sig'))
    cbsas = county_cbsas(xlsx_rows(api.download(CBSA_DELINEATION_URL)))
    count = store_hierarchy(db, zctas, cbsas)
    with db:
        set_meta(db, 'hierarchy_loaded', utc_now())
    return count


LEVEL_ORDER = ['zip_code_area', 'place', 'county', 'metro_area', 'state', 'nation']


def ancestors(db, geo_id, parents=None, info=None):
    """All containing areas, most local first: ZCTA → county → metro area → state → nation."""
    parents = parents if parents is not None else load_parents(db)
    info = info if info is not None else {g: (level, state) for g, level, state in db.execute('SELECT geo_id, level, state FROM geographies')}
    found, queue = [], list(parents.get(geo_id, []))
    level, state = info.get(geo_id, (None, None))
    if state is None and level == 'zip_code_area':
        county = next((p for p in queue if p.startswith('us-county-')), None)
        state = county[10:12] if county else None
    if state:
        queue.append(f'us-state-{state}')
    if geo_id != 'us-nation':
        queue.append('us-nation')
    while queue:
        parent = queue.pop(0)
        if parent in found or parent == geo_id or parent not in info:
            continue
        found.append(parent)
        queue += parents.get(parent, [])
        parent_state = info[parent][1]
        if parent_state and f'us-state-{parent_state}' not in found:
            queue.append(f'us-state-{parent_state}')
    return sorted(found, key=lambda g: LEVEL_ORDER.index(info[g][0]))


def load_parents(db):
    parents: dict[str, list[str]] = {}
    for geo_id, parent_id in db.execute('SELECT geo_id, parent_id FROM geo_parents ORDER BY geo_id, parent_id'):
        parents.setdefault(geo_id, []).append(parent_id)
    return parents


# ---------------------------------------------------------------- Export

def short_name(level, name):
    """Places are named 'Austin city, Texas': the state is a parent area, so it is dropped."""
    return name.rsplit(', ', 1)[0] if level == 'place' and ', ' in name else name


def export(db, out_dir: Path, force=False, keep_versions=2, now=None):
    """Publishes the database as static JSON (see publishing.py). Returns the new version, or None
    when nothing changed."""
    release = start_release(db, out_dir, force=force, keep_versions=keep_versions, now=now)
    if release is None:
        return None
    staging = release.staging
    parents = load_parents(db)
    info = {g: (level, state) for g, level, state in db.execute('SELECT geo_id, level, state FROM geographies')}
    names = {g: (level, code, name, state) for g, level, code, name, state in db.execute('SELECT geo_id, level, code, name, state FROM geographies')}
    places: dict[str, list] = {}

    def describe(geo_id):
        level, code, name, _ = names[geo_id]
        return {'id': geo_id, 'level': level, 'code': code, 'name': short_name(level, name), 'parents': ancestors(db, geo_id, parents, info)}

    rows = db.execute('SELECT geo_id, grp, metric, dimensions, ref_date, value, status, moe, unit, vintage '
                      'FROM observations ORDER BY geo_id, grp, metric, dimensions, ref_date')
    current, series, last_key = None, [], None

    def flush():
        if current is None or not series or current not in names:
            return
        if not any(point[1] is not None for s in series for point in s['points']):
            return  # no published value at all (e.g. uninhabited areas)
        entry = {**describe(current), 'series': series}
        write_json(staging / 'geo' / f'{current}.json', entry)
        level, _, name, state = names[current]
        if level == 'place':
            places.setdefault(state, []).append({'id': current, 'name': short_name(level, name)})

    for geo_id, grp, metric, dimensions, ref_date, value, status, moe, unit, vintage in rows:
        if geo_id != current:
            flush()
            current, series, last_key = geo_id, [], None
        key = (grp, metric, dimensions)
        if key != last_key:
            series.append({'metric': metric, 'dimensions': json.loads(dimensions), 'unit': unit, 'source': grp, 'boundaries': vintage, 'points': []})
            last_key = key
        series[-1]['points'].append([ref_date, compact(value), status, compact(moe)])
        series[-1]['boundaries'] = vintage
    flush()
    for state, entries in places.items():
        write_json(staging / 'places' / f'{state}.json', sorted(entries, key=lambda e: e['name']))
    groups = {t.group: t for t in TABLES}
    datasets = []
    for grp, title, topic, dataset, years in db.execute(
            "SELECT grp, max(title), max(topic), max(dataset), group_concat(year) FROM "
            "(SELECT * FROM tables WHERE variables IS NOT NULL ORDER BY year) GROUP BY grp ORDER BY grp"):
        if grp not in groups:
            continue
        newest = max(int(y) for y in years.split(','))
        kind = 'ACSDP5Y' if dataset.endswith('profile') else 'ACSDT5Y'
        datasets.append({'table': grp, 'title': title, 'topic': topic, 'frequency': 'ACS 5-year estimates',
                         'years': sorted(int(y) for y in years.split(',')), 'url': f'https://data.census.gov/table/{kind}{newest}.{grp}'})
    version = release.version
    return release.finish({
        'version': version, 'generated': release.generated,
        'licence': TERMS, 'attribution': ATTRIBUTION,
        'paths': {'geography': f'v/{version}/geo/{{id}}.json', 'places': f'v/{version}/places/{{state}}.json'},
        'datasets': datasets,
        'metrics': {metric: {'label': label, 'unit': unit} for metric, (label, unit) in METRICS.items()},
        'statuses': STATUS_NOTES,
    })


# ---------------------------------------------------------------- Lookup

ABBREVIATIONS = ((r'\bst\.?\s', 'saint '), (r'\bste\.?\s', 'sainte '), (r'\bft\.?\s', 'fort '), (r'\bmt\.?\s', 'mount '))


def name_key(text):
    """Case, accents, punctuation and St./Ft./Mt. do not matter (as cityKey in src/domain/acs/areas.ts)."""
    text = ''.join(c for c in unicodedata.normalize('NFKD', text) if not unicodedata.combining(c)).lower().strip() + ' '
    for pattern, replacement in ABBREVIATIONS:
        text = re.sub(pattern, replacement, text)
    return re.sub(r'[^a-z0-9]+', ' ', text).strip()


PLACE_SUFFIX = re.compile(r'\s+(city and borough|city|town|village|borough|CDP|municipality|plantation|township|zona urbana|comunidad|'
                          r'urban county|(unified|metropolitan|consolidated) government.*)$', re.I)


def lookup(db, zip_code=None, city=None, state=None):
    """Areas for a ZIP code and/or city, most local first (the app does the same in src/domain/acs/areas.ts)."""
    found = []
    if zip_code:
        geo = f'us-zcta-{zip_code}'
        if db.execute('SELECT 1 FROM geographies WHERE geo_id = ?', (geo,)).fetchone():
            found.append(geo)
    fips = STATE_FIPS.get((state or '').upper())
    if city and fips:
        wanted = name_key(city)
        for geo, name in db.execute("SELECT geo_id, name FROM geographies WHERE level = 'place' AND state = ?", (fips,)):
            if name_key(PLACE_SUFFIX.sub('', short_name('place', name))) == wanted:
                found.append(geo)
                break
    out = []
    for geo in found:
        out += [geo, *ancestors(db, geo)]
    if fips:
        out += [f'us-state-{fips}', 'us-nation']
    seen = []
    for geo in out:
        if geo not in seen:
            seen.append(geo)
    return seen


# ---------------------------------------------------------------- CLI

def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--data-dir', type=Path, default=DATA_DIR)
    parser.add_argument('--out', type=Path, help='published files (default: <data-dir>/public)')
    sub = parser.add_subparsers(dest='command', required=True)
    up = sub.add_parser('update', help='import new or changed periods, then publish')
    up.add_argument('--years', type=int, nargs='+', help=f'5-year periods by end year (default: the newest and every {PERIOD_STEP} years before, {PERIODS} in all)')
    up.add_argument('--levels', nargs='+', choices=list(LEVELS), default=list(LEVELS))
    up.add_argument('--force', action='store_true', help='import even when unchanged')
    up.add_argument('--no-export', action='store_true')
    ex = sub.add_parser('export', help='publish the database as static JSON')
    ex.add_argument('--force', action='store_true')
    sub.add_parser('status')
    lk = sub.add_parser('lookup', help='areas for a ZIP code or city')
    lk.add_argument('zip', nargs='?')
    lk.add_argument('--city')
    lk.add_argument('--state')
    args = parser.parse_args(argv)
    db = connect(args.data_dir / 'acs.sqlite')
    out = args.out or args.data_dir / 'public'

    if args.command == 'update':
        key = api_key()
        if not key:
            parser.error('set CENSUS_API_KEY (environment or .env); request a free key at https://api.census.gov/data/key_signup.html')
        api = CensusApi(key)
        years = args.years or default_years(latest_year(api))
        try:
            refresh_hierarchy(db, api, force=args.force)
        except ApiError as error:
            log(f'area hierarchy: {error} (kept the previous links)')
        results = update(db, api, years, args.levels, force=args.force)
        for year, level, outcome, details in results:
            print(f'{year} {level:7} {outcome:9} {details}')
        if not args.no_export:
            version = export(db, out)
            print(f'published {out / "v" / version}' if version else 'nothing changed; published files kept')
        return 1 if any(outcome == 'failed' for _, _, outcome, _ in results) else 0
    if args.command == 'export':
        version = export(db, out, force=args.force)
        print(f'published {out / "v" / version}' if version else 'nothing changed; published files kept')
        return 0
    if args.command == 'status':
        for row in db.execute('SELECT year, level, imported_at, observations, error FROM imports ORDER BY year, level'):
            print(*row)
        for row in db.execute('SELECT grp, year, error FROM tables WHERE error IS NOT NULL ORDER BY grp, year'):
            print('missing', *row)
        print('data version', get_meta(db, 'data_version', '0'), 'exported', get_meta(db, 'exported_data_version', '-'))
        return 0
    for geo in lookup(db, args.zip, args.city, args.state):
        print(geo, *db.execute('SELECT level, name FROM geographies WHERE geo_id = ?', (geo,)).fetchone() or ())
    return 0


if __name__ == '__main__':
    sys.exit(main())
