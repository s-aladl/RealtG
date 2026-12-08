"""Server-side steps of a deployment (statistics-server/deploy/deploy.sh sends this file over SSH and
runs it with the server's python3). Standard library only; Linux (uses flock).

    python3 - [--layout static|data] prepare  <dir> <dataset>                  # prints the live version ('' when none)
    python3 - [--layout static|data] activate <dir> <dataset> <version> [keep]  # v/<version>.partial → v/<version>, then manifest.json
    python3 - [--layout static|data] rollback <dir> <dataset> [version]         # make an earlier version live again
    python3 - [--layout static|data] versions <dir> <dataset>
    python3 - [--layout static|data] install-status <dir> <uploaded file>      # moves it to <dir>/status.json

Layouts (default static):
  static  <dir> is the folder a web server serves as the statistics URL: <dir>/<dataset>/manifest.json,
          <dir>/<dataset>/v/<version>/, <dir>/status.json, and <dir>/health.json, which this script
          rewrites after every change because no serve.py is there to answer /health.
  data    <dir> is the server's statistics-server/data folder, served by serve.py:
          <dir>/<dataset>/public/manifest.json and so on; serve.py answers /health itself.

Every command that changes something holds an exclusive lock on <dir>/.deploy.lock, so two deployments
(or a deployment and a rollback) never interleave. A version becomes live only by an atomic rename of
manifest.json (copied from v/<version>/manifest.json); readers see either the old or the new version.
"""
import json
import os
import re
import shutil
import sys
from contextlib import contextmanager
from pathlib import Path

try:
    import fcntl
except ImportError:  # Windows, where only the tests run this file: no lock
    fcntl = None

VERSION = re.compile(r'^\d{8}T\d{6}Z$')
NAME = re.compile(r'^[a-z][a-z0-9_-]*$')
#: Where a dataset's published files are, below <dir>/<dataset>, in each layout.
LAYOUTS = {'static': '', 'data': 'public'}
SERVICE = 'propertyscout-statistics'  # as serve.py's /health


def fail(message):
    print(message, file=sys.stderr)
    sys.exit(1)


@contextmanager
def locked(data_dir: Path):
    data_dir.mkdir(parents=True, exist_ok=True)
    with open(data_dir / '.deploy.lock', 'w') as handle:
        if fcntl:
            fcntl.flock(handle, fcntl.LOCK_EX)
        try:
            yield
        finally:
            if fcntl:
                fcntl.flock(handle, fcntl.LOCK_UN)


def published(data_dir: Path, dataset: str, layout: str) -> Path:
    if not NAME.match(dataset):
        fail(f'not a dataset name: {dataset!r}')
    folder = data_dir / dataset
    return folder / LAYOUTS[layout] if LAYOUTS[layout] else folder


def replace_json(path: Path, data):
    temporary = path.with_name(path.name + '.incoming')
    temporary.write_text(json.dumps(data), encoding='utf-8')
    os.replace(temporary, path)


def write_health(data_dir: Path):
    """static layout: health.json lists the live version of every dataset folder, as serve.py's /health."""
    datasets = {}
    for folder in sorted(p for p in data_dir.iterdir() if p.is_dir() and NAME.match(p.name)):
        version = live_version(folder)
        if version:
            datasets[folder.name] = version
    replace_json(data_dir / 'health.json', {'service': SERVICE, 'datasets': datasets})


def live_version(folder: Path):
    try:
        return json.loads((folder / 'manifest.json').read_text(encoding='utf-8')).get('version') or ''
    except (OSError, ValueError, AttributeError):
        return ''


def versions(folder: Path):
    base = folder / 'v'
    return sorted(p.name for p in base.iterdir() if p.is_dir() and VERSION.match(p.name)) if base.is_dir() else []


def make_live(folder: Path, version: str):
    manifest = folder / 'v' / version / 'manifest.json'
    try:
        data = json.loads(manifest.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        fail(f'{manifest} is missing or not JSON; {version} cannot be made live')
    if data.get('version') != version:
        fail(f'{manifest} names version {data.get("version")!r}, not {version!r}')
    temporary = folder / 'manifest.json.incoming'
    shutil.copyfile(manifest, temporary)
    os.replace(temporary, folder / 'manifest.json')


def prune(folder: Path, keep: int, protect):
    """Keeps the `keep` newest versions plus the protected ones; removes leftovers of interrupted uploads."""
    for leftover in (folder / 'v').glob('*.partial') if (folder / 'v').is_dir() else []:
        if leftover.name[:-len('.partial')] not in protect:
            shutil.rmtree(leftover, ignore_errors=True)
    names = versions(folder)
    for name in names[:-keep] if keep > 0 else []:
        if name not in protect:
            shutil.rmtree(folder / 'v' / name, ignore_errors=True)


def main(argv):
    layout = 'static'
    if argv[:1] == ['--layout']:
        if len(argv) < 2 or argv[1] not in LAYOUTS:
            fail(f'--layout must be one of {", ".join(LAYOUTS)}')
        layout, argv = argv[1], argv[2:]
    if len(argv) < 3:
        fail(__doc__)
    command, data_dir = argv[0], Path(argv[1])
    if command == 'install-status':
        source = Path(argv[2])
        json.loads(source.read_text(encoding='utf-8'))
        with locked(data_dir):
            os.replace(source, data_dir / 'status.json')
        return
    folder = published(data_dir, argv[2], layout)
    if command == 'prepare':
        (folder / 'v').mkdir(parents=True, exist_ok=True)
        print(live_version(folder))
    elif command == 'versions':
        live = live_version(folder)
        for name in versions(folder):
            print(name, '(live)' if name == live else '')
    elif command == 'activate':
        version = argv[3]
        keep = int(argv[4]) if len(argv) > 4 else 2
        if not VERSION.match(version):
            fail(f'not a version: {version!r}')
        with locked(data_dir):
            previous = live_version(folder)
            partial, final = folder / 'v' / f'{version}.partial', folder / 'v' / version
            if partial.is_dir():
                if final.exists():
                    shutil.rmtree(final)
                os.replace(partial, final)
            if not final.is_dir():
                fail(f'{final} was not uploaded')
            make_live(folder, version)
            prune(folder, keep, {version, previous})
            if layout == 'static':
                write_health(data_dir)
        print(previous)
    elif command == 'rollback':
        with locked(data_dir):
            live = live_version(folder)
            names = versions(folder)
            target = argv[3] if len(argv) > 3 and argv[3] else next((n for n in reversed(names) if n < live), '')
            if not target or target not in names:
                fail(f'no earlier version to roll back to (live: {live or "none"}; kept: {", ".join(names) or "none"})')
            make_live(folder, target)
            if layout == 'static':
                write_health(data_dir)
        print(f'{argv[2]}: {live or "none"} → {target}')
    else:
        fail(f'unknown command {command!r}\n{__doc__}')


if __name__ == '__main__':
    main(sys.argv[1:])
