"""Shared by the importers (statcan, acs, zillow, redfin): the SQLite `meta` table and the versioned static
JSON publish step. Standard library only.

A publish writes every file into `v/<version>.partial/`, renames it to `v/<version>/`, and only
then replaces `manifest.json`, so readers never see a half-written version. Each version folder also
holds a copy of its manifest, so an earlier version can be made current again (rollback). Older
versions beyond `keep_versions` and leftovers of interrupted runs are removed afterwards.
"""
from __future__ import annotations

import json
import os
import shutil
import sys
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path


def log(message):
    print(message, file=sys.stderr, flush=True)


def utc_now():
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def get_meta(db, key, default=None):
    row = db.execute('SELECT value FROM meta WHERE key = ?', (key,)).fetchone()
    return row[0] if row else default


def set_meta(db, key, value):
    db.execute('INSERT INTO meta VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', (key, str(value)))


def bump_data_version(db):
    """Marks the database as changed, so the next export publishes a new version."""
    set_meta(db, 'data_version', int(get_meta(db, 'data_version', 0)) + 1)


def compact(value):
    """Whole numbers as ints, so the JSON says 3 rather than 3.0."""
    return int(value) if value is not None and value == int(value) and abs(value) < 2**53 else value


def write_json(path: Path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')


def move_directory(source: Path, target: Path, attempts=5, sleep=time.sleep):
    """Renames a folder; on Windows a scanner or file watcher can briefly hold a new file open,
    so it tries again and finally copies instead."""
    for attempt in range(attempts):
        try:
            source.rename(target)
            return
        except PermissionError:
            sleep(0.5 * (attempt + 1))
    shutil.copytree(source, target)
    shutil.rmtree(source, ignore_errors=True)


@dataclass
class Release:
    """One publish in progress: write files under `staging`, then call `finish(manifest)`."""
    db: object
    out_dir: Path
    version: str
    moment: datetime
    data_version: str
    keep_versions: int

    @property
    def staging(self) -> Path:
        return self.out_dir / 'v' / f'{self.version}.partial'

    @property
    def generated(self) -> str:
        return self.moment.replace(microsecond=0).isoformat()

    def finish(self, manifest: dict) -> str:
        final = self.out_dir / 'v' / self.version
        if final.exists():
            shutil.rmtree(final)
        self.staging.mkdir(parents=True, exist_ok=True)
        # The version keeps its own manifest, so a rollback is a copy of v/<version>/manifest.json (deploy/remote.py).
        write_json(self.staging / 'manifest.json', manifest)
        move_directory(self.staging, final)
        temporary = self.out_dir / 'manifest.json.tmp'
        write_json(temporary, manifest)
        os.replace(temporary, self.out_dir / 'manifest.json')
        with self.db:
            set_meta(self.db, 'exported_data_version', self.data_version)
        folders = [p for p in (self.out_dir / 'v').iterdir() if p.is_dir()]
        for leftover in (p for p in folders if p.name.endswith('.partial')):
            shutil.rmtree(leftover, ignore_errors=True)  # from an interrupted run
        versions = sorted(p for p in folders if not p.name.endswith('.partial'))
        for old in versions[:-self.keep_versions] if self.keep_versions > 0 else []:
            shutil.rmtree(old, ignore_errors=True)
        return self.version


def start_release(db, out_dir: Path, force=False, keep_versions=2, now=None) -> Release | None:
    """A new release, or None when the database has not changed since the last publish."""
    data_version = get_meta(db, 'data_version', '0')
    if not force and get_meta(db, 'exported_data_version') == data_version and (out_dir / 'manifest.json').exists():
        return None
    moment = now or datetime.now(timezone.utc)
    release = Release(db, out_dir, moment.strftime('%Y%m%dT%H%M%SZ'), moment, data_version, keep_versions)
    shutil.rmtree(release.staging, ignore_errors=True)
    return release
