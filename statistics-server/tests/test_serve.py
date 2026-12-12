"""Tests for serve.py against a real server on a free port and small published folders."""
import contextlib
import gzip
import io
import json
import shutil
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from pathlib import Path

from serve import StatisticsServer, main


class ServeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.folder = Path(tempfile.mkdtemp())
        statcan, acs = cls.folder / 'statcan', cls.folder / 'acs'
        (statcan / 'v' / '1' / 'geo').mkdir(parents=True)
        (acs / 'v' / '2' / 'geo').mkdir(parents=True)
        (statcan / 'manifest.json').write_text('{"version":"1"}', encoding='utf-8')
        (statcan / 'v' / '1' / 'geo' / 'ca-pr-35.json').write_text('{"id":"ca-pr-35"}', encoding='utf-8')
        (statcan / 'v' / '1' / 'geo' / 'ca-ct-5550001.00.json').write_text('{"id":"ca-ct-5550001.00"}', encoding='utf-8')
        (acs / 'manifest.json').write_text(json.dumps({'version': '2', 'pad': 'x' * 4000}), encoding='utf-8')
        (acs / 'v' / '2' / 'geo' / 'us-state-48.json').write_text('{"id":"us-state-48"}', encoding='utf-8')
        (cls.folder / 'secret.json').write_text('{"secret":true}', encoding='utf-8')
        (cls.folder / 'status.json').write_text('{"sources":{"zillow":{"outcome":"unchanged"}}}', encoding='utf-8')
        cls.server = StatisticsServer(('127.0.0.1', 0), {'statcan': statcan, 'acs': acs, 'empty': cls.folder / 'missing'},
                                      status_file=cls.folder / 'status.json')
        cls.port = cls.server.server_address[1]
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        shutil.rmtree(cls.folder)

    def request(self, path, method='GET', headers=None):
        connection = HTTPConnection('127.0.0.1', self.port, timeout=5)
        connection.request(method, path, headers=headers or {})
        response = connection.getresponse()
        body = response.read()
        connection.close()
        return response, body

    def test_manifest_is_revalidated_and_versioned_files_are_immutable(self):
        response, body = self.request('/statcan/manifest.json')
        self.assertEqual(response.status, 200)
        self.assertEqual(json.loads(body), {'version': '1'})
        self.assertEqual(response.getheader('Cache-Control'), 'no-cache')
        self.assertEqual(response.getheader('Content-Type'), 'application/json; charset=utf-8')
        etag = response.getheader('ETag')
        again, body = self.request('/statcan/manifest.json', headers={'If-None-Match': etag})
        self.assertEqual((again.status, body), (304, b''))

        self.assertEqual(response.getheader('Server'), 'PropertyScoutStatistics/1')
        self.assertEqual(response.version, 11)
        response, body = self.request('/statcan/v/1/geo/ca-pr-35.json')
        self.assertEqual(json.loads(body), {'id': 'ca-pr-35'})
        self.assertIn('immutable', response.getheader('Cache-Control'))
        # Area ids with dots, percent-encoded the way the app's encodeURIComponent leaves them.
        self.assertEqual(self.request('/statcan/v/1/geo/ca-ct-5550001.00.json')[0].status, 200)
        self.assertEqual(self.request('/statcan/v/1/geo/ca%2Dpr%2D35.json')[0].status, 200)

    def test_both_datasets_and_health(self):
        response, body = self.request('/acs/v/2/geo/us-state-48.json?cache=1')
        self.assertEqual((response.status, json.loads(body)), (200, {'id': 'us-state-48'}))
        response, body = self.request('/health')
        self.assertEqual(json.loads(body), {'service': 'propertyscout-statistics', 'datasets': {'statcan': '1', 'acs': '2', 'empty': None}})
        self.assertEqual(response.getheader('Cache-Control'), 'no-store')

    def test_import_status(self):
        response, body = self.request('/status.json')
        self.assertEqual(json.loads(body), {'sources': {'zillow': {'outcome': 'unchanged'}}})
        self.assertEqual(response.getheader('Cache-Control'), 'no-cache')
        self.assertEqual(response.getheader('Access-Control-Allow-Origin'), '*')

    def test_serves_every_dataset_of_the_catalog(self):
        import serve
        self.assertEqual(sorted(serve.DATASETS), ['acs', 'mktiq', 'redfin', 'statcan', 'zillow'])

    def test_any_origin_may_read(self):
        response, _ = self.request('/acs/manifest.json', headers={'Origin': 'chrome-extension://abc'})
        self.assertEqual(response.getheader('Access-Control-Allow-Origin'), '*')
        response, _ = self.request('/acs/manifest.json', method='OPTIONS', headers={'Origin': 'https://example.com', 'Access-Control-Request-Method': 'GET'})
        self.assertEqual(response.status, 204)
        self.assertIn('GET', response.getheader('Access-Control-Allow-Methods'))

    def test_gzip_when_accepted(self):
        response, body = self.request('/acs/manifest.json', headers={'Accept-Encoding': 'gzip, deflate'})
        self.assertEqual(response.getheader('Content-Encoding'), 'gzip')
        self.assertEqual(json.loads(gzip.decompress(body))['version'], '2')
        plain, body = self.request('/acs/manifest.json')
        self.assertIsNone(plain.getheader('Content-Encoding'))
        self.assertEqual(json.loads(body)['version'], '2')

    def test_head_sends_headers_only(self):
        response, body = self.request('/statcan/manifest.json', method='HEAD')
        self.assertEqual((response.status, body), (200, b''))
        self.assertEqual(response.getheader('Content-Length'), '15')

    def test_nothing_outside_the_published_folders(self):
        for path in ('/statcan/v/1/geo/ca-pr-99.json', '/statcan/../secret.json', '/statcan/%2e%2e/secret.json',
                     '/statcan/..%2Fsecret.json', '/statcan/v/1/geo/', '/statcan/v', '/statcan', '/other/manifest.json',
                     '/', '/statcan/.hidden.json', '/empty/manifest.json', '/statcan/v/1/geo/ca-pr-35.txt'):
            response, body = self.request(path)
            self.assertEqual(response.status, 404, path)
            self.assertEqual(json.loads(body), {'error': 'Not found.'})

    def test_read_only(self):
        for method in ('POST', 'PUT', 'DELETE'):
            response, _ = self.request('/statcan/manifest.json', method=method)
            self.assertEqual(response.status, 405, method)
            self.assertEqual(response.getheader('Allow'), 'GET, HEAD, OPTIONS')

    def test_refuses_a_port_in_use(self):
        with contextlib.redirect_stderr(io.StringIO()) as stderr:
            self.assertEqual(main(['--port', str(self.port)]), 1)
        self.assertIn('not available', stderr.getvalue())


if __name__ == '__main__':
    unittest.main()
