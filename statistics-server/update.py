"""Runs the statistics imports and records what happened to each dataset. Standard library only.

    python statistics-server/update.py                       # zillow and redfin (catalog.DEFAULT)
    python statistics-server/update.py redfin --force
    python statistics-server/update.py zillow redfin --previous-base https://…/statistics --status statistics-server/data/status.json
    python statistics-server/update.py statcan acs           # the incremental imports, run where their databases are

Each dataset is imported on its own: a failure is recorded and the other datasets still publish, and a
failed dataset keeps its previously published version. With `--previous-base`, the Zillow and Redfin
imports compare the source files with the live server's manifests (so a stateless CI runner downloads
nothing when nothing changed), and the status file carries over the live status's last successes.

The status file lists, per dataset: outcome (published, unchanged, failed), version, previous
version, error, warnings, duration, release files/bytes/checksum, coverage and observation dates, and
the last success. Exit status: 0 when no dataset failed, 1 otherwise. On GitHub Actions the published
and failed dataset names are also written as step outputs (`published`, `failed`).
"""
from __future__ import annotations

import argparse
import importlib
import json
import os
import sys
import time
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parent
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))
from catalog import DATA_DIR, DATASETS, DEFAULT  # noqa: E402
from shared.markets import update as update_market  # noqa: E402
from shared.fetch import FetchError, Fetcher  # noqa: E402
from shared.publishing import log, utc_now  # noqa: E402


def read_version(path: Path):
    try:
        return json.loads(path.read_text(encoding='utf-8')).get('version')
    except (OSError, ValueError, AttributeError):
        return None


def run_incremental(name: str, force: bool) -> dict:
    """The Statistics Canada and ACS importers keep their own databases; their CLI does the work."""
    dataset = DATASETS[name]
    missing = [variable for variable in dataset.requires if not os.environ.get(variable)]
    result = {'dataset': name, 'checked': utc_now(), 'outcome': 'failed', 'version': None, 'error': None, 'warnings': []}
    before = read_version(dataset.public_dir / 'manifest.json')
    result['previousVersion'] = before
    started = time.monotonic()
    if missing and name != 'acs':  # the ACS importer also reads statistics-server/.env
        result['error'] = f'set {", ".join(missing)}'
        return result
    try:
        module = importlib.import_module(dataset.module)
        code = module.main(['update', *(['--force'] if force else [])])
    except SystemExit as stop:  # argparse errors (e.g. no API key)
        code = stop.code if isinstance(stop.code, int) else 1
    except Exception as error:  # noqa: BLE001 — one dataset's crash must not stop the others
        result['error'] = f'{type(error).__name__}: {error}'
        code = 1
    after = read_version(dataset.public_dir / 'manifest.json')
    result['version'] = after
    result['seconds'] = round(time.monotonic() - started, 1)
    if code == 0:
        result['outcome'] = 'published' if after and after != before else 'unchanged'
    elif not result['error']:
        result['error'] = f'importer exited with status {code} (see the log above)'
    return result


def run(names, force=False, previous_base=None, data_dir: Path = DATA_DIR, status_file: Path | None = None, previous_status=None) -> dict:
    sources = {}
    for name in names:
        dataset = DATASETS[name]
        log(f'== {name}: {dataset.title}')
        if dataset.kind == 'markets':
            module = importlib.import_module(dataset.module)
            previous = f'{previous_base.rstrip("/")}/{name}/manifest.json' if previous_base else None
            try:
                result = update_market(module.DATASET, module.parse_all, data_dir=data_dir / name, previous=previous, force=force,
                                       reference_dir=data_dir / 'reference')
            except Exception as error:  # noqa: BLE001
                result = {'dataset': name, 'checked': utc_now(), 'outcome': 'failed', 'error': f'{type(error).__name__}: {error}', 'warnings': []}
        else:
            result = run_incremental(name, force)
        earlier = ((previous_status or {}).get('sources') or {}).get(name) or {}
        if result['outcome'] in ('published', 'unchanged'):
            result['lastSuccess'] = result['checked']
        else:
            result['lastSuccess'] = earlier.get('lastSuccess')
        if result['outcome'] != 'published' and earlier.get('release') and 'release' not in result:
            result['release'], result['coverage'] = earlier.get('release'), earlier.get('coverage')
        sources[name] = result
    status = {'generated': utc_now(), 'sources': {**((previous_status or {}).get('sources') or {}), **sources}}
    if status_file:
        status_file.parent.mkdir(parents=True, exist_ok=True)
        status_file.write_text(json.dumps(status, indent=2), encoding='utf-8')
    return {'status': status, 'run': sources}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    parser.add_argument('datasets', nargs='*', help=f'any of {", ".join(DATASETS)} (default: {" ".join(DEFAULT)})')
    parser.add_argument('--force', action='store_true', help='rebuild even when the source files are unchanged')
    parser.add_argument('--previous-base', help='the live statistics server, e.g. https://…/statistics: compare with its manifests')
    parser.add_argument('--status', type=Path, default=DATA_DIR / 'status.json', help='status file to write (default: data/status.json)')
    args = parser.parse_args(argv)
    names = args.datasets or list(DEFAULT)
    unknown = [name for name in names if name not in DATASETS]
    if unknown:
        parser.error(f'unknown datasets: {", ".join(unknown)}')
    previous_status = None
    if args.previous_base:
        try:
            previous_status = Fetcher((args.previous_base.rstrip('/') + '/',)).json(args.previous_base.rstrip('/') + '/status.json')
        except FetchError as error:
            log(f'previous status not read: {error}')
    elif args.status.exists():
        try:
            previous_status = json.loads(args.status.read_text(encoding='utf-8'))
        except ValueError:
            previous_status = None
    outcome = run(names, args.force, args.previous_base, status_file=args.status, previous_status=previous_status)['run']
    for name, result in outcome.items():
        print(f'{name:8} {result["outcome"]:9} {result.get("version") or "-":18} {result.get("error") or ""}')
    published = [n for n, r in outcome.items() if r['outcome'] == 'published']
    failed = [n for n, r in outcome.items() if r['outcome'] == 'failed']
    if os.environ.get('GITHUB_OUTPUT'):
        with open(os.environ['GITHUB_OUTPUT'], 'a', encoding='utf-8') as out:
            out.write(f'published={" ".join(published)}\nfailed={" ".join(failed)}\n')
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
