"""Staging, validation and publishing for the bulk-file market imports (sources/zillow, sources/redfin).

Both sources republish their whole history in each release, as CSV files, so an import rebuilds the
dataset from the new files instead of applying differences:

1. **Check.** Each upstream file's fingerprint (ETag, else Last-Modified and size) is compared with the
   fingerprints recorded in the last published manifest (the local one, or the live one when
   `previous` names its URL). Unchanged files and an unchanged definition end the run: nothing is
   downloaded or published. `check()` does only this step (`update.py --check`, the daily workflow check).
2. **Stage.** Files are downloaded one at a time (streamed, size-limited, checked against
   Content-Length), parsed by the source module into a fresh SQLite staging database, and deleted.
   Missing values are skipped (never stored as zero); values outside a measure's possible range are
   dropped and counted. A source value appearing twice for the same area, measure and month stops the
   import instead of picking one.
3. **Validate.** Every table must cover at least its minimum number of areas, keep at least 80% of the
   areas of the previous release, not go back in time, and drop at most 0.1% of its values as
   impossible (a measure known to publish some impossible values declares its own limit and is checked
   on its own); at most 5% of a table's regions may be unmatched to an area. Any failure keeps the
   previous release.
4. **Publish.** Area files, a ZIP code index and a city index are written as a new version through
   shared/publishing.py (manifest last), with checksums, sizes, coverage and observation dates in the manifest.

Area ids are shared by both sources: `us-zip-<ZIP>`, `us-city-<state FIPS>-<name slug>[-<county FIPS>]`,
`us-county-<FIPS>`, `us-metro-<source's metro code>`, `us-state-<FIPS>`, `us-nation`.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import sqlite3
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parent.parent
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))
from shared.fetch import FetchError, Fetcher, same_release  # noqa: E402
from shared.publishing import compact, log, start_release, utc_now, write_json  # noqa: E402
from shared.usgeo import COUNTY_LIST_URL, ZCTA_COUNTY_URL, Counties, city_slug, zcta_counties  # noqa: E402

REFERENCE_HOSTS = ('https://www2.census.gov/',)
LEVEL_ORDER = ['zip_code', 'city', 'county', 'metro_area', 'state', 'nation']
NATION = 'us-nation'
MIN_SHARE_OF_PREVIOUS = 0.8
MAX_INVALID_SHARE = 0.001
MAX_UNMATCHED_SHARE = 0.05
#: Version of the published layout written by `export` (area parents, ZIP and city indexes). Part of every
#: dataset's definition, so a change here republishes the datasets even when their source files are unchanged.
EXPORT_VERSION = 2


def zip_id(code: str) -> str:
    return f'us-zip-{code}'


def city_id(state_fips: str, name: str, county_fips: str | None = None) -> str:
    return f'us-city-{state_fips}-{city_slug(name)}' + (f'-{county_fips}' if county_fips else '')


def county_id(fips: str) -> str:
    return f'us-county-{fips}'


def metro_id(code: str) -> str:
    return f'us-metro-{code}'


def state_id(fips: str) -> str:
    return f'us-state-{fips}'


def month_of(date: str) -> int:
    """'2026-10-31' or '2026-10' → a month number (year × 12 + month − 1)."""
    return int(date[:4]) * 12 + int(date[5:7]) - 1


def month_label(month: int) -> str:
    return f'{month // 12:04d}-{month % 12 + 1:02d}'


class FormatError(RuntimeError):
    """An upstream file no longer has the expected layout (columns, area types)."""


class ValidationError(RuntimeError):
    """The staged data failed the checks before publishing."""


@dataclass(frozen=True)
class Metric:
    label: str
    unit: str
    #: What the number is, so the app never mixes them: `estimated_value` (a model's estimate of homes'
    #: worth), `sale_price` (completed sales), `asking_price` (listings), `rent`, `forecast`, `activity`.
    kind: str
    #: Possible range; values outside it are source errors and are dropped (counted in validation).
    low: float | None = None
    high: float | None = None
    #: Decimals kept (None: as published).
    decimals: int | None = None
    #: Share of this measure's values that may fall outside its range before the import stops. None:
    #: counted with the rest of its table against MAX_INVALID_SHARE. Set only for a measure the source
    #: is known to publish some impossible values for (measured on its real files, noted where set);
    #: those values are still left out and reported.
    max_invalid_share: float | None = None

    def accept(self, value: float) -> bool:
        return value == value and (self.low is None or value >= self.low) and (self.high is None or value <= self.high)


@dataclass(frozen=True)
class SourceFile:
    """One upstream file, published as one table (`source` of its series)."""
    table: str
    url: str
    level: str
    topic: str
    title: str
    frequency: str
    min_areas: int = 1
    #: Column → metric, for long files (Redfin).
    columns: tuple[tuple[str, str], ...] = ()
    #: Metric of a wide file (Zillow: one column per month).
    metric: str | None = None


@dataclass(frozen=True)
class MarketDataset:
    name: str
    title: str
    page: str
    files: tuple[SourceFile, ...]
    metrics: dict
    licence: dict
    attribution: str
    allowed: tuple[str, ...]
    parser_version: int
    topics: tuple[tuple[str, str], ...]
    keep_versions: int = 2
    max_file_bytes: int = 4 * 2**30
    notes: tuple[str, ...] = ()

    def definition(self) -> str:
        """Changes when parsing or the imported files and measures change, so the next run rebuilds."""
        text = f'{EXPORT_VERSION}:{self.parser_version}:{self.files!r}:{sorted(self.metrics.items())!r}'
        return hashlib.sha256(text.encode()).hexdigest()[:16]


# ---------------------------------------------------------------- Reference files

class References:
    """Census Bureau reference files: county codes by name and the county holding most of each ZCTA's
    land. Cached under `folder` and fetched again only when their ETag changes."""

    def __init__(self, counties: Counties, zctas: dict, meta: list):
        self.counties, self.zctas, self.meta = counties, zctas, meta

    @classmethod
    def load(cls, fetcher: Fetcher, folder: Path):
        texts, meta = {}, []
        for name, url in (('counties', COUNTY_LIST_URL), ('zcta-county', ZCTA_COUNTY_URL)):
            path, sidecar = folder / f'{name}.txt', folder / f'{name}.json'
            known = json.loads(sidecar.read_text(encoding='utf-8')) if sidecar.exists() and path.exists() else None
            fetched = fetcher.download(url, path, limit=64 * 2**20, etag=(known or {}).get('etag'))
            if fetched:
                sidecar.write_text(json.dumps(fetched), encoding='utf-8')
            info = fetched or known
            meta.append({'name': name, 'url': url, **{k: info.get(k) for k in ('etag', 'lastModified', 'bytes', 'sha256')}})
            texts[name] = path.read_text(encoding='utf-8-sig')
        return cls(Counties(texts['counties']), zcta_counties(texts['zcta-county']), meta)


# ---------------------------------------------------------------- Staging

SCHEMA = """
CREATE TABLE areas (id INTEGER PRIMARY KEY, geo_id TEXT NOT NULL UNIQUE, level TEXT NOT NULL, code TEXT NOT NULL,
  name TEXT NOT NULL, state TEXT);
CREATE TABLE series (id INTEGER PRIMARY KEY, tbl TEXT NOT NULL, metric TEXT NOT NULL, dimensions TEXT NOT NULL,
  UNIQUE (tbl, metric, dimensions));
CREATE TABLE observations (area INTEGER NOT NULL, series INTEGER NOT NULL, month INTEGER NOT NULL, value REAL NOT NULL);
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
"""


class Staging:
    """A disposable SQLite database holding one import: areas, series and observations."""

    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        for leftover in (path, path.with_name(path.name + '-journal')):
            leftover.unlink(missing_ok=True)
        self.path = path
        self.db = sqlite3.connect(path)
        self.db.executescript('PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;' + SCHEMA)
        self.areas: dict[str, int] = {}
        self.info: dict[str, tuple] = {}
        self.series: dict[tuple, int] = {}
        self.links: set[tuple[str, str]] = set()
        self.batch: list[tuple] = []

    def area(self, geo_id, level, code, name, state=None) -> int:
        """The area's row id; the first registration's name is kept."""
        found = self.areas.get(geo_id)
        if found is None:
            found = self.db.execute('INSERT INTO areas (geo_id, level, code, name, state) VALUES (?, ?, ?, ?, ?)',
                                    (geo_id, level, code, name, state)).lastrowid
            self.areas[geo_id] = found
            self.info[geo_id] = (level, code, name, state)
        return found

    def link(self, geo_id, parent_id):
        if parent_id and parent_id != geo_id:
            self.links.add((geo_id, parent_id))

    def series_id(self, table, metric, dimensions=None) -> int:
        key = (table, metric, json.dumps(dimensions or {}, ensure_ascii=False, sort_keys=True))
        found = self.series.get(key)
        if found is None:
            found = self.db.execute('INSERT INTO series (tbl, metric, dimensions) VALUES (?, ?, ?)', key).lastrowid
            self.series[key] = found
        return found

    def add(self, area, series, month, value):
        self.batch.append((area, series, month, value))
        if len(self.batch) >= 200_000:
            self.flush()

    def flush(self):
        if self.batch:
            self.db.executemany('INSERT INTO observations VALUES (?, ?, ?, ?)', self.batch)
            self.batch.clear()

    def remove_areas(self, geo_ids):
        ids = [self.areas.pop(g) for g in geo_ids if g in self.areas]
        self.flush()
        for start in range(0, len(ids), 500):
            chunk = ids[start:start + 500]
            marks = ','.join('?' * len(chunk))
            self.db.execute(f'DELETE FROM observations WHERE area IN ({marks})', chunk)
            self.db.execute(f'DELETE FROM areas WHERE id IN ({marks})', chunk)
        removed = set(geo_ids)
        self.links = {(a, b) for a, b in self.links if a not in removed and b not in removed}
        for geo_id in removed:
            self.info.pop(geo_id, None)

    def finish(self):
        """Indexes the observations; a duplicate (area, series, month) is an error, never resolved silently."""
        self.flush()
        self.db.commit()
        try:
            self.db.execute('CREATE UNIQUE INDEX observation_key ON observations (area, series, month)')
        except sqlite3.IntegrityError:
            rows = self.db.execute('SELECT a.geo_id, s.tbl, s.metric, o.month FROM observations o JOIN areas a ON a.id = o.area '
                                   'JOIN series s ON s.id = o.series GROUP BY o.area, o.series, o.month HAVING count(*) > 1 LIMIT 5').fetchall()
            raise ValidationError('the source repeats values for the same area, measure and month: '
                                  + '; '.join(f'{g} {t} {m} {month_label(mo)}' for g, t, m, mo in rows)) from None

    def close(self, delete=True):
        self.db.close()
        if delete:
            self.path.unlink(missing_ok=True)


@dataclass
class Context:
    """What a source module's `parse_all` works with."""
    staging: Staging
    references: References
    dataset: MarketDataset
    fetch: object
    done: object
    log: object = log
    invalid: dict = field(default_factory=dict)
    #: {(table, metric): [left out, kept]} for measures with their own `max_invalid_share`.
    tolerated: dict = field(default_factory=dict)
    unmatched: dict = field(default_factory=dict)
    regions: dict = field(default_factory=dict)
    frequencies: dict = field(default_factory=dict)

    def value(self, table, metric, raw):
        """A published number, rounded as the measure says; None when missing or impossible (counted)."""
        text = (raw or '').strip()
        if not text or text.upper() in ('NA', 'N/A', 'NULL', 'NAN', '-'):
            return None
        try:
            value = float(text)
        except ValueError:
            self.invalid[table] = self.invalid.get(table, 0) + 1
            return None
        spec = self.dataset.metrics[metric]
        accepted = spec.accept(value)
        if spec.max_invalid_share is not None:
            counts = self.tolerated.setdefault((table, metric), [0, 0])
            counts[0 if not accepted else 1] += 1
        elif not accepted:
            self.invalid[table] = self.invalid.get(table, 0) + 1
        if not accepted:
            return None
        return round(value, spec.decimals) if spec.decimals is not None else value

    def region(self, table, matched: bool, name: str):
        """Records a source region (by name) and whether it matched an area, for the validation report."""
        seen, missing = self.regions.setdefault(table, (set(), set()))
        seen.add(name)
        if not matched:
            missing.add(name)


# ---------------------------------------------------------------- Validation

def coverage(staging: Staging) -> dict:
    """{table: {areas, observations, firstDate, lastDate}} of the staged observations."""
    out = {}
    for table, areas, count, first, last in staging.db.execute(
            'SELECT s.tbl, count(DISTINCT o.area), count(*), min(o.month), max(o.month) FROM observations o '
            'JOIN series s ON s.id = o.series GROUP BY s.tbl'):
        out[table] = {'areas': areas, 'observations': count, 'firstDate': month_label(first), 'lastDate': month_label(last)}
    return out


def validate(ctx: Context, covered: dict, previous: dict | None) -> tuple[list[str], list[str]]:
    errors, warnings = [], []
    before = {d['table']: d for d in (previous or {}).get('datasets', []) if isinstance(d, dict) and 'table' in d}
    for spec in ctx.dataset.files:
        now = covered.get(spec.table)
        if not now:
            errors.append(f'{spec.table}: no values')
            continue
        if now['areas'] < spec.min_areas:
            errors.append(f'{spec.table}: {now["areas"]} areas, expected at least {spec.min_areas}')
        old = before.get(spec.table)
        if old and old.get('areas') and now['areas'] < MIN_SHARE_OF_PREVIOUS * old['areas']:
            errors.append(f'{spec.table}: {now["areas"]} areas, fewer than {MIN_SHARE_OF_PREVIOUS:.0%} of the previous release ({old["areas"]})')
        if old and old.get('lastDate') and now['lastDate'] < old['lastDate']:
            errors.append(f'{spec.table}: newest month {now["lastDate"]} is older than the previous release ({old["lastDate"]})')
        bad = ctx.invalid.get(spec.table, 0)
        if bad > MAX_INVALID_SHARE * (now['observations'] + bad):
            errors.append(f'{spec.table}: {bad} values outside their possible range')
        elif bad:
            warnings.append(f'{spec.table}: {bad} values outside their possible range were left out')
        for (table, metric), (left_out, kept) in sorted(ctx.tolerated.items()):
            if table != spec.table or not left_out:
                continue
            share, limit = left_out / (left_out + kept), ctx.dataset.metrics[metric].max_invalid_share
            if share > limit:
                errors.append(f'{table}: {left_out} {metric} values outside their possible range ({share:.2%}, more than {limit:.1%})')
            else:
                warnings.append(f'{table}: {left_out} {metric} values outside their possible range were left out ({share:.2%})')
        seen, unmatched = ctx.regions.get(spec.table, (set(), set()))
        total, missing = len(seen), sorted(unmatched)
        if total and len(missing) > MAX_UNMATCHED_SHARE * total:
            errors.append(f'{spec.table}: {len(missing)} of {total} regions could not be matched to an area')
        elif missing:
            warnings.append(f'{spec.table}: {len(missing)} of {total} regions not matched to an area (e.g. {", ".join(missing[:5])})')
    return errors, warnings


# ---------------------------------------------------------------- Publishing

def compact_values(points: list[tuple[int, float]]) -> tuple[str, list]:
    """Consecutive months as (first month, values), with null for months the source did not publish."""
    first, last = points[0][0], points[-1][0]
    values: list = [None] * (last - first + 1)
    for month, value in points:
        values[month - first] = compact(value)
    return month_label(first), values


def ordered(ids, info) -> list[str]:
    unique = list(dict.fromkeys(ids))
    return sorted(unique, key=lambda g: LEVEL_ORDER.index(info[g][0]) if g in info else len(LEVEL_ORDER))


def export(ctx: Context, covered: dict, warnings: list[str], upstream: dict, previous: dict | None, out_dir: Path, now=None) -> str:
    staging, dataset = ctx.staging, ctx.dataset
    release = start_release(staging.db, out_dir, force=True, keep_versions=dataset.keep_versions, now=now)
    folder = release.staging
    published = {geo for (geo,) in staging.db.execute('SELECT DISTINCT a.geo_id FROM observations o JOIN areas a ON a.id = o.area')}
    info = {g: staging.info[g] for g in published}
    parents: dict[str, list[str]] = {}
    for child, parent in sorted(staging.links):
        parents.setdefault(child, []).append(parent)

    def implied(geo_id) -> list[str]:
        """Containing areas: the source's own links; the metro area of a linked county or city when the
        area names none itself (never a city's county: a city can span several); the state; the nation."""
        level, code, _, state = info[geo_id]
        found = [g for g in parents.get(geo_id, []) if g in info]
        levels = {info[g][0] for g in found}
        for parent in list(found):
            for grand in parents.get(parent, []):
                if grand in info and info[grand][0] == 'metro_area' and 'metro_area' not in levels:
                    found.append(grand)
                    levels.add('metro_area')
        if level == 'county':
            state = code[:2]
        if state and level not in ('state', 'nation'):
            found.append(state_id(state))
        if level != 'nation':
            found.append(NATION)
        return ordered([g for g in found if g in published and g != geo_id], info)

    names = {row[0]: row[1:] for row in staging.db.execute('SELECT id, tbl, metric, dimensions FROM series')}
    rows = staging.db.execute('SELECT a.geo_id, o.series, o.month, o.value FROM observations o JOIN areas a ON a.id = o.area ORDER BY o.area, o.series, o.month')
    current, by_series = None, {}

    def flush():
        if current is None:
            return
        level, code, name, _ = info[current]
        series = []
        for sid, points in by_series.items():
            table, metric, dimensions = names[sid]
            start, values = compact_values(points)
            series.append({'metric': metric, 'dimensions': json.loads(dimensions), 'unit': dataset.metrics[metric].unit,
                           'source': table, 'start': start, 'values': values})
        series.sort(key=lambda s: (s['source'], s['metric'], json.dumps(s['dimensions'], sort_keys=True)))
        write_json(folder / 'geo' / f'{current}.json', {'id': current, 'level': level, 'code': code, 'name': name, 'parents': implied(current), 'series': series})

    for geo_id, sid, month, value in rows:
        if geo_id != current:
            flush()
            current, by_series = geo_id, {}
        by_series.setdefault(sid, []).append((month, value))
    flush()

    # ZIP code index: every ZIP with data, and every ZCTA (through the county holding most of its land),
    # to the published areas that contain it, most local first.
    index: dict[str, dict[str, list[str]]] = {}
    zips = {info[g][1]: g for g in published if info[g][0] == 'zip_code'}
    for code in sorted(set(zips) | set(ctx.references.zctas)):
        if code in zips:
            ids = [zips[code], *implied(zips[code])]
        else:
            county = county_id(ctx.references.zctas[code][0])
            ids = ordered([g for g in ([county, *implied(county)] if county in published else [state_id(ctx.references.zctas[code][0][:2]), NATION]) if g in published], info)
        if ids:
            index.setdefault(code[:3], {})[code] = ids
    for prefix, entries in index.items():
        write_json(folder / 'zips' / f'{prefix}.json', entries)

    cities: dict[str, list] = {}
    for geo_id in sorted(published):
        level, code, name, state = info[geo_id]
        if level == 'city' and state:
            # The Census Bureau's name of the city's county (published or not), to tell same-named cities apart.
            county = next((ctx.references.counties.names.get(p.removeprefix('us-county-')) for p in parents.get(geo_id, [])
                           if p.startswith('us-county-')), None)
            cities.setdefault(state, []).append({'id': geo_id, 'name': name, **({'county': county} if county else {})})
    for state, entries in cities.items():
        write_json(folder / 'cities' / f'{state}.json', sorted(entries, key=lambda e: (e['name'], e['id'])))

    files, size, digest = 0, 0, hashlib.sha256()
    for path in sorted(p for p in folder.rglob('*') if p.is_file()):
        data = path.read_bytes()
        files, size = files + 1, size + len(data)
        digest.update(f'{path.relative_to(folder).as_posix()}\0{hashlib.sha256(data).hexdigest()}\n'.encode())

    levels: dict[str, int] = {}
    for geo_id in published:
        levels[info[geo_id][0]] = levels.get(info[geo_id][0], 0) + 1
    by_table = {f.table: f for f in dataset.files}
    version = release.version
    manifest = {
        'version': version, 'generated': release.generated, 'dataset': dataset.name, 'title': dataset.title,
        'currency': 'USD', 'licence': dataset.licence, 'attribution': dataset.attribution,
        'paths': {'geography': f'v/{version}/geo/{{id}}.json', 'zips': f'v/{version}/zips/{{zip3}}.json',
                  'cities': f'v/{version}/cities/{{state}}.json'},
        'datasets': [{'table': t, 'title': by_table[t].title, 'topic': by_table[t].topic, 'level': by_table[t].level,
                      'frequency': ctx.frequencies.get(t) or by_table[t].frequency, 'url': dataset.page, 'file': by_table[t].url,
                      **covered[t], 'upstream': upstream.get(t)} for t in [f.table for f in dataset.files] if t in covered],
        'metrics': {m: {'label': spec.label, 'unit': spec.unit, 'kind': spec.kind} for m, spec in dataset.metrics.items()},
        'topics': [{'topic': topic, 'label': label} for topic, label in dataset.topics],
        'statuses': {},
        'notes': list(dataset.notes),
        'references': ctx.references.meta,
        'definition': dataset.definition(),
        'coverage': {'areas': dict(sorted(levels.items(), key=lambda kv: LEVEL_ORDER.index(kv[0]))),
                     'observations': sum(c['observations'] for c in covered.values()),
                     'firstDate': min(c['firstDate'] for c in covered.values()), 'lastDate': max(c['lastDate'] for c in covered.values())},
        'release': {'files': files, 'bytes': size, 'sha256': digest.hexdigest()},
        'validation': {'warnings': warnings},
        'status': {'outcome': 'published', 'previousVersion': (previous or {}).get('version'), 'succeeded': release.generated},
    }
    return release.finish(manifest)


# ---------------------------------------------------------------- Update

def load_previous(source, out_dir: Path, fetcher: Fetcher) -> dict | None:
    """The last published manifest: a URL (the live server), a file, or the local published folder."""
    if source and str(source).startswith(('https://', 'http://')):
        manifest = fetcher.json(str(source).rstrip('/') + ('' if str(source).endswith('.json') else '/manifest.json'))
    else:
        path = Path(source) if source else out_dir / 'manifest.json'
        manifest = json.loads(path.read_text(encoding='utf-8')) if path.exists() else None
    return manifest if isinstance(manifest, dict) and manifest.get('version') else None


def source_fetcher(dataset: MarketDataset, previous=None, logger=log) -> Fetcher:
    """Allowed: the source's own files, the Census reference files and, when `previous` is a URL, the live manifest."""
    live = (str(previous).rstrip('/'),) if previous and str(previous).startswith(('https://', 'http://')) else ()
    return Fetcher(dataset.allowed + REFERENCE_HOSTS + live, log=logger)


def changes(dataset: MarketDataset, prior: dict | None, current: dict) -> list[str]:
    """Why the published version is out of date, or [] when it is not: nothing is published yet, the
    dataset's definition changed, or source files have new fingerprints (`current`: table → HEAD fingerprint)."""
    if not prior:
        return ['nothing published yet']
    if prior.get('definition') != dataset.definition():
        return ['its definition changed']
    recorded = {d.get('table'): d.get('upstream') for d in prior.get('datasets', []) if isinstance(d, dict)}
    files = [table for table, fingerprint in current.items() if not same_release(fingerprint, recorded.get(table))]
    return [f'new source files: {", ".join(files)}'] if files else []


def check(dataset: MarketDataset, *, data_dir: Path, out_dir: Path | None = None, previous=None, fetcher: Fetcher | None = None,
          logger=log) -> dict:
    """Whether a new import is needed, from HEAD requests only (nothing is downloaded): `changed` is True,
    False, or None when the check itself failed (`error`)."""
    fetcher = fetcher or source_fetcher(dataset, previous, logger)
    result = {'dataset': dataset.name, 'checked': utc_now(), 'changed': None, 'reasons': [], 'version': None, 'error': None}
    try:
        prior = load_previous(previous, out_dir or data_dir / 'public', fetcher)
        result['version'] = prior and prior['version']
        result['reasons'] = changes(dataset, prior, {f.table: fetcher.head(f.url) for f in dataset.files})
        result['changed'] = bool(result['reasons'])
    except (FetchError, OSError, ValueError) as error:
        result['error'] = f'{type(error).__name__}: {error}'
    return result


def update(dataset: MarketDataset, parse_all, *, data_dir: Path, out_dir: Path | None = None, previous=None, force=False,
           fetcher: Fetcher | None = None, reference_dir: Path | None = None, keep_work=False, now=None, logger=log) -> dict:
    """Checks, stages, validates and publishes one dataset. Returns a result for update.py's status file:
    outcome `unchanged`, `published` or `failed` (the previous release stays in place)."""
    out_dir = out_dir or data_dir / 'public'
    work = data_dir / 'work'
    fetcher = fetcher or source_fetcher(dataset, previous, logger)
    started = time.monotonic()
    result = {'dataset': dataset.name, 'checked': utc_now(), 'outcome': 'failed', 'version': None, 'previousVersion': None,
              'error': None, 'warnings': []}
    staging = None
    try:
        prior = load_previous(previous, out_dir, fetcher)
        result['previousVersion'] = prior and prior['version']
        reasons = changes(dataset, prior, {f.table: fetcher.head(f.url) for f in dataset.files})
        if not force and not reasons:
            result.update(outcome='unchanged', version=prior['version'])
            logger(f'{dataset.name}: unchanged since version {prior["version"]}')
            return result
        logger(f'{dataset.name}: importing ({"; ".join(reasons) or "forced"})')
        references = References.load(fetcher, reference_dir or data_dir.parent / 'reference')
        staging = Staging(work / f'{dataset.name}.sqlite')
        upstream: dict = {}

        def fetch(spec: SourceFile) -> Path:
            path = work / 'raw' / spec.table.replace('/', '__')
            logger(f'{dataset.name}: downloading {spec.table} ({spec.url})')
            upstream[spec.table] = fetcher.download(spec.url, path, limit=dataset.max_file_bytes)
            return path

        def done(path: Path):
            if not keep_work:
                path.unlink(missing_ok=True)

        ctx = Context(staging, references, dataset, fetch, done, logger)
        parse_all(ctx)
        staging.finish()
        covered = coverage(staging)
        errors, warnings = validate(ctx, covered, prior)
        result['warnings'] = warnings
        for warning in warnings:
            logger(f'{dataset.name}: warning: {warning}')
        if errors:
            raise ValidationError('; '.join(errors))
        version = export(ctx, covered, warnings, upstream, prior, out_dir, now=now)
        manifest = json.loads((out_dir / 'manifest.json').read_text(encoding='utf-8'))
        result.update(outcome='published', version=version, release=manifest['release'], coverage=manifest['coverage'])
        logger(f'{dataset.name}: published version {version} ({manifest["release"]["files"]} files, {manifest["release"]["bytes"] / 2**20:.0f} MB)')
    except (FetchError, FormatError, ValidationError, sqlite3.Error, OSError, ValueError, KeyError) as error:
        result['error'] = f'{type(error).__name__}: {error}'
        logger(f'{dataset.name}: failed: {result["error"]} (the published version is unchanged)')
    finally:
        if staging is not None:
            staging.close(delete=not keep_work)
        result['seconds'] = round(time.monotonic() - started, 1)
    return result


# ---------------------------------------------------------------- Lookup and CLI

def lookup(out_dir: Path, zip_code: str | None = None, city: str | None = None, state: str | None = None) -> list[dict]:
    """Published areas for a ZIP code or city (the app does the same in src/domain/markets/areas.ts)."""
    from shared.usgeo import state_fips
    manifest = json.loads((out_dir / 'manifest.json').read_text(encoding='utf-8'))
    read = lambda path: json.loads((out_dir / path).read_text(encoding='utf-8')) if (out_dir / path).exists() else None  # noqa: E731
    ids = []
    if zip_code:
        ids += (read(manifest['paths']['zips'].replace('{zip3}', zip_code[:3])) or {}).get(zip_code, [])
    fips = state_fips(state)
    if city and fips:
        slug = city_slug(city)
        ids += [e['id'] for e in read(manifest['paths']['cities'].replace('{state}', fips)) or [] if city_slug(e['name']) == slug]
        ids += [state_id(fips), NATION]
    out = []
    for geo_id in dict.fromkeys(ids):
        area = read(manifest['paths']['geography'].replace('{id}', geo_id))
        if area:
            out.append({'id': geo_id, 'level': area['level'], 'name': area['name'],
                        'series': sorted({f'{s["source"]}:{s["metric"]}' for s in area['series']})})
    return out


def main(dataset: MarketDataset, parse_all, argv=None, data_dir: Path | None = None):
    parser = argparse.ArgumentParser(description=f'{dataset.title}: download, validate and publish (see statistics-server/README.md).')
    parser.add_argument('--data-dir', type=Path, default=data_dir or SERVER_DIR / 'data' / dataset.name)
    parser.add_argument('--out', type=Path, help='published files (default: <data-dir>/public)')
    sub = parser.add_subparsers(dest='command', required=True)
    up = sub.add_parser('update', help='publish a new version when the source released new files')
    up.add_argument('--force', action='store_true', help='rebuild even when the files are unchanged')
    up.add_argument('--previous', help='manifest to compare with: a file or the live URL (default: the local published manifest)')
    up.add_argument('--keep-work', action='store_true', help='keep the downloads and staging database in <data-dir>/work')
    sub.add_parser('status', help='the published version, coverage and upstream files')
    lk = sub.add_parser('lookup', help='published areas for a ZIP code and/or city')
    lk.add_argument('zip', nargs='?')
    lk.add_argument('--city')
    lk.add_argument('--state')
    args = parser.parse_args(argv)
    out = args.out or args.data_dir / 'public'
    if args.command == 'update':
        result = update(dataset, parse_all, data_dir=args.data_dir, out_dir=out, previous=args.previous or os.environ.get(f'{dataset.name.upper()}_PREVIOUS'),
                        force=args.force, keep_work=args.keep_work)
        print(json.dumps(result, indent=2))
        return 0 if result['outcome'] != 'failed' else 1
    if not (out / 'manifest.json').exists():
        print('nothing published yet', file=sys.stderr)
        return 1
    if args.command == 'status':
        manifest = json.loads((out / 'manifest.json').read_text(encoding='utf-8'))
        print(json.dumps({k: manifest.get(k) for k in ('version', 'generated', 'coverage', 'release', 'validation', 'status')}, indent=2))
        for d in manifest['datasets']:
            print(f'{d["table"]:24} {d["areas"]:>7} areas {d["observations"]:>10} values {d["firstDate"]}..{d["lastDate"]}  {(d.get("upstream") or {}).get("lastModified")}')
        return 0
    for area in lookup(out, args.zip, args.city, args.state):
        print(f'{area["id"]:32} {area["level"]:11} {area["name"]}: {", ".join(area["series"])}')
    return 0
