"""Tests for the deployment scripts: deploy/remote.py (activate, rollback, pruning, interrupted uploads,
both server layouts, health.json),
deploy/verify.py (checked against serve.py) and deploy/summary.py, and for update.py (several datasets,
partial failures, the status file)."""
import contextlib
import importlib.util
import io
import json
import os
import shutil
import subprocess
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

import catalog
import update
from serve import StatisticsServer
from sources.acs import importer as acs
from sources.statcan import importer as statcan

DEPLOY = Path(__file__).resolve().parent.parent / 'deploy'


def load(name):
    spec = importlib.util.spec_from_file_location(f'deploy_{name}', DEPLOY / f'{name}.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


remote, verify, summary = load('remote'), load('verify'), load('summary')
A, B, C = '20261016T150000Z', '20261116T150000Z', '20261216T150000Z'


def version_folder(public: Path, version: str, partial=False):
    folder = public / 'v' / (version + ('.partial' if partial else ''))
    (folder / 'geo').mkdir(parents=True)
    (folder / 'geo' / 'us-nation.json').write_text(json.dumps({'id': 'us-nation', 'series': [{'metric': 'rent_index'}]}), encoding='utf-8')
    (folder / 'manifest.json').write_text(json.dumps({'version': version, 'paths': {'geography': f'v/{version}/geo/{{id}}.json'}}), encoding='utf-8')
    return folder


class RemoteTest(unittest.TestCase):
    """The data layout: <dir>/<dataset>/public, as serve.py serves statistics-server/data. StaticLayoutTest
    runs every test again in the static layout."""
    layout = 'data'

    def setUp(self):
        self.data = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.data, True)
        self.public = self.data / 'zillow' / 'public' if self.layout == 'data' else self.data / 'zillow'

    def call(self, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.StringIO()):
            remote.main(['--layout', self.layout, args[0], str(self.data), *args[1:]])
        return out.getvalue().strip()

    def live(self):
        return json.loads((self.public / 'manifest.json').read_text(encoding='utf-8'))['version']

    def test_first_deployment(self):
        self.assertEqual(self.call('prepare', 'zillow'), '')
        version_folder(self.public, A, partial=True)
        self.assertEqual(self.call('activate', 'zillow', A), '')
        self.assertEqual(self.live(), A)
        self.assertEqual(sorted(p.name for p in (self.public / 'v').iterdir()), [A])
        # Only the static layout has a health.json to keep current (serve.py answers /health itself).
        self.assertEqual((self.data / 'health.json').exists(), self.layout == 'static')

    def test_activate_swaps_the_manifest_and_keeps_the_previous_version(self):
        version_folder(self.public, A)
        version_folder(self.public, B)
        self.call('rollback', 'zillow', B)
        version_folder(self.public, C, partial=True)
        self.assertEqual(self.call('activate', 'zillow', C, '1'), B)
        self.assertEqual(self.live(), C)
        # keep = 1, but the version that was live stays until the next deployment (for rollbacks).
        self.assertEqual(sorted(p.name for p in (self.public / 'v').iterdir()), [B, C])
        self.assertEqual(self.call('rollback', 'zillow'), f'zillow: {C} → {B}')
        self.assertEqual(self.live(), B)

    def test_an_interrupted_upload_leaves_the_live_version(self):
        version_folder(self.public, A)
        self.call('rollback', 'zillow', A)
        version_folder(self.public, B, partial=True)  # upload broken off: never activated
        self.assertEqual(self.live(), A)
        version_folder(self.public, C, partial=True)
        self.call('activate', 'zillow', C)
        self.assertEqual(self.live(), C)
        self.assertEqual(sorted(p.name for p in (self.public / 'v').iterdir()), [A, C])  # the leftover is removed

    def test_refuses_what_cannot_be_made_live(self):
        version_folder(self.public, A)
        self.call('rollback', 'zillow', A)
        with self.assertRaises(SystemExit):
            self.call('activate', 'zillow', B)  # not uploaded
        wrong = version_folder(self.public, B, partial=True)
        (wrong / 'manifest.json').write_text(json.dumps({'version': C}), encoding='utf-8')
        with self.assertRaises(SystemExit):
            self.call('activate', 'zillow', B)
        with self.assertRaises(SystemExit):
            self.call('activate', 'zillow', '../../etc')
        with self.assertRaises(SystemExit):
            self.call('rollback', '../zillow')
        with self.assertRaises(SystemExit):
            self.call('rollback', 'zillow')  # nothing older than the live version
        with self.assertRaises(SystemExit), contextlib.redirect_stderr(io.StringIO()):
            remote.main(['--layout', 'flat', 'rollback', str(self.data), 'zillow'])
        self.assertEqual(self.live(), A)

    def test_status_file(self):
        upload = self.data / '.status-upload.json'
        upload.write_text('{"sources":{}}', encoding='utf-8')
        self.call('install-status', str(upload))
        self.assertEqual(json.loads((self.data / 'status.json').read_text(encoding='utf-8')), {'sources': {}})
        self.assertFalse(upload.exists())  # moved, so no second copy is left in a served folder
        upload.write_text('{"sources":', encoding='utf-8')
        with self.assertRaises(ValueError):
            self.call('install-status', str(upload))
        self.assertEqual(json.loads((self.data / 'status.json').read_text(encoding='utf-8')), {'sources': {}})

    @unittest.skipUnless(remote.fcntl, 'flock is Linux-only')
    def test_one_deployment_at_a_time(self):
        entered = threading.Event()
        release = threading.Event()

        def hold():
            with remote.locked(self.data):
                entered.set()
                release.wait(5)
        holder = threading.Thread(target=hold)
        holder.start()
        entered.wait(5)
        handle = open(self.data / '.deploy.lock', 'w')
        with self.assertRaises(BlockingIOError):
            remote.fcntl.flock(handle, remote.fcntl.LOCK_EX | remote.fcntl.LOCK_NB)
        release.set()
        holder.join()
        handle.close()


class StaticLayoutTest(RemoteTest):
    """The static layout: <dir>/<dataset>, served as-is by a web server, with health.json kept current."""
    layout = 'static'

    def health(self):
        return json.loads((self.data / 'health.json').read_text(encoding='utf-8'))

    def test_health_lists_every_live_dataset(self):
        acs = self.data / 'acs'  # deployed earlier, by another tool
        version_folder(acs, A)
        shutil.copyfile(acs / 'v' / A / 'manifest.json', acs / 'manifest.json')
        (self.data / 'reference').mkdir()  # a folder without a manifest is not a dataset
        version_folder(self.public, B, partial=True)
        self.call('activate', 'zillow', B)
        self.assertEqual(self.health(), {'service': 'propertyscout-statistics', 'datasets': {'acs': A, 'zillow': B}})
        version_folder(self.public, C, partial=True)
        self.call('activate', 'zillow', C)
        self.assertEqual(self.health()['datasets'], {'acs': A, 'zillow': C})
        self.call('rollback', 'zillow')
        self.assertEqual(self.health()['datasets'], {'acs': A, 'zillow': B})

    def test_is_the_default(self):
        version_folder(self.public, A, partial=True)
        with contextlib.redirect_stdout(io.StringIO()):
            remote.main(['activate', str(self.data), 'zillow', A])
        self.assertEqual(self.live(), A)
        self.assertFalse((self.data / 'zillow' / 'public').exists())


#: Stand-ins for the commands deploy/state.sh runs: the "server" is a local folder ($FAKE_HOME, the deploy
#: user's home) and the public statistics URL serves $FAKE_WEB.
FAKE_COMMANDS = {
    'ssh': '''#!/usr/bin/env bash
echo "ssh $*" >> "$FAKE_LOG"
while [ $# -gt 0 ]; do case "$1" in -p|-o) shift 2 ;; -*) shift ;; *) break ;; esac; done
shift  # user@host
cd "$FAKE_HOME" && "$@"
''',
    'rsync': '''#!/usr/bin/env bash
echo "rsync $*" >> "$FAKE_LOG"
paths=(); backup=
while [ $# -gt 0 ]; do
  case "$1" in -e) shift 2 ;; --backup) backup=1; shift ;; -*) shift ;; *) paths+=("$1"); shift ;; esac
done
on_disk() { case "$1" in *@*:*) echo "$FAKE_HOME/${1#*:}" ;; *) echo "$1" ;; esac; }
source="$(on_disk "${paths[0]}")"; target="$(on_disk "${paths[1]}")/$(basename "${paths[0]}")"
[ -f "$source" ] || { echo "rsync: $source: No such file or directory" >&2; exit 23; }
if [ -n "$backup" ] && [ -f "$target" ]; then mv "$target" "$target.previous"; fi
cp "$source" "$target"
''',
    'curl': '''#!/usr/bin/env bash
echo "curl $*" >> "$FAKE_LOG"
url=; out=
while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift 2 ;; -H) shift 2 ;; -*) shift ;; *) url="$1"; shift ;; esac; done
file="$FAKE_WEB/${url#*://*/}"
[ -f "$file" ] || exit 22
cp "$file" "$out"
''',
}


@unittest.skipUnless(os.name == 'posix' and shutil.which('bash'), 'runs the shell script (Linux and macOS, e.g. GitHub Actions)')
class StateScriptTest(unittest.TestCase):
    """deploy/state.sh, run from a copy (the real data/ folder is never touched) against FAKE_COMMANDS."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.root = self.tmp / 'statistics-server'
        (self.root / 'deploy').mkdir(parents=True)
        shutil.copyfile(DEPLOY / 'state.sh', self.root / 'deploy' / 'state.sh')
        self.home, self.web, commands = self.tmp / 'home', self.tmp / 'web', self.tmp / 'bin'
        for folder in (self.home, self.web, commands):
            folder.mkdir()
        for name, text in FAKE_COMMANDS.items():
            (commands / name).write_text(text, encoding='utf-8', newline='\n')
            (commands / name).chmod(0o755)
        self.env = {**os.environ, 'PATH': f'{commands}{os.pathsep}{os.environ.get("PATH", "")}', 'FAKE_LOG': str(self.tmp / 'log'),
                    'FAKE_HOME': str(self.home), 'FAKE_WEB': str(self.web), 'DEPLOY_HOST': 'stats.example',
                    'DEPLOY_USER': 'statsdeploy', 'PUBLIC_URL': 'https://stats.example/statistics'}
        self.env.pop('DEPLOY_STATE', None)

    def state(self, *args):
        return subprocess.run([shutil.which('bash'), str(self.root / 'deploy' / 'state.sh'), *args], env=self.env,
                              capture_output=True, text=True, timeout=60)

    def put(self, path: Path, text: str):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding='utf-8')

    def test_fetches_the_database_and_live_manifest_then_saves_keeping_the_previous_copy(self):
        self.put(self.home / 'state/acs/acs.sqlite', 'database on the server')
        self.put(self.web / 'statistics/acs/manifest.json', json.dumps({'version': A}))
        done = self.state('fetch', 'zillow', 'acs')
        self.assertEqual(done.returncode, 0, done.stderr)
        local = self.root / 'data' / 'acs'
        self.assertEqual((local / 'acs.sqlite').read_text(encoding='utf-8'), 'database on the server')
        self.assertEqual(json.loads((local / 'public/manifest.json').read_text(encoding='utf-8'))['version'], A)
        self.assertFalse((self.root / 'data' / 'zillow').exists())  # Zillow keeps no database
        (local / 'acs.sqlite').write_text('after the import', encoding='utf-8')
        done = self.state('save', 'acs')
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual((self.home / 'state/acs/acs.sqlite').read_text(encoding='utf-8'), 'after the import')
        self.assertEqual((self.home / 'state/acs/acs.sqlite.previous').read_text(encoding='utf-8'), 'database on the server')

    def test_a_missing_manifest_database_or_command(self):
        self.put(self.home / 'state/statcan/statcan.sqlite', 'database')
        done = self.state('fetch', 'statcan')  # nothing published yet: the import will publish
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn('no live manifest', done.stdout)
        self.assertFalse((self.root / 'data/statcan/public/manifest.json').exists())
        self.assertNotEqual(self.state('fetch', 'acs').returncode, 0)  # no database on the server: stop, never start empty
        self.assertFalse((self.root / 'data/acs/acs.sqlite').exists())
        self.assertEqual(self.state('move', 'acs').returncode, 2)


class VerifyTest(unittest.TestCase):
    def setUp(self):
        self.data = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.data, True)
        public = self.data / 'zillow' / 'public'
        version_folder(public, A)
        shutil.copyfile(public / 'v' / A / 'manifest.json', public / 'manifest.json')
        self.server = StatisticsServer(('127.0.0.1', 0), {'zillow': public})
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.base = f'http://127.0.0.1:{self.server.server_address[1]}'

    def test_checks_the_live_version_through_the_server(self):
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()), mock.patch.object(verify.time, 'sleep'):
            self.assertEqual(verify.main([self.base, 'zillow', A]), 0)
            self.assertEqual(verify.main([self.base, 'zillow', B]), 1)  # another version is live

    def test_a_rate_table_answers_with_municipalities(self):
        public = self.data / 'mktiq' / 'public'
        (public / 'v' / A).mkdir(parents=True)
        manifest = {'version': A, 'paths': {'rates': f'v/{A}/rates.json'}}
        (public / 'manifest.json').write_text(json.dumps(manifest), encoding='utf-8')
        (public / 'v' / A / 'rates.json').write_text(json.dumps({'provinces': {}}), encoding='utf-8')
        self.server.datasets['mktiq'] = public.resolve()
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()), mock.patch.object(verify.time, 'sleep'):
            self.assertEqual(verify.main([self.base, 'mktiq', A]), 1)  # an empty table
            (public / 'v' / A / 'rates.json').write_text(json.dumps({'provinces': {'35': [{'name': 'London'}]}}), encoding='utf-8')
            self.assertEqual(verify.main([self.base, 'mktiq', A]), 0)


class SummaryTest(unittest.TestCase):
    def test_table(self):
        path = Path(tempfile.mkdtemp()) / 'status.json'
        path.write_text(json.dumps({'sources': {
            'zillow': {'outcome': 'published', 'version': B, 'coverage': {'areas': {'zip_code': 2, 'nation': 1}, 'observations': 9,
                                                                         'firstDate': '2000-01', 'lastDate': '2026-10'},
                       'release': {'files': 3, 'bytes': 3 * 2**20}, 'lastSuccess': '2026-11-16T15:20:00+00:00', 'warnings': ['w']},
            'redfin': {'outcome': 'failed', 'error': 'FetchError: a|b', 'lastSuccess': None}}}), encoding='utf-8')
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            summary.main([str(path)])
        text = out.getvalue()
        self.assertIn(f'| zillow | published | {B} | 3 | 9 | 2000-01–2026-10 | 3 | 3 MB |', text)
        self.assertIn('| redfin | failed |', text)
        self.assertIn('FetchError: a/b', text)
        self.assertIn('- zillow: w', text)

    def test_a_rate_table(self):
        path = Path(tempfile.mkdtemp()) / 'status.json'
        path.write_text(json.dumps({'sources': {'mktiq': {'outcome': 'published', 'version': B, 'release': {'files': 1, 'bytes': 2**20},
                                                          'coverage': {'municipalities': 817, 'provinces': {'35': 63}, 'taxYears': ['2025–26', '2026']}}}}),
                        encoding='utf-8')
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            summary.main([str(path)])
        self.assertIn(f'| mktiq | published | {B} | 817 |  | 2025–26, 2026 | 1 | 1 MB |', out.getvalue())


class UpdateCommandTest(unittest.TestCase):
    def setUp(self):
        self.folder = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.folder, True)
        self.calls = []

    def fake(self, outcomes):
        def update_market(dataset, parse_all, **kwargs):
            self.calls.append((dataset.name, kwargs))
            outcome = outcomes[dataset.name]
            if isinstance(outcome, Exception):
                raise outcome
            result = {'dataset': dataset.name, 'checked': '2026-12-08T15:17:00+00:00', 'outcome': outcome, 'version': None, 'error': None, 'warnings': []}
            if outcome == 'published':
                result.update(version=C, release={'files': 1, 'bytes': 1}, coverage={'observations': 1})
            elif outcome == 'failed':
                result['error'] = 'ValidationError: market/zip: no values'
            return result
        return mock.patch.object(update, 'update_market', update_market)

    PREVIOUS = {'sources': {
        'redfin': {'outcome': 'published', 'version': B, 'lastSuccess': '2026-11-12T15:17:00+00:00', 'release': {'files': 9, 'bytes': 9}, 'coverage': {'observations': 9}},
        'statcan': {'outcome': 'unchanged', 'lastSuccess': '2026-12-01T00:00:00+00:00'},
    }}

    def test_each_dataset_on_its_own(self):
        status_file = self.folder / 'status.json'
        with self.fake({'zillow': 'published', 'redfin': 'failed'}), contextlib.redirect_stderr(io.StringIO()):
            ran = update.run(['zillow', 'redfin'], previous_base='https://example.org/statistics/', data_dir=self.folder,
                             status_file=status_file, previous_status=self.PREVIOUS)['run']
        self.assertEqual(self.calls[0][1]['previous'], 'https://example.org/statistics/zillow/manifest.json')
        self.assertEqual(self.calls[1][1]['data_dir'], self.folder / 'redfin')
        self.assertEqual(ran['zillow']['lastSuccess'], '2026-12-08T15:17:00+00:00')
        # A failure keeps the last success and the live release's details.
        self.assertEqual(ran['redfin']['lastSuccess'], '2026-11-12T15:17:00+00:00')
        self.assertEqual(ran['redfin']['release'], {'files': 9, 'bytes': 9})
        status = json.loads(status_file.read_text(encoding='utf-8'))
        self.assertEqual(sorted(status['sources']), ['redfin', 'statcan', 'zillow'])  # datasets not run are kept

    def test_a_crash_is_a_failure_of_that_dataset_only(self):
        with self.fake({'zillow': RuntimeError('boom'), 'redfin': 'unchanged'}), contextlib.redirect_stderr(io.StringIO()):
            ran = update.run(['zillow', 'redfin'], data_dir=self.folder)['run']
        self.assertEqual((ran['zillow']['outcome'], ran['zillow']['error']), ('failed', 'RuntimeError: boom'))
        self.assertEqual(ran['redfin']['outcome'], 'unchanged')

    def test_command(self):
        output = self.folder / 'github-output'
        with self.fake({'zillow': 'published', 'redfin': 'failed'}), mock.patch.dict(os.environ, {'GITHUB_OUTPUT': str(output)}), \
                contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            code = update.main(['zillow', 'redfin', '--status', str(self.folder / 'status.json')])
        self.assertEqual(code, 1)
        self.assertEqual(output.read_text(encoding='utf-8'), 'published=zillow\nfailed=redfin\n')
        self.assertEqual(update.DEFAULT, ('statcan', 'acs', 'zillow', 'redfin', 'mktiq'))  # every source, when none is named
        with self.assertRaises(SystemExit), contextlib.redirect_stderr(io.StringIO()):
            update.main(['remax'])

    def test_check_reports_changed_datasets_and_imports_nothing(self):
        output, summary, status = self.folder / 'github-output', self.folder / 'summary.md', self.folder / 'status.json'
        answers = {'zillow': {'dataset': 'zillow', 'changed': True, 'reasons': ['new source files: zhvi/zip'], 'version': B, 'error': None},
                   'redfin': {'dataset': 'redfin', 'changed': False, 'reasons': [], 'version': B, 'error': None}}
        asked = []

        def check_market(dataset, **kwargs):
            asked.append((dataset.name, kwargs['previous']))
            return answers[dataset.name]
        live_status = mock.Mock(return_value=None)  # the live server has no status.json yet
        environ = {'GITHUB_OUTPUT': str(output), 'GITHUB_STEP_SUMMARY': str(summary)}
        with mock.patch.object(update, 'check_market', check_market), mock.patch.object(update, 'update_market', side_effect=AssertionError('imported')), \
                mock.patch.object(update.Fetcher, 'json', live_status), mock.patch.object(statcan, 'changes', side_effect=OSError('WDS down')), \
                mock.patch.dict(os.environ, environ), contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(update.main(['zillow', 'redfin', '--check', '--previous-base', 'https://example.org/statistics/', '--status', str(status)]), 0)
            self.assertEqual(update.main(['--check', '--force', 'redfin', '--status', str(status)]), 0)  # every named dataset, without asking
            self.assertEqual(update.main(['--check', 'statcan', '--status', str(status)]), 1)
        live_status.assert_called_once_with('https://example.org/statistics/status.json')
        self.assertEqual(asked, [('zillow', 'https://example.org/statistics/zillow/manifest.json'),
                                 ('redfin', 'https://example.org/statistics/redfin/manifest.json')])
        self.assertEqual(output.read_text(encoding='utf-8'), 'changed=zillow\nfailed=\nchanged=redfin\nfailed=\nchanged=\nfailed=statcan\n')
        text = summary.read_text(encoding='utf-8')
        self.assertIn('| zillow | changed | 20261116T150000Z | new source files: zhvi/zip |', text)
        self.assertIn('| statcan | failed | – | OSError: WDS down |', text)
        self.assertFalse(status.exists())

    def test_check_compares_statistics_canada_and_the_acs_with_the_recorded_releases(self):
        live = {'sources': {'statcan': {'version': A, 'releases': {'18100205': ['2026-11-18T08:30', 'abc']}}}}
        asked = {}

        def statcan_changes(recorded):
            asked['statcan'] = recorded
            return ['released (or not imported yet): 18-10-0205-01']
        with mock.patch.object(statcan, 'changes', statcan_changes), mock.patch.object(acs, 'changes', return_value=[]) as acs_changes:
            results = update.check(['statcan', 'acs'], previous_base='https://example.org/statistics', previous_status=live)
        self.assertEqual(asked['statcan'], {'18100205': ['2026-11-18T08:30', 'abc']})
        self.assertEqual((results['statcan']['changed'], results['statcan']['version']), (True, A))
        acs_changes.assert_called_once_with(None)  # nothing recorded on the live server: reported as changed by changes()
        self.assertFalse(results['acs']['changed'])
        # Without the live server, the local database's releases are compared.
        with mock.patch.object(statcan, 'recorded_releases', return_value={'1': ['r', 'd']}), \
                mock.patch.object(statcan, 'changes', return_value=[]) as local_changes:
            self.assertFalse(update.check(['statcan'])['statcan']['changed'])
        local_changes.assert_called_once_with({'1': ['r', 'd']})

    def test_statistics_canada_and_the_acs_import_only_from_their_database(self):
        output, status_file = self.folder / 'github-output', self.folder / 'status.json'
        public = self.folder / 'statcan' / 'public'
        with mock.patch.object(catalog, 'DATA_DIR', self.folder), mock.patch.object(statcan, 'main', side_effect=AssertionError('imported')), \
                contextlib.redirect_stderr(io.StringIO()):
            ran = update.run(['statcan'])['run']['statcan']
        self.assertEqual(ran['outcome'], 'failed')  # never an import from scratch
        self.assertIn('deploy/state.sh fetch statcan', ran['error'])

        public.mkdir(parents=True)
        (self.folder / 'statcan' / 'statcan.sqlite').write_bytes(b'')
        (public / 'manifest.json').write_text(json.dumps({'version': A}), encoding='utf-8')  # the live manifest (state.sh fetch)

        def partly_failed(argv):
            (public / 'manifest.json').write_text(json.dumps({'version': B}), encoding='utf-8')  # the tables that worked
            return 1  # another table failed
        releases = {'18100205': ['2026-11-18T08:30', 'abc']}
        with mock.patch.object(catalog, 'DATA_DIR', self.folder), mock.patch.object(statcan, 'main', partly_failed), \
                mock.patch.object(statcan, 'recorded_releases', return_value=releases), mock.patch.dict(os.environ, {'GITHUB_OUTPUT': str(output)}), \
                contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(update.main(['statcan', '--status', str(status_file)]), 1)
        # Deployed although a table failed; the next check retries the failed one (not in the recorded releases).
        self.assertEqual(output.read_text(encoding='utf-8'), 'published=statcan\nfailed=statcan\n')
        recorded = json.loads(status_file.read_text(encoding='utf-8'))['sources']['statcan']
        self.assertEqual({k: recorded[k] for k in ('outcome', 'version', 'previousVersion', 'releases')},
                         {'outcome': 'failed', 'version': B, 'previousVersion': A, 'releases': releases})


if __name__ == '__main__':
    unittest.main()
