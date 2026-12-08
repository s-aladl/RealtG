"""Statistics Canada housing statistics: download, normalise, store and publish.

    python statistics-server/sources/statcan/importer.py update [--tables 18100205,98100019] [--force]
    python statistics-server/sources/statcan/importer.py export [--force]
    python statistics-server/sources/statcan/importer.py status
    python statistics-server/sources/statcan/importer.py lookup "N6A 1J3" --city London --province ON

`update` asks the Web Data Service (WDS) for every table's release time in one request,
downloads only tables that were released since the last import (or whose definition in
datasets.py changed), and applies each table's differences to the SQLite database
in one transaction. It then publishes static JSON files for the extension (`export`).

Configuration, storage format and table coverage: statistics-server/README.md ("Statistics Canada and CMHC").
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import re
import sqlite3
import sys
import time
import unicodedata
import zipfile
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

# Runs as `python statistics-server/sources/statcan/importer.py …` or `python -m sources.statcan.importer …` (from statistics-server).
SERVER_DIR = Path(__file__).resolve().parents[2]
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))
from sources.statcan.datasets import DATASETS, FSA_PROVINCES, GEO_LEVELS, METRICS, PROVINCE_CODES, STATUS_NOTES, Dataset  # noqa: E402
from shared.publishing import bump_data_version, compact, log, start_release, utc_now, write_json  # noqa: E402

WDS = 'https://www150.statcan.gc.ca/t1/wds/rest'
DOWNLOAD_HOST = 'https://www150.statcan.gc.ca/'
USER_AGENT = 'PropertyScout-statcan-import/1.0'
DATA_DIR = SERVER_DIR / 'data' / 'statcan'
LICENCE = {'name': 'Statistics Canada Open Licence', 'url': 'https://www.statcan.gc.ca/en/reference/licence'}
LONG_COLUMNS = {'REF_DATE', 'GEO', 'DGUID', 'UOM', 'UOM_ID', 'SCALAR_FACTOR', 'SCALAR_ID', 'VECTOR',
                'COORDINATE', 'VALUE', 'STATUS', 'SYMBOL', 'TERMINATED', 'DECIMALS'}
DGUID = re.compile(r'(\d{4})([AS]\d{4})(.+)')
DIMENSION_COUNT = re.compile(r'\s*\(\d+[A-Z]?\)$')
WIDE_COLUMN = re.compile(r'(?P<dimension>[^:]+):(?P<member>.*?)\s*\[\d+\]')
FSA = re.compile(r'[ABCEGHJ-NPRSTVXY]\d[A-Z]')


class TableError(RuntimeError):
    """The table no longer matches its definition, or its file is unusable."""


class WdsError(RuntimeError):
    """The Web Data Service refused or failed a request."""


# ---------------------------------------------------------------- Web Data Service

class Wds:
    """Minimal WDS client: retries timeouts, dropped connections, 429 and 5xx a few times."""

    def __init__(self, opener=urlopen, sleep=time.sleep, retry_delays=(5, 30), timeout=60,
                 max_download_bytes=200 * 2**20):
        self.opener, self.sleep, self.retry_delays = opener, sleep, retry_delays
        self.timeout, self.max_download_bytes = timeout, max_download_bytes

    def _open(self, url, body=None):
        headers = {'User-Agent': USER_AGENT}
        if body is not None:
            headers['Content-Type'] = 'application/json'
        for attempt in range(len(self.retry_delays) + 1):
            try:
                return self.opener(Request(url, data=body, headers=headers), timeout=self.timeout)
            except HTTPError as error:
                retry = error.code == 429 or error.code >= 500
                failure = f'HTTP {error.code} from {url}'
                error.close()
            except (URLError, TimeoutError, ConnectionError) as error:
                retry, failure = True, f'{url}: {getattr(error, "reason", error)}'
            if not retry or attempt == len(self.retry_delays):
                raise WdsError(failure)
            log(f'  {failure}; trying again in {self.retry_delays[attempt]} s')
            self.sleep(self.retry_delays[attempt])

    def _json(self, url, body=None, limit=16 * 2**20):
        with self._open(url, body) as response:
            text = response.read(limit + 1)
        if len(text) > limit:
            raise WdsError(f'{url} answered more than {limit // 2**20} MB')
        try:
            return json.loads(text)
        except ValueError as error:
            raise WdsError(f'{url} did not answer JSON: {error}') from None

    def cube_metadata(self, product_ids):
        """{product id: {productId, cubeTitleEn, releaseTime, …}} from the list of every table
        (one ~5 MB request; per-table metadata of census tables lists every area and is far larger)."""
        cubes = self._json(f'{WDS}/getAllCubesListLite', limit=64 * 2**20)
        if not isinstance(cubes, list):
            raise WdsError(f'Unexpected getAllCubesListLite answer: {str(cubes)[:200]}')
        wanted = set(product_ids)
        return {cube['productId']: cube for cube in cubes if isinstance(cube, dict) and cube.get('productId') in wanted}

    def download_table(self, product_id, destination: Path):
        answer = self._json(f'{WDS}/getFullTableDownloadCSV/{product_id}/en')
        url = answer.get('object')
        if answer.get('status') != 'SUCCESS' or not isinstance(url, str) or not url.startswith(DOWNLOAD_HOST):
            raise WdsError(f'No CSV download for table {product_id}: {answer}')
        with self._open(url) as response, open(destination, 'wb') as out:
            size = 0
            while chunk := response.read(2**20):
                size += len(chunk)
                if size > self.max_download_bytes:
                    raise WdsError(f'Table {product_id} is larger than {self.max_download_bytes // 2**20} MB (--max-download-mb)')
                out.write(chunk)


# ---------------------------------------------------------------- Parsing

def clean(text):
    """Labels compared and stored without non-breaking spaces, dash variants or doubled spaces."""
    text = unicodedata.normalize('NFKC', text).replace('–', '-').replace('—', '-')
    return ' '.join(text.split())


def dimension_name(header):
    return clean(DIMENSION_COUNT.sub('', clean(header)))


def table_number(product_id):
    digits = str(product_id)
    return f'{digits[:2]}-{digits[2:4]}-{digits[4:]}-01'


def geography(dguid):
    """DGUID → (geo id, level, code, vintage), or None when it is missing or not a known level."""
    match = DGUID.fullmatch(dguid.strip())
    if not match or match[2] not in GEO_LEVELS:
        return None
    vintage, schema, code = match[1], match[2], match[3]
    level, prefix = GEO_LEVELS[schema]
    if prefix == 'cma' and len(code) == 5:  # some tables file a provincial part (PR + CMA code) under the CMA schema
        level, prefix = ('cma_part' if level == 'census_metropolitan_area' else 'ca_part'), 'cmapart'
    return ('ca-country' if level == 'country' else f'ca-{prefix}-{code}'), level, code, vintage


def number(text):
    try:
        return float(text) if text.strip() else None
    except ValueError:
        return None


class TableReader:
    """Reads one table CSV (long or wide census layout) into normalised observations.

    `rows()` yields (geo_id, metric, dimensions_json, ref_date, value, status, unit, vintage);
    afterwards `geographies`, `members` (geography member id → geo id) and `skipped` describe what was read.
    """

    def __init__(self, spec: Dataset, stream):
        self.spec = spec
        self.reader = csv.reader(stream)
        self.header = next(self.reader, None) or []
        self.geographies: dict[str, tuple[str, str, str, str]] = {}
        self.members: dict[str, str] = {}
        self.skipped: dict[str, int] = {}
        self.wide = 'VALUE' not in self.header
        column = {name: i for i, name in enumerate(self.header)}
        if not {'REF_DATE', 'GEO', 'DGUID'} <= column.keys():
            raise TableError('Not a Statistics Canada table CSV (no REF_DATE, GEO and DGUID columns)')
        self.ref, self.geo, self.dguid = column['REF_DATE'], column['GEO'], column['DGUID']
        if self.wide:
            self.coordinate = column.get('Coordinate')
            self.values = []  # (value column, symbol column, dimension, member)
            for i, name in enumerate(self.header):
                match = WIDE_COLUMN.fullmatch(name.strip())
                if match:
                    symbol = i + 1 if i + 1 < len(self.header) and self.header[i + 1].startswith('Symbol') else None
                    self.values.append((i, symbol, dimension_name(match['dimension']), clean(match['member'])))
            row_dimensions = [i for i, name in enumerate(self.header)
                              if i > self.dguid and name != 'Coordinate' and not name.startswith('Symbol') and ':' not in name]
            column_dimensions = {dimension for _, _, dimension, _ in self.values}
        else:
            self.coordinate = column['COORDINATE']
            self.value, self.status, self.uom, self.scalar = column['VALUE'], column['STATUS'], column['UOM'], column['SCALAR_ID']
            self.terminated = column['TERMINATED']
            row_dimensions = [i for i, name in enumerate(self.header) if i > self.dguid and name not in LONG_COLUMNS]
            column_dimensions = set()
        self.row_dimensions = [(i, dimension_name(self.header[i])) for i in row_dimensions]
        self._check_dimensions({name for _, name in self.row_dimensions} | column_dimensions)

    def _check_dimensions(self, found):
        spec = self.spec
        expected = set(spec.keep) | set(spec.breakdown) | ({spec.measure} if spec.measure else set())
        if found - expected:
            raise TableError(f'Table {spec.product_id} has dimensions not in its definition: {sorted(found - expected)}')
        if expected - found:
            raise TableError(f'Table {spec.product_id} no longer has dimensions {sorted(expected - found)}')
        self.keep = {dimension: {clean(member) for member in members} for dimension, members in spec.keep.items()}
        self.metrics = {clean(member): (target if isinstance(target, tuple) else (target, None))
                        for member, target in spec.metrics.items()}
        self.seen_keep = {dimension: set() for dimension in self.keep}
        self.seen_metrics = set()

    def _skip(self, reason):
        self.skipped[reason] = self.skipped.get(reason, 0) + 1

    def rows(self):
        """Yields (observation, terminated): terminated rows belong to series Statistics Canada retired."""
        width = len(self.header)
        for row in self.reader:
            if len(row) < width:
                continue  # blank lines and footnotes after the data
            labels = {name: clean(row[i]) for i, name in self.row_dimensions}
            cells = ([(row[i], row[s] if s is not None else '', {**labels, dimension: member}, None)
                      for i, s, dimension, member in self.values] if self.wide else
                     [(row[self.value], row[self.status], labels, row[self.uom] or None)])
            terminated = not self.wide and row[self.terminated].strip() == 't'
            geo = False
            for raw, status, members, unit in cells:
                observation = self._observation(row, members, raw, status.strip() or None, unit)
                if not observation:
                    continue
                if geo is False:
                    geo = geography(row[self.dguid])
                    if geo is None:
                        self._skip('no usable geographic identifier (DGUID)')
                        break
                    if geo[0] not in self.geographies:
                        self.geographies[geo[0]] = (*geo[1:3], clean(row[self.geo]), row[self.dguid].strip())
                    if self.coordinate is not None:
                        self.members.setdefault(row[self.coordinate].split('.')[0], geo[0])
                yield (geo[0], *observation, geo[3]), terminated
        self._check_members()

    def _observation(self, row, members, raw, status, unit):
        for dimension, allowed in self.keep.items():
            if members[dimension] not in allowed:
                return None
            self.seen_keep[dimension].add(members[dimension])
        metric, ref_date = self.spec.metric, None
        if self.spec.measure:
            target = self.metrics.get(members[self.spec.measure])
            if target is None:
                return None
            self.seen_metrics.add(members[self.spec.measure])
            metric, ref_date = target
        value = number(raw)
        if value is not None and not self.wide:
            value *= 10 ** int(row[self.scalar] or 0)
        if value is None and not status:
            self._skip('no value and no status')
            return None
        dimensions = json.dumps({name: members[name] for name in self.spec.breakdown}, ensure_ascii=False, separators=(',', ':'))
        return metric, dimensions, ref_date or row[self.ref].strip(), value, status, unit or METRICS[metric][1]

    def _check_members(self):
        missing = {f'{d}: {m}' for d, allowed in self.keep.items() for m in allowed - self.seen_keep[d]}
        if missing:
            raise TableError(f'Table {self.spec.product_id} no longer has members {sorted(missing)}')
        if self.spec.measure and not self.seen_metrics:
            raise TableError(f'Table {self.spec.product_id} has none of the measures in its definition')


def geography_parents(metadata_stream):
    """Geography member id → parent member id, from a table's _MetaData.csv."""
    parents, in_members = {}, False
    for row in csv.reader(metadata_stream):
        if row[:5] == ['Dimension ID', 'Member Name', 'Classification Code', 'Member ID', 'Parent Member ID']:
            in_members = True
        elif in_members and (not row or row[0] == 'Dimension ID'):
            break
        elif in_members and len(row) > 4 and row[0] == '1' and row[4]:
            parents[row[3]] = row[4]
    return parents


# ---------------------------------------------------------------- Storage

SCHEMA = """
CREATE TABLE IF NOT EXISTS datasets (
  product_id INTEGER PRIMARY KEY, topic TEXT NOT NULL, title TEXT, frequency TEXT,
  release_time TEXT, definition TEXT, imported_at TEXT, attempted_at TEXT, error TEXT,
  observations INTEGER, skipped TEXT);
CREATE TABLE IF NOT EXISTS geographies (
  geo_id TEXT PRIMARY KEY, level TEXT NOT NULL, code TEXT NOT NULL, name TEXT NOT NULL,
  dguid TEXT NOT NULL, from_hierarchy INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS geo_parents (
  geo_id TEXT NOT NULL, parent_id TEXT NOT NULL, product_id INTEGER NOT NULL,
  PRIMARY KEY (geo_id, parent_id, product_id)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS observations (
  product_id INTEGER NOT NULL, geo_id TEXT NOT NULL, metric TEXT NOT NULL, dimensions TEXT NOT NULL,
  ref_date TEXT NOT NULL, value REAL, status TEXT, unit TEXT NOT NULL, vintage TEXT NOT NULL,
  PRIMARY KEY (product_id, geo_id, metric, dimensions, ref_date)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS observations_by_geo ON observations (geo_id);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
"""
KEY = ('geo_id', 'metric', 'dimensions', 'ref_date')
SAME_KEY = ' AND '.join(f'o.{k} = i.{k}' for k in KEY)


def connect(path: Path):
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path)
    db.executescript(SCHEMA)
    return db


#: Bump when parsing or normalisation changes, so every table is imported again.
PARSER_VERSION = 2


def definition_hash(spec: Dataset):
    return hashlib.sha256(f'{PARSER_VERSION}:{spec!r}'.encode()).hexdigest()[:16]


def store_table(db, spec: Dataset, csv_stream, metadata_stream=None, *, title=None, frequency=None, release_time=None, now=None):
    """Applies one table to the database in a single transaction. Returns change counts."""
    reader = TableReader(spec, csv_stream)
    pid = spec.product_id
    with db:
        for name in ('incoming', 'retired'):
            db.execute(f'DROP TABLE IF EXISTS temp.{name}')
            db.execute(f'CREATE TEMP TABLE {name} (geo_id TEXT, metric TEXT, dimensions TEXT, ref_date TEXT, value REAL,'
                       ' status TEXT, unit TEXT, vintage TEXT, PRIMARY KEY (geo_id, metric, dimensions, ref_date)) WITHOUT ROWID')
        try:
            batches = {False: [], True: []}
            for observation, terminated in reader.rows():
                batch = batches[terminated]
                batch.append(observation)
                if len(batch) >= 5000:
                    db.executemany(f'INSERT INTO {"retired" if terminated else "incoming"} VALUES (?, ?, ?, ?, ?, ?, ?, ?)', batch)
                    batch.clear()
            for terminated, batch in batches.items():
                db.executemany(f'INSERT INTO {"retired" if terminated else "incoming"} VALUES (?, ?, ?, ?, ?, ?, ?, ?)', batch)
        except sqlite3.IntegrityError:
            raise TableError(f'Table {pid} has two values for the same area, metric, breakdown and date; '
                             'its definition must keep or break down another dimension') from None
        # A retired series fills only keys the current series lacks or leaves without a number.
        replaced = db.execute(f'DELETE FROM incoming AS o WHERE o.value IS NULL AND EXISTS '
                              f'(SELECT 1 FROM retired i WHERE {SAME_KEY} AND i.value IS NOT NULL)').rowcount
        kept = db.execute(f'INSERT INTO incoming SELECT * FROM retired i WHERE NOT EXISTS '
                          f'(SELECT 1 FROM incoming o WHERE {SAME_KEY})').rowcount
        retired_total = db.execute('SELECT count(*) FROM retired').fetchone()[0]
        db.execute('DROP TABLE retired')
        if retired_total - kept:
            reader.skipped['duplicates of a current series (terminated series)'] = retired_total - kept
        if replaced:
            reader.skipped['current series without a value, filled by a terminated series'] = replaced
        removed = db.execute(f'DELETE FROM observations AS o WHERE product_id = ? AND NOT EXISTS '
                             f'(SELECT 1 FROM incoming i WHERE {SAME_KEY})', (pid,)).rowcount
        updated = db.execute(f'UPDATE observations AS o SET value = i.value, status = i.status, unit = i.unit, vintage = i.vintage '
                             f'FROM incoming i WHERE o.product_id = ? AND {SAME_KEY} AND (o.value IS NOT i.value OR '
                             f'o.status IS NOT i.status OR o.unit IS NOT i.unit OR o.vintage IS NOT i.vintage)', (pid,)).rowcount
        inserted = db.execute(f'INSERT INTO observations SELECT ?, i.* FROM incoming i WHERE NOT EXISTS '
                              f'(SELECT 1 FROM observations o WHERE o.product_id = ? AND {SAME_KEY})', (pid, pid)).rowcount
        total = db.execute('SELECT count(*) FROM incoming').fetchone()[0]
        db.execute('DROP TABLE incoming')
        db.executemany('INSERT INTO geographies VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(geo_id) DO UPDATE SET '
                       'name = excluded.name, dguid = excluded.dguid, from_hierarchy = 1 WHERE excluded.from_hierarchy = 1',
                       [(g, *info, int(spec.hierarchy)) for g, info in reader.geographies.items()])
        links_changed = False
        if spec.hierarchy and metadata_stream is not None:
            links = {(reader.members[child], reader.members[parent])
                     for child, parent in geography_parents(metadata_stream).items()
                     if child in reader.members and parent in reader.members}
            before = set(db.execute('SELECT geo_id, parent_id FROM geo_parents WHERE product_id = ?', (pid,)))
            if before != links:
                links_changed = True
                db.execute('DELETE FROM geo_parents WHERE product_id = ?', (pid,))
                db.executemany('INSERT INTO geo_parents VALUES (?, ?, ?)', [(*link, pid) for link in sorted(links)])
        db.execute('INSERT INTO datasets VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?) ON CONFLICT(product_id) DO UPDATE SET '
                   'topic = excluded.topic, title = excluded.title, frequency = excluded.frequency, release_time = excluded.release_time, '
                   'definition = excluded.definition, imported_at = excluded.imported_at, attempted_at = excluded.attempted_at, '
                   'error = NULL, observations = excluded.observations, skipped = excluded.skipped',
                   (pid, spec.topic, title, frequency, release_time, definition_hash(spec), now, now, total,
                    json.dumps(reader.skipped) if reader.skipped else None))
        if inserted or updated or removed or links_changed:
            bump_data_version(db)
    return {'observations': total, 'inserted': inserted, 'updated': updated, 'removed': removed, 'skipped': reader.skipped}


def record_failure(db, spec: Dataset, error, now):
    with db:
        db.execute('INSERT INTO datasets (product_id, topic, attempted_at, error) VALUES (?, ?, ?, ?) ON CONFLICT(product_id) '
                   'DO UPDATE SET attempted_at = excluded.attempted_at, error = excluded.error', (spec.product_id, spec.topic, now, str(error)))


# ---------------------------------------------------------------- Update

def remove_retired_tables(db, registry=DATASETS):
    """Deletes stored data of tables no longer in sources/statcan/datasets.py, so they stop being published."""
    keep = {spec.product_id for spec in registry}
    retired = [pid for (pid,) in db.execute('SELECT product_id FROM datasets') if pid not in keep]
    if retired:
        with db:
            for pid in retired:
                for table in ('observations', 'geo_parents', 'datasets'):
                    db.execute(f'DELETE FROM {table} WHERE product_id = ?', (pid,))
            bump_data_version(db)
    return retired


def update(db, wds: Wds, specs, work_dir: Path, force=False, pause=1.0, now=utc_now):
    """Imports tables released since their last import. Returns [(product id, outcome, details)]."""
    results = [(pid, 'removed', 'no longer in sources/statcan/datasets.py') for pid in remove_retired_tables(db)]
    known = {row[0]: row[1:] for row in db.execute('SELECT product_id, release_time, definition, error FROM datasets')}
    try:
        metadata = wds.cube_metadata([spec.product_id for spec in specs])
    except WdsError as error:
        for spec in specs:
            record_failure(db, spec, error, now())
        return [(spec.product_id, 'failed', str(error)) for spec in specs]
    work_dir.mkdir(parents=True, exist_ok=True)
    downloaded = False
    for spec in specs:
        pid, info = spec.product_id, metadata.get(spec.product_id)
        if info is None:
            record_failure(db, spec, 'WDS has no metadata for this table', now())
            results.append((pid, 'failed', 'WDS has no metadata for this table'))
            continue
        release = info.get('releaseTime')
        previous = known.get(pid)
        if not force and previous and previous[0] == release and previous[1] == definition_hash(spec) and not previous[2]:
            results.append((pid, 'unchanged', f'released {release}'))
            continue
        if downloaded and pause:
            time.sleep(pause)  # one table at a time, politely
        archive = work_dir / f'{pid}-eng.zip'
        started = time.monotonic()
        try:
            log(f'{table_number(pid)} {info.get("cubeTitleEn", "")}: downloading')
            wds.download_table(pid, archive)
            downloaded = True
            with zipfile.ZipFile(archive) as bundle, bundle.open(f'{pid}.csv') as data:
                metadata_text = bundle.read(f'{pid}_MetaData.csv').decode('utf-8-sig') if f'{pid}_MetaData.csv' in bundle.namelist() else None
                frequency = table_frequency(metadata_text)
                counts = store_table(db, spec, io.TextIOWrapper(data, encoding='utf-8-sig', newline=''),
                                     io.StringIO(metadata_text) if metadata_text else None,
                                     title=info.get('cubeTitleEn'), frequency=frequency, release_time=release, now=now())
            log(f'{table_number(pid)}: {counts["observations"]} values in {time.monotonic() - started:.0f} s')
            results.append((pid, 'imported', counts))
        except (WdsError, TableError, zipfile.BadZipFile, KeyError, OSError, sqlite3.Error) as error:
            record_failure(db, spec, error, now())
            results.append((pid, 'failed', str(error)))
        finally:
            archive.unlink(missing_ok=True)
    return results


def releases(db) -> dict:
    """What the database holds, recorded in update.py's status file after every run: {product id:
    [release time, definition]} of each table imported without error. A failed table is left out, so
    the next check reports it again."""
    return {str(pid): [release, definition] for pid, release, definition in db.execute(
        'SELECT product_id, release_time, definition FROM datasets WHERE error IS NULL AND release_time IS NOT NULL ORDER BY product_id')}


def recorded_releases(data_dir: Path = DATA_DIR) -> dict | None:
    path = data_dir / 'statcan.sqlite'
    if not path.exists():
        return None
    db = sqlite3.connect(path)
    try:
        return releases(db)
    finally:
        db.close()


def changes(recorded: dict | None, wds: Wds | None = None, specs=DATASETS) -> list[str]:
    """Why an import is needed ([] when it is not), from one request (every table's release time) and
    the releases the last import recorded: the same rules as update(), without the database."""
    if not recorded:
        return ['no import recorded yet']
    metadata = (wds or Wds()).cube_metadata([spec.product_id for spec in specs])
    released, redefined = [], []
    for spec in specs:
        before = recorded.get(str(spec.product_id))
        if not before or before[0] != (metadata.get(spec.product_id) or {}).get('releaseTime'):
            released.append(table_number(spec.product_id))
        elif before[1] != definition_hash(spec):
            redefined.append(table_number(spec.product_id))
    retired = [table_number(int(pid)) for pid in sorted(set(recorded) - {str(spec.product_id) for spec in specs})]
    reasons = [f'{label}: {", ".join(tables)}' for label, tables in (
        ('released (or not imported yet)', released), ('definition changed', redefined), ('no longer imported', retired)) if tables]
    return reasons


def table_frequency(metadata_text):
    if not metadata_text:
        return None
    reader = csv.reader(io.StringIO(metadata_text))
    header, values = next(reader, []), next(reader, [])
    return values[header.index('Frequency')] if 'Frequency' in header and len(values) > header.index('Frequency') else None


# ---------------------------------------------------------------- Export

def export(db, out_dir: Path, force=False, keep_versions=3, now=None):
    """Publishes the database as static JSON (see shared/publishing.py). Returns the new version, or None
    when nothing changed."""
    release = start_release(db, out_dir, force=force, keep_versions=keep_versions, now=now)
    if release is None:
        return None
    staging = release.staging
    parents: dict[str, list[str]] = {}
    for geo_id, parent_id in db.execute('SELECT DISTINCT geo_id, parent_id FROM geo_parents ORDER BY geo_id, parent_id'):
        parents.setdefault(geo_id, []).append(parent_id)
    names = {row[0]: row[1:] for row in db.execute('SELECT geo_id, level, code, name FROM geographies')}
    sources = {pid: table_number(pid) for (pid,) in db.execute('SELECT product_id FROM datasets')}
    defers = {spec.product_id: spec.defer_to for spec in DATASETS if spec.defer_to}

    def describe(geo_id):
        level, code, name = names[geo_id]
        return {'id': geo_id, 'level': level, 'code': code, 'name': name, 'parents': parents.get(geo_id, [])}

    shards: dict[str, list] = {}
    listed = set()
    rows = db.execute('SELECT geo_id, product_id, metric, dimensions, ref_date, value, status, unit, vintage '
                      'FROM observations ORDER BY geo_id, product_id, metric, dimensions, ref_date')
    current, series = None, []

    def flush():
        if current is None:
            return
        # One table per metric and area where tables overlap (Dataset.defer_to).
        present = {(s['_table'], s['metric']) for s in series}
        kept = [s for s in series if not any((preferred, s['metric']) in present for preferred in defers.get(s['_table'], ()))]
        for s in kept:
            del s['_table']
        if not kept:
            return
        entry = {**describe(current), 'series': kept}
        if names[current][0] == 'dissemination_area':
            shards.setdefault(names[current][1][:4], []).append(entry)
        else:
            listed.add(current)
            write_json(staging / 'geo' / f'{current}.json', entry)

    last_key = None
    for geo_id, pid, metric, dimensions, ref_date, value, status, unit, vintage in rows:
        if geo_id != current:
            flush()
            current, series, last_key = geo_id, [], None
        key = (pid, metric, dimensions)
        if key != last_key:
            series.append({'metric': metric, 'dimensions': json.loads(dimensions), 'unit': unit,
                           'source': sources[pid], 'boundaries': vintage, 'points': [], '_table': pid})
            last_key = key
        series[-1]['points'].append([ref_date, compact(value), status])
        series[-1]['unit'], series[-1]['boundaries'] = unit, vintage  # latest point wins
    flush()
    for census_division, entries in shards.items():
        write_json(staging / 'da' / f'{census_division}.json', entries)
    referenced = listed | {p for g in listed for p in parents.get(g, [])}
    write_json(staging / 'geographies.json', [describe(g) for g in sorted(referenced) if g in names])
    datasets = [{'productId': pid, 'table': table_number(pid), 'title': title, 'topic': topic, 'frequency': frequency,
                 'released': released, 'imported': imported,
                 'url': f'https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid={pid}01'}
                for pid, title, topic, frequency, released, imported in
                db.execute('SELECT product_id, title, topic, frequency, release_time, imported_at FROM datasets '
                           'WHERE imported_at IS NOT NULL ORDER BY topic, product_id')]
    version = release.version
    return release.finish({
        'version': version, 'generated': release.generated,
        'licence': LICENCE, 'attribution': 'Source: Statistics Canada (tables listed under datasets). '
                                           'Adapted from Statistics Canada; this does not constitute an endorsement by Statistics Canada.',
        'paths': {'geographies': f'v/{version}/geographies.json', 'geography': f'v/{version}/geo/{{id}}.json',
                  'disseminationAreas': f'v/{version}/da/{{censusDivision}}.json'},
        'datasets': datasets,
        'metrics': {metric: {'label': label, 'unit': unit} for metric, (label, unit) in METRICS.items()},
        'statuses': STATUS_NOTES,
    })


# ---------------------------------------------------------------- Postal codes

def name_key(text):
    text = unicodedata.normalize('NFKD', text)
    return re.sub(r'[^a-z0-9]', '', ''.join(c for c in text if not unicodedata.combining(c)).casefold())


def lookup(db, postal_code, city=None, province=None):
    """Census geographies for a postal code: its FSA (exact) and, given the city from a geocoder,
    the matching census subdivision and every area that contains it."""
    compact_code = postal_code.replace(' ', '').replace('-', '').upper()
    if not FSA.fullmatch(compact_code[:3]) or len(compact_code) not in (3, 6):
        raise ValueError(f'Not a Canadian postal code: {postal_code!r}')
    fsa = compact_code[:3]
    provinces = (PROVINCE_CODES[province.upper()],) if province else FSA_PROVINCES[fsa[0]]
    found = {'postalCode': postal_code, 'fsa': None, 'subdivisions': []}
    row = db.execute('SELECT geo_id, name FROM geographies WHERE geo_id = ?', (f'ca-fsa-{fsa}',)).fetchone()
    if row:
        found['fsa'] = {'id': row[0], 'name': row[1]}
    if city:
        wanted = name_key(city)
        for geo_id, code, name in db.execute("SELECT geo_id, code, name FROM geographies WHERE level = 'census_subdivision'"):
            if code[:2] in provinces and wanted in {name_key(part) for part in [name, *name.split('/')]}:
                found['subdivisions'].append({'id': geo_id, 'name': name, 'within': ancestors(db, geo_id)})
    return found


def ancestors(db, geo_id):
    seen, queue = [], [geo_id]
    while queue:
        for (parent,) in db.execute('SELECT DISTINCT parent_id FROM geo_parents WHERE geo_id = ? ORDER BY parent_id', (queue.pop(0),)):
            if parent not in seen:
                seen.append(parent)
                queue.append(parent)
    return seen


# ---------------------------------------------------------------- Command line

def select(tables):
    if not tables:
        return list(DATASETS)
    wanted = [int(t) for t in re.split(r'[,\s]+', tables.replace('-', '')) if t]
    by_id = {spec.product_id: spec for spec in DATASETS}
    unknown = [t for t in wanted if t not in by_id]
    if unknown:
        raise SystemExit(f'Not in sources/statcan/datasets.py: {unknown}')
    return [by_id[t] for t in wanted]


def print_results(results):
    for pid, outcome, details in results:
        if outcome == 'imported':
            skipped = ', '.join(f'{n} {reason}' for reason, n in details['skipped'].items())
            print(f'{table_number(pid)}  imported   {details["observations"]} values '
                  f'(+{details["inserted"]} ~{details["updated"]} -{details["removed"]})' + (f'; skipped {skipped}' if skipped else ''))
        else:
            print(f'{table_number(pid)}  {outcome:<10} {details}')


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    parser.add_argument('--data-dir', type=Path, default=DATA_DIR, help='database and download folder (default: statistics-server/data/statcan)')
    parser.add_argument('--out', type=Path, help='published files (default: <data-dir>/public)')
    commands = parser.add_subparsers(dest='command', required=True)
    run = commands.add_parser('update', help='import released tables, then export when anything changed')
    run.add_argument('--tables', help='product ids, e.g. 18100205,98100019 (default: all in sources/statcan/datasets.py)')
    run.add_argument('--force', action='store_true', help='download even when the release has not changed')
    run.add_argument('--no-export', action='store_true')
    run.add_argument('--max-download-mb', type=int, default=200)
    publish = commands.add_parser('export', help='publish the database as static JSON')
    publish.add_argument('--force', action='store_true')
    for command in (run, publish):
        command.add_argument('--keep-versions', type=int, default=3)
    commands.add_parser('status', help='list tables and their last import')
    find = commands.add_parser('lookup', help='census geographies for a postal code')
    find.add_argument('postal_code')
    find.add_argument('--city', help='city from a geocoder, matched to a census subdivision')
    find.add_argument('--province', choices=sorted(PROVINCE_CODES))
    args = parser.parse_args(argv)
    out = args.out or args.data_dir / 'public'
    db = connect(args.data_dir / 'statcan.sqlite')
    try:
        if args.command == 'update':
            results = update(db, Wds(max_download_bytes=args.max_download_mb * 2**20), select(args.tables), args.data_dir / 'downloads', args.force)
            print_results(results)
            if not args.no_export:
                version = export(db, out, keep_versions=args.keep_versions)
                print(f'published {out / "v" / version}' if version else 'nothing new to publish')
            return 1 if any(outcome == 'failed' for _, outcome, _ in results) else 0
        if args.command == 'export':
            version = export(db, out, args.force, args.keep_versions)
            print(f'published {out / "v" / version}' if version else 'nothing new to publish (use --force)')
        elif args.command == 'status':
            rows = {row[0]: row[1:] for row in db.execute('SELECT product_id, release_time, imported_at, observations, error FROM datasets')}
            for spec in DATASETS:
                release, imported, count, error = rows.get(spec.product_id, (None, None, None, None))
                state = f'error: {error}' if error else (f'{count} values, released {release}, imported {imported}' if imported else 'not imported')
                print(f'{table_number(spec.product_id)}  {spec.topic:<13} {state}')
        elif args.command == 'lookup':
            print(json.dumps(lookup(db, args.postal_code, args.city, args.province), ensure_ascii=False, indent=2))
        return 0
    finally:
        db.close()


if __name__ == '__main__':
    sys.exit(main())
