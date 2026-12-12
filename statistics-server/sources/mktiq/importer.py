"""MKTIQ Research municipal residential property tax rates across Canada: one CSV, validated and published as
static JSON. Standard library only. See statistics-server/README.md ("MKTIQ Research").

    python statistics-server/sources/mktiq/importer.py update [--force] [--previous <live manifest URL>]
    python statistics-server/sources/mktiq/importer.py status
    python statistics-server/sources/mktiq/importer.py lookup ON London

A full rebuild, skipped when unchanged: the CSV's fingerprint (ETag) is compared with the one recorded in the
last published manifest (the live one with --previous). A new file is parsed, validated (at least MIN_ROWS
municipalities and 80% of the previous release's, no older newest tax year, at most 2% of rows rejected, no
municipality twice in a province) and published as a new version through shared/publishing.py (manifest
last). A failure keeps the published version.

Published files:
  manifest.json            version, source (MKTIQ's version and update date), licences and sources from the CSV's
                           header, attribution, citation, scopes, assessment notes, coverage, upstream fingerprint
  v/<version>/rates.json   {"provinces": {"<province code>": [{name, year, rate, per100k, scope, publisher, url}]}}

Only published values: each rate (percent of assessed value) and tax per $100,000 of assessment as printed in
the CSV, never recalculated. MKTIQ's ranks and distances from the provincial median are not imported.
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
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parents[2]
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))
from shared.fetch import FetchError, Fetcher, same_release  # noqa: E402
from shared.markets import load_previous  # noqa: E402
from shared.publishing import compact, log, start_release, utc_now, write_json  # noqa: E402
from sources.mktiq.datasets import (  # noqa: E402
    ALLOWED, ASSESSMENT, COLUMNS, CSV_URL, KEEP_VERSIONS, MAX_FILE_BYTES, MAX_REJECTED_SHARE, MIN_ROWS, MIN_SHARE_OF_PREVIOUS,
    PAGE_URL, PARSER_VERSION, PROVINCES, PUBLISHER, RATE_RANGE, RATE_TOLERANCE, SCOPES, TITLE,
)

NAME = 'mktiq'
DATA_DIR = SERVER_DIR / 'data' / NAME
ABBREVIATIONS = {'NL': '10', 'PE': '11', 'NS': '12', 'NB': '13', 'QC': '24', 'ON': '35', 'MB': '46', 'SK': '47', 'AB': '48',
                 'BC': '59', 'YT': '60', 'NT': '61', 'NU': '62'}
TAX_YEAR = re.compile(r'^\d{4}(?:[–-]\d{2})?$')


class FormatError(RuntimeError):
    """The CSV no longer has the expected layout."""


class ValidationError(RuntimeError):
    """The parsed table failed the checks before publishing."""


def definition() -> str:
    """Changes when parsing, the file or the published notes change, so the next run republishes."""
    text = f'{PARSER_VERSION}:{CSV_URL}:{COLUMNS!r}:{sorted(PROVINCES.items())!r}:{sorted(SCOPES.items())!r}:{sorted(ASSESSMENT.items())!r}'
    return hashlib.sha256(text.encode()).hexdigest()[:16]


def name_key(text: str) -> str:
    """Names compared without case, accents, punctuation or a trailing qualifier: "Lévis" = "levis",
    "Lunenburg (town)" = "lunenburg" (the app's nameKey, plus the qualifier rule)."""
    text = re.sub(r'\s*\([^()]*\)\s*$', '', text)
    text = ''.join(c for c in unicodedata.normalize('NFKD', text) if not unicodedata.combining(c))
    return re.sub(r'[^a-z0-9]', '', text.lower())


# ---------------------------------------------------------------- Parsing

def number(text: str) -> float | None:
    try:
        value = float(text.replace(',', ''))
    except ValueError:
        return None
    return value if value == value else None


def parse_header(lines: list[str]) -> dict:
    """The CSV's leading `#` lines: MKTIQ's version and update date, period, status, sources, licences, citation."""
    meta = {'title': None, 'version': None, 'updated': None, 'period': None, 'status': None, 'sources': [], 'licences': [], 'citation': None}
    licences: dict[str, list[str]] = {}
    for index, raw in enumerate(lines):
        text = raw.lstrip('#').strip()
        if index == 0:
            meta['title'] = text or None
        elif text.startswith('Period:'):
            meta['period'] = text.removeprefix('Period:').strip()
        elif text.startswith('Status:'):
            meta['status'] = text.removeprefix('Status:').strip()
        elif text.startswith('Source:'):
            body = text.removeprefix('Source:').strip()
            match = re.match(r'^(?P<title>.+?)\s*\((?P<period>[^()]*)\)\.\s*(?P<url>https?://\S+)$', body)
            meta['sources'].append(match.groupdict() if match else {'title': body, 'period': None, 'url': None})
        elif text.startswith('Licence:'):
            body = text.removeprefix('Licence:').strip()
            name, _, url = body.rpartition(', ')
            if not url.startswith(('https://', 'http://')):
                name, url = body, ''
            licences.setdefault(name, [])
            if url and url not in licences[name]:
                licences[name].append(url)
        elif text.startswith('Cite as:'):
            meta['citation'] = text.removeprefix('Cite as:').strip()
        elif match := re.search(r'version\s+([\w.]+),\s+updated\s+(\d{4}-\d{2}-\d{2})', text):
            meta['version'], meta['updated'] = match.group(1), match.group(2)
    meta['licences'] = [{'name': name, 'urls': urls} for name, urls in licences.items()]
    return meta


def parse(text: str) -> dict:
    """{'meta', 'rows', 'rejected'}: the header comments, the accepted rows (published values, province
    code instead of name) and the rows left out with the reason."""
    lines = text.splitlines(keepends=True)
    start = 0
    while start < len(lines) and lines[start].startswith('#'):
        start += 1
    meta = parse_header(lines[:start])
    reader = csv.reader(io.StringIO(''.join(lines[start:])))
    header = next(reader, None)
    if header is None or tuple(cell.strip() for cell in header) != COLUMNS:
        raise FormatError(f'unexpected columns: {header!r}')
    rows, rejected = [], []
    for cells in reader:
        if not any(cell.strip() for cell in cells):
            continue
        if len(cells) != len(COLUMNS):
            rejected.append((cells[0] if cells else '', f'{len(cells)} columns'))
            continue
        row = dict(zip(COLUMNS, (cell.strip() for cell in cells)))
        name, province = row['Municipality'], PROVINCES.get(row['Province or territory'])
        rate, per100k = number(row['Residential rate (% of assessed value)']), number(row['Tax per $100,000 assessed'])
        reason = (
            'no name' if not name
            else f'unknown province or territory {row["Province or territory"]!r}' if not province
            else f'unreadable tax year {row["Tax year"]!r}' if not TAX_YEAR.match(row['Tax year'])
            else 'unreadable rate' if rate is None or per100k is None
            else f'impossible rate {rate}%' if not RATE_RANGE[0] <= rate <= RATE_RANGE[1]
            else f'tax per $100,000 ({per100k}) does not match the rate ({rate}%)' if abs(per100k / 1000 - rate) > RATE_TOLERANCE
            else None
        )
        if reason:
            rejected.append((name, reason))
            continue
        url = row['Source URL'] if row['Source URL'].startswith(('https://', 'http://')) else None
        rows.append({'name': name, 'province': province, 'year': row['Tax year'], 'rate': compact(rate), 'per100k': compact(per100k),
                     'scope': row['What the rate covers'], 'publisher': row['Published by'] or None, 'url': url})
    return {'meta': meta, 'rows': rows, 'rejected': rejected}


# ---------------------------------------------------------------- Validation

def newest_year(years) -> int | None:
    found = [int(str(year)[:4]) for year in years if str(year)[:4].isdigit()]
    return max(found) if found else None


def validate(parsed: dict, previous: dict | None) -> tuple[list[str], list[str]]:
    errors, warnings = [], []
    rows, rejected = parsed['rows'], parsed['rejected']
    total = len(rows) + len(rejected)
    if len(rows) < MIN_ROWS:
        errors.append(f'{len(rows)} municipalities, expected at least {MIN_ROWS}')
    before = ((previous or {}).get('coverage') or {})
    if before.get('municipalities') and len(rows) < MIN_SHARE_OF_PREVIOUS * before['municipalities']:
        errors.append(f'{len(rows)} municipalities, fewer than {MIN_SHARE_OF_PREVIOUS:.0%} of the previous release ({before["municipalities"]})')
    old, new = newest_year(before.get('taxYears') or []), newest_year(row['year'] for row in rows)
    if old and new and new < old:
        errors.append(f'newest tax year {new} is older than the previous release ({old})')
    if rejected:
        examples = '; '.join(f'{name or "?"}: {reason}' for name, reason in rejected[:5])
        if len(rejected) > MAX_REJECTED_SHARE * total:
            errors.append(f'{len(rejected)} of {total} rows rejected ({examples})')
        else:
            warnings.append(f'{len(rejected)} of {total} rows left out ({examples})')
    seen: set[tuple[str, str]] = set()
    for row in rows:  # never one of two rates picked for a municipality
        key = (row['province'], row['name'])
        if key in seen:
            errors.append(f'{row["name"]} ({row["province"]}) is listed twice')
        seen.add(key)
    unknown = sorted({row['scope'] for row in rows} - set(SCOPES))
    if unknown:
        warnings.append(f'new rate scopes, published without a description: {", ".join(unknown)}')
    return errors, warnings


# ---------------------------------------------------------------- Publishing

def publish(parsed: dict, warnings: list[str], upstream: dict, previous: dict | None, out_dir: Path, now=None) -> str:
    db = sqlite3.connect(':memory:')
    db.execute('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
    release = start_release(db, out_dir, force=True, keep_versions=KEEP_VERSIONS, now=now)
    provinces: dict[str, list] = {}
    for row in sorted(parsed['rows'], key=lambda r: (r['province'], name_key(r['name']), r['name'])):
        provinces.setdefault(row['province'], []).append({k: v for k, v in row.items() if k != 'province'})
    write_json(release.staging / 'rates.json', {'provinces': provinces})

    files, size, digest = 0, 0, hashlib.sha256()
    for path in sorted(p for p in release.staging.rglob('*') if p.is_file()):
        data = path.read_bytes()
        files, size = files + 1, size + len(data)
        digest.update(f'{path.relative_to(release.staging).as_posix()}\0{hashlib.sha256(data).hexdigest()}\n'.encode())

    meta, version = parsed['meta'], release.version
    scopes = {scope: SCOPES.get(scope) for scope in sorted({row['scope'] for row in parsed['rows']})}
    manifest = {
        'version': version, 'generated': release.generated, 'dataset': NAME, 'title': TITLE, 'currency': 'CAD',
        'source': {'name': PUBLISHER, 'title': meta['title'] or TITLE, 'url': PAGE_URL, 'file': CSV_URL, 'version': meta['version'],
                   'updated': meta['updated'], 'period': meta['period'], 'status': meta['status']},
        'licences': meta['licences'],
        'sources': meta['sources'],
        'attribution': f'Property tax rates: {PUBLISHER}, “{meta["title"] or TITLE}”'
                       + (f' (version {meta["version"]}, updated {meta["updated"]})' if meta['version'] else '')
                       + ', copied from each municipality’s or province’s published rates.',
        'citation': meta['citation'],
        'paths': {'rates': f'v/{version}/rates.json'},
        'scopes': scopes,
        'assessment': ASSESSMENT,
        'coverage': {'municipalities': len(parsed['rows']), 'provinces': {code: len(rows) for code, rows in sorted(provinces.items())},
                     'taxYears': sorted({row['year'] for row in parsed['rows']})},
        'definition': definition(),
        'upstream': upstream,
        'release': {'files': files, 'bytes': size, 'sha256': digest.hexdigest()},
        'validation': {'warnings': warnings, 'rejected': len(parsed['rejected'])},
        'status': {'outcome': 'published', 'previousVersion': (previous or {}).get('version'), 'succeeded': release.generated},
    }
    return release.finish(manifest)


# ---------------------------------------------------------------- Update

def source_fetcher(previous=None, logger=log) -> Fetcher:
    """Allowed: MKTIQ's research data files and, when `previous` is a URL, the live manifest."""
    live = (str(previous).rstrip('/'),) if previous and str(previous).startswith(('https://', 'http://')) else ()
    return Fetcher(ALLOWED + live, log=logger)


def changes(prior: dict | None, current: dict) -> list[str]:
    """Why the published version is out of date ([] when it is not): nothing published yet, the definition
    changed, or the CSV has a new fingerprint (`current`, from a HEAD request)."""
    if not prior:
        return ['nothing published yet']
    if prior.get('definition') != definition():
        return ['its definition changed']
    return [] if same_release(current, prior.get('upstream')) else ['new source file']


def check(*, data_dir: Path = DATA_DIR, out_dir: Path | None = None, previous=None, fetcher: Fetcher | None = None, logger=log) -> dict:
    """Whether a new import is needed, from one HEAD request: `changed` is True, False, or None when the
    check itself failed (`error`)."""
    fetcher = fetcher or source_fetcher(previous, logger)
    result = {'dataset': NAME, 'checked': utc_now(), 'changed': None, 'reasons': [], 'version': None, 'error': None}
    try:
        prior = load_previous(previous, out_dir or data_dir / 'public', fetcher)
        result['version'] = prior and prior['version']
        result['reasons'] = changes(prior, fetcher.head(CSV_URL))
        result['changed'] = bool(result['reasons'])
    except (FetchError, OSError, ValueError) as error:
        result['error'] = f'{type(error).__name__}: {error}'
    return result


def update(*, data_dir: Path = DATA_DIR, out_dir: Path | None = None, previous=None, force=False, fetcher: Fetcher | None = None,
           keep_work=False, now=None, logger=log) -> dict:
    """Checks, downloads, validates and publishes. Returns a result for update.py's status file: outcome
    `unchanged`, `published` or `failed` (the previous release stays in place)."""
    out_dir = out_dir or data_dir / 'public'
    fetcher = fetcher or source_fetcher(previous, logger)
    path = data_dir / 'work' / 'rates.csv'
    started = time.monotonic()
    result = {'dataset': NAME, 'checked': utc_now(), 'outcome': 'failed', 'version': None, 'previousVersion': None, 'error': None, 'warnings': []}
    try:
        prior = load_previous(previous, out_dir, fetcher)
        result['previousVersion'] = prior and prior['version']
        reasons = changes(prior, fetcher.head(CSV_URL))
        if not force and not reasons:
            result.update(outcome='unchanged', version=prior['version'])
            logger(f'{NAME}: unchanged since version {prior["version"]}')
            return result
        logger(f'{NAME}: importing ({"; ".join(reasons) or "forced"}); downloading {CSV_URL}')
        upstream = fetcher.download(CSV_URL, path, limit=MAX_FILE_BYTES)
        parsed = parse(path.read_text(encoding='utf-8-sig'))
        errors, warnings = validate(parsed, prior)
        result['warnings'] = warnings
        for warning in warnings:
            logger(f'{NAME}: warning: {warning}')
        if errors:
            raise ValidationError('; '.join(errors))
        version = publish(parsed, warnings, upstream, prior, out_dir, now=now)
        manifest = json.loads((out_dir / 'manifest.json').read_text(encoding='utf-8'))
        result.update(outcome='published', version=version, release=manifest['release'], coverage=manifest['coverage'])
        logger(f'{NAME}: published version {version} ({manifest["coverage"]["municipalities"]} municipalities)')
    except (FetchError, FormatError, ValidationError, sqlite3.Error, OSError, ValueError, KeyError, UnicodeDecodeError) as error:
        result['error'] = f'{type(error).__name__}: {error}'
        logger(f'{NAME}: failed: {result["error"]} (the published version is unchanged)')
    finally:
        if not keep_work:
            path.unlink(missing_ok=True)
        result['seconds'] = round(time.monotonic() - started, 1)
    return result


# ---------------------------------------------------------------- Lookup and CLI

def lookup(out_dir: Path, province: str, name: str) -> list[dict]:
    """Published rates of the municipalities with this name in the province (code or abbreviation), as the app matches them."""
    manifest = json.loads((out_dir / 'manifest.json').read_text(encoding='utf-8'))
    rates = json.loads((out_dir / manifest['paths']['rates']).read_text(encoding='utf-8'))
    code = ABBREVIATIONS.get(province.upper(), province)
    return [row for row in rates['provinces'].get(code, []) if name_key(row['name']) == name_key(name)]


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description='MKTIQ Research municipal property tax rates: download, validate and publish (see statistics-server/README.md).')
    parser.add_argument('--data-dir', type=Path, default=DATA_DIR)
    parser.add_argument('--out', type=Path, help='published files (default: <data-dir>/public)')
    sub = parser.add_subparsers(dest='command', required=True)
    up = sub.add_parser('update', help='publish a new version when MKTIQ released a new file')
    up.add_argument('--force', action='store_true', help='rebuild even when the file is unchanged')
    up.add_argument('--previous', help='manifest to compare with: a file or the live URL (default: the local published manifest)')
    up.add_argument('--keep-work', action='store_true', help='keep the download in <data-dir>/work')
    sub.add_parser('status', help='the published version, source version and coverage')
    find = sub.add_parser('lookup', help='published rates of a municipality')
    find.add_argument('province', help='province code or abbreviation, e.g. ON or 35')
    find.add_argument('name')
    args = parser.parse_args(argv)
    out = args.out or args.data_dir / 'public'
    if args.command == 'update':
        result = update(data_dir=args.data_dir, out_dir=out, previous=args.previous, force=args.force, keep_work=args.keep_work)
        print(json.dumps(result, indent=2))
        return 0 if result['outcome'] != 'failed' else 1
    if not (out / 'manifest.json').exists():
        print('nothing published yet', file=sys.stderr)
        return 1
    if args.command == 'status':
        manifest = json.loads((out / 'manifest.json').read_text(encoding='utf-8'))
        print(json.dumps({k: manifest.get(k) for k in ('version', 'generated', 'source', 'coverage', 'release', 'validation', 'status')}, indent=2))
        return 0
    found = lookup(out, args.province, args.name)
    for row in found:
        print(f'{row["name"]}: {row["rate"]}% ({row["per100k"]} per $100,000), {row["year"]}, {row["scope"]}; {row["publisher"]} {row["url"] or ""}')
    return 0 if found else 1


if __name__ == '__main__':
    sys.exit(main())
