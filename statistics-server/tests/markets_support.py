"""A stand-in for the network in the market import tests: serves fixed files (real excerpts from
market_fixtures.py) by URL with ETags, answers HEAD and conditional GET, and can fail on purpose."""
from __future__ import annotations

import dataclasses
import hashlib
import io
import json
from datetime import datetime, timezone
from urllib.error import HTTPError, URLError

from shared.markets import update
from shared.fetch import Fetcher
from tests.market_fixtures import COUNTIES, ZCTA_COUNTY
from shared.usgeo import COUNTY_LIST_URL, ZCTA_COUNTY_URL


class Response(io.BytesIO):
    def __init__(self, body: bytes, headers: dict):
        super().__init__(body)
        self.headers = headers


class FakeWeb:
    """`opener` for shared.fetch.Fetcher. `files` maps a URL to its text; `etags` override the ETag;
    `failures` maps a URL to errors raised by its next requests; `short` URLs send less than they announce."""

    def __init__(self, files: dict[str, str]):
        self.files = {COUNTY_LIST_URL: COUNTIES, ZCTA_COUNTY_URL: ZCTA_COUNTY, **files}
        self.etags: dict[str, str] = {}
        self.failures: dict[str, list] = {}
        self.short: set[str] = set()
        self.requests: list[tuple[str, str]] = []

    def etag(self, url):
        return self.etags.get(url, '"' + hashlib.sha1(self.files[url].encode('utf-8')).hexdigest()[:16] + '"')

    def __call__(self, request, timeout=None):
        url, method = request.full_url, request.get_method()
        self.requests.append((method, url))
        queued = self.failures.get(url)
        if queued:
            error = queued.pop(0)
            raise error(url) if callable(error) else error
        if url not in self.files:
            raise HTTPError(url, 404, 'Not Found', {}, io.BytesIO(b''))
        body = self.files[url].encode('utf-8')
        etag = self.etag(url)
        if request.get_header('If-none-match') == etag:
            raise HTTPError(url, 304, 'Not Modified', {}, io.BytesIO(b''))
        headers = {'ETag': etag, 'Last-Modified': 'Tue, 17 Nov 2026 10:00:00 GMT',
                   'Content-Length': str(len(body) + (100 if url in self.short else 0))}
        return Response(b'' if method == 'HEAD' else body, headers)

    def gets(self, url=None):
        return [u for m, u in self.requests if m == 'GET' and (url is None or u == url)]


def unavailable(url):
    return HTTPError(url, 503, 'Service Unavailable', {}, io.BytesIO(b''))


def dropped(url):
    return URLError(ConnectionResetError('connection reset'))


def fetcher(web: FakeWeb, dataset, sleeps=None, previous=None) -> Fetcher:
    """The hosts shared.markets.source_fetcher allows (so tests catch a host it forgets), over `web`."""
    from shared.markets import source_fetcher
    allowed = source_fetcher(dataset, previous).allowed
    return Fetcher(allowed, opener=web, sleep=(sleeps.append if sleeps is not None else lambda s: None), pause=0)


def subset(dataset, tables, **changes):
    """The dataset with only these tables (minimum area counts of 1), as the fixtures are excerpts."""
    files = tuple(dataclasses.replace(f, min_areas=1) for f in dataset.files if f.table in tables)
    return dataclasses.replace(dataset, files=files, **changes)


def moment(day=7, hour=12):
    return datetime(2026, 12, day, hour, 0, 0, tzinfo=timezone.utc)


def run(dataset, parse_all, web, root, *, now=None, previous=None, force=False, keep_work=False):
    messages = []
    result = update(dataset, parse_all, data_dir=root / dataset.name, previous=previous, force=force, fetcher=fetcher(web, dataset, previous=previous),
                    reference_dir=root / 'reference', keep_work=keep_work, now=now or moment(), logger=messages.append)
    result['log'] = messages
    return result


def published(root, dataset_name):
    out = root / dataset_name / 'public'
    manifest = json.loads((out / 'manifest.json').read_text(encoding='utf-8'))

    def read(kind, key):
        path = out / manifest['paths'][kind].replace({'geography': '{id}', 'zips': '{zip3}', 'cities': '{state}'}[kind], key)
        return json.loads(path.read_text(encoding='utf-8')) if path.exists() else None
    return manifest, read
