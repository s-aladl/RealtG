"""Downloads for the bulk-file imports: file fingerprints from HTTP headers, streamed downloads with a
size limit and a completeness check, JSON reads of earlier manifests, and polite retries.
Standard library only.

Only hosts listed in `allowed` are contacted, so a changed link in a source's configuration cannot send
requests elsewhere.
"""
from __future__ import annotations

import hashlib
import json
import time
from http.client import HTTPException
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

USER_AGENT = 'PropertyScout-statistics-import/1.0'


class FetchError(RuntimeError):
    """A file could not be fetched (after retries), or was not what the server announced."""


def fingerprint(headers) -> dict:
    """What identifies one release of an upstream file: its ETag, Last-Modified time and size."""
    size = headers.get('Content-Length')
    return {'etag': (headers.get('ETag') or '').strip() or None, 'lastModified': headers.get('Last-Modified'),
            'bytes': int(size) if size and size.isdigit() else None}


def same_release(a: dict | None, b: dict | None) -> bool:
    """Two fingerprints name the same release when their ETags match, or, without ETags, their
    modification time and size do. Unknown fingerprints never match."""
    if not a or not b:
        return False
    if a.get('etag') and b.get('etag'):
        return a['etag'] == b['etag']
    return bool(a.get('lastModified')) and a.get('lastModified') == b.get('lastModified') and a.get('bytes') == b.get('bytes')


class Fetcher:
    """One request at a time, with a pause between requests; retries timeouts, dropped connections,
    429 and 5xx responses after `retry_delays` seconds; never follows a URL outside `allowed`."""

    def __init__(self, allowed: tuple[str, ...], opener=urlopen, sleep=time.sleep, retry_delays=(10, 60, 180),
                 timeout=120, pause=1.0, log=None):
        self.allowed, self.opener, self.sleep, self.retry_delays = allowed, opener, sleep, retry_delays
        self.timeout, self.pause, self.log = timeout, pause, log or (lambda message: None)
        self._last = 0.0

    def _check(self, url):
        if not any(url.startswith(prefix) for prefix in self.allowed):
            raise FetchError(f'not an allowed download host: {url}')

    def _attempts(self, url, method='GET', headers=None):
        """Yields (response | None, retry callback) until a request succeeds; raises FetchError at the end."""
        self._check(url)
        delays = (*self.retry_delays, None)
        for attempt, delay in enumerate(delays):
            wait = self._last + self.pause - time.monotonic()
            if wait > 0:
                self.sleep(wait)
            try:
                response = self.opener(Request(url, method=method, headers={'User-Agent': USER_AGENT, **(headers or {})}), timeout=self.timeout)
                self._last = time.monotonic()
                return response
            except HTTPError as error:
                self._last = time.monotonic()
                code = error.code
                error.close()
                if code in (304, 404):
                    raise
                if (code == 429 or code >= 500) and delay is not None:
                    self.log(f'  HTTP {code} from {url}; trying again in {delay} s')
                    self.sleep(delay)
                    continue
                raise FetchError(f'HTTP {code} from {url}') from None
            except (URLError, TimeoutError, ConnectionError, OSError) as error:
                self._last = time.monotonic()
                if delay is not None:
                    self.log(f'  {url}: {getattr(error, "reason", error)}; trying again in {delay} s')
                    self.sleep(delay)
                    continue
                raise FetchError(f'{url}: {getattr(error, "reason", error)}') from None
        raise FetchError('unreachable')  # pragma: no cover

    def head(self, url) -> dict:
        """The fingerprint of the file's current release."""
        try:
            with self._attempts(url, 'HEAD') as response:
                return fingerprint(response.headers)
        except HTTPError as error:
            raise FetchError(f'HTTP {error.code} from {url}') from None

    def download(self, url, destination: Path, limit: int, etag: str | None = None) -> dict | None:
        """Streams the file to `destination` and returns its fingerprint with `sha256`. With `etag`, a 304
        answer (unchanged) returns None and leaves `destination` as it is. A transfer shorter than the
        announced Content-Length, or longer than `limit` bytes, fails rather than keeping a partial file."""
        partial = destination.with_name(destination.name + '.partial')
        destination.parent.mkdir(parents=True, exist_ok=True)
        for attempt, delay in enumerate((*self.retry_delays, None)):
            try:
                try:
                    response = self._attempts(url, headers={'If-None-Match': etag} if etag else None)
                except HTTPError as error:
                    if error.code == 304:
                        return None
                    raise FetchError(f'HTTP {error.code} from {url}') from None
                with response, open(partial, 'wb') as out:
                    meta = fingerprint(response.headers)
                    digest, size = hashlib.sha256(), 0
                    while chunk := response.read(2**20):
                        size += len(chunk)
                        if size > limit:
                            raise FetchError(f'{url} is larger than {limit // 2**20} MB')
                        digest.update(chunk)
                        out.write(chunk)
                if meta['bytes'] is not None and size != meta['bytes']:
                    raise ConnectionError(f'received {size} of {meta["bytes"]} bytes')
                partial.replace(destination)
                return {**meta, 'bytes': size, 'sha256': digest.hexdigest()}
            except (ConnectionError, TimeoutError, URLError, OSError, HTTPException) as error:
                partial.unlink(missing_ok=True)
                if delay is None:
                    raise FetchError(f'{url}: {error}') from None
                self.log(f'  {url}: {error}; downloading again in {delay} s')
                self.sleep(delay)
            except FetchError:
                partial.unlink(missing_ok=True)
                raise
        raise FetchError('unreachable')  # pragma: no cover

    def json(self, url, limit=32 * 2**20):
        """A JSON document, or None when the server answers 404 (e.g. nothing published yet)."""
        try:
            with self._attempts(url) as response:
                body = response.read(limit + 1)
        except HTTPError as error:
            if error.code == 404:
                return None
            raise FetchError(f'HTTP {error.code} from {url}') from None
        if len(body) > limit:
            raise FetchError(f'{url} answered more than {limit // 2**20} MB')
        try:
            return json.loads(body)
        except ValueError:
            raise FetchError(f'{url} did not answer JSON') from None
