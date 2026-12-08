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
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

import update
from serve import StatisticsServer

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
            code = update.main(['--status', str(self.folder / 'status.json')])
        self.assertEqual(code, 1)
        self.assertEqual(output.read_text(encoding='utf-8'), 'published=zillow\nfailed=redfin\n')
        with self.assertRaises(SystemExit), contextlib.redirect_stderr(io.StringIO()):
            update.main(['remax'])


if __name__ == '__main__':
    unittest.main()
