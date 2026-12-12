"""PropertyScout statistics server: serves the published Statistics Canada, U.S. Census Bureau ACS,
Zillow Research, Redfin Data Center and MKTIQ Research files over read-only HTTP.

    python statistics-server/serve.py                      # http://127.0.0.1:8788; also npm run stats
    python statistics-server/serve.py --host 0.0.0.0 --port 8788

Data routes support GET and HEAD; OPTIONS provides CORS preflight responses:

    /health                 {"service": "propertyscout-statistics", "datasets": {"statcan": "<version>" | null, "acs": …}}
    /status.json            data/status.json: the last import of each dataset (update.py)
    /<dataset>/<path>.json  data/<dataset>/public/<path>.json for each dataset in catalog.py
                            (statcan, acs, zillow, redfin, mktiq)

`manifest.json` is sent with `Cache-Control: no-cache` and an ETag (revalidated, usually a 304);
files under `v/<version>/` never change and are cached as immutable. Responses are gzipped when
the client accepts it. The data is published for anyone to read (each manifest names its licence and
attribution), so every origin may read it (`--allow-origin`). Standard library only.

In production a plain web server (nginx, a CDN or object storage) can serve the same folders with
the same headers instead; see README.md.
"""
from __future__ import annotations

import argparse
import gzip
import json
import os
import re
import sys
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))
from catalog import DATA_DIR, DATASETS as CATALOG  # noqa: E402

DATASETS = {name: dataset.public_dir for name, dataset in CATALOG.items()}
STATUS_FILE = DATA_DIR / 'status.json'
SERVICE = 'propertyscout-statistics'
SEGMENT = re.compile(r'^[A-Za-z0-9][A-Za-z0-9._-]*$')
GZIP_MIN_BYTES = 1024


class StatisticsServer(ThreadingHTTPServer):
    daemon_threads = True
    # On Windows SO_REUSEADDR lets a second server bind a port that is already in use, so a stale
    # server would keep answering. Fail instead.
    allow_reuse_address = sys.platform != 'win32'

    def __init__(self, address, datasets: dict[str, Path], allow_origin: str = '*', verbose: bool = False, status_file: Path | None = None):
        self.datasets = {name: Path(folder).resolve() for name, folder in datasets.items()}
        self.status_file = Path(status_file).resolve() if status_file else None
        self.allow_origin = allow_origin
        self.verbose = verbose
        super().__init__(address, Handler)


class Handler(BaseHTTPRequestHandler):
    server: StatisticsServer
    # Keep-alive: every response has a Content-Length (or no body), so connections can be reused.
    protocol_version = 'HTTP/1.1'

    def version_string(self):
        return 'PropertyScoutStatistics/1'

    def do_GET(self):
        self.respond(head=False)

    def do_HEAD(self):
        self.respond(head=True)

    def do_OPTIONS(self):
        self.send_response(HTTPStatus.NO_CONTENT)
        self.common_headers()
        self.send_header('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Accept, If-None-Match')
        self.send_header('Access-Control-Max-Age', '86400')
        self.send_header('Content-Length', '0')
        self.end_headers()

    def do_POST(self):
        self.not_allowed()

    do_PUT = do_PATCH = do_DELETE = do_POST

    def respond(self, head: bool):
        parts = [unquote(part) for part in urlsplit(self.path).path.split('/') if part]
        if parts == ['health']:
            versions = {name: self.manifest_version(folder) for name, folder in self.server.datasets.items()}
            return self.send_json(HTTPStatus.OK, {'service': SERVICE, 'datasets': versions}, 'no-store', head)
        status = parts == ['status.json'] and self.server.status_file is not None and self.server.status_file.is_file()
        file = self.server.status_file if status else self.resolve(parts)
        if file is None:
            return self.send_json(HTTPStatus.NOT_FOUND, {'error': 'Not found.'}, 'no-store', head)

        stat = file.stat()
        etag = f'"{stat.st_mtime_ns:x}-{stat.st_size:x}"'
        manifest = status or (file.name == 'manifest.json' and len(parts) == 2)
        cache = 'no-cache' if manifest else 'public, max-age=31536000, immutable'
        if etag in [tag.strip() for tag in self.headers.get('If-None-Match', '').split(',')]:
            self.send_response(HTTPStatus.NOT_MODIFIED)
            self.common_headers()
            self.send_header('ETag', etag)
            self.send_header('Cache-Control', cache)
            self.end_headers()
            return
        self.send_body(HTTPStatus.OK, file.read_bytes(), cache, head, etag)

    def resolve(self, parts: list[str]) -> Path | None:
        """The published file for `/<dataset>/<path>.json`, or None. Only plain names (no `..`,
        hidden files or separators) and only files inside the dataset's folder."""
        if len(parts) < 2 or parts[0] not in self.server.datasets or not parts[-1].endswith('.json'):
            return None
        if not all(SEGMENT.match(part) and part not in ('.', '..') for part in parts[1:]):
            return None
        root = self.server.datasets[parts[0]]
        file = root.joinpath(*parts[1:])
        try:
            resolved = file.resolve(strict=True)
        except (OSError, RuntimeError):
            return None
        return resolved if resolved.is_file() and resolved.is_relative_to(root) else None

    @staticmethod
    def manifest_version(folder: Path) -> str | None:
        try:
            return json.loads((folder / 'manifest.json').read_text(encoding='utf-8')).get('version')
        except (OSError, ValueError, AttributeError):
            return None

    def send_json(self, status, body, cache, head):
        self.send_body(status, json.dumps(body, separators=(',', ':')).encode('utf-8'), cache, head)

    def send_body(self, status, body: bytes, cache: str, head: bool, etag: str | None = None):
        gzipped = len(body) >= GZIP_MIN_BYTES and 'gzip' in self.headers.get('Accept-Encoding', '')
        if gzipped:
            body = gzip.compress(body, compresslevel=6, mtime=0)
        self.send_response(status)
        self.common_headers()
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', cache)
        self.send_header('Vary', 'Accept-Encoding')
        if gzipped:
            self.send_header('Content-Encoding', 'gzip')
        if etag:
            self.send_header('ETag', etag)
        self.end_headers()
        if not head:
            self.wfile.write(body)

    def not_allowed(self):
        body = b'{"error":"Method not allowed."}'
        self.send_response(HTTPStatus.METHOD_NOT_ALLOWED)
        self.common_headers()
        self.send_header('Allow', 'GET, HEAD, OPTIONS')
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def common_headers(self):
        self.send_header('Access-Control-Allow-Origin', self.server.allow_origin)
        self.send_header('Access-Control-Expose-Headers', 'ETag')
        self.send_header('X-Content-Type-Options', 'nosniff')

    def log_message(self, format, *args):  # noqa: A002 (BaseHTTPRequestHandler's signature)
        if self.server.verbose:
            super().log_message(format, *args)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    parser.add_argument('--host', default=os.environ.get('STATISTICS_HOST', '127.0.0.1'), help='default 127.0.0.1 (STATISTICS_HOST); 0.0.0.0 to accept other machines')
    parser.add_argument('--port', type=int, default=int(os.environ.get('STATISTICS_PORT', '8788')), help='default 8788 (STATISTICS_PORT)')
    parser.add_argument('--allow-origin', default=os.environ.get('STATISTICS_ALLOW_ORIGIN', '*'), help='Access-Control-Allow-Origin (default *: the data is public)')
    for name, folder in DATASETS.items():
        parser.add_argument(f'--{name}-dir', type=Path, default=Path(os.environ.get(f'{name.upper()}_PUBLIC_DIR', folder)),
                            help=f'published {name} files ({name.upper()}_PUBLIC_DIR)')
    parser.add_argument('--status-file', type=Path, default=Path(os.environ.get('STATISTICS_STATUS_FILE', STATUS_FILE)),
                        help='import status served at /status.json (STATISTICS_STATUS_FILE)')
    parser.add_argument('--verbose', action='store_true', help='log every request')
    args = parser.parse_args(argv)

    datasets = {name: getattr(args, f'{name}_dir') for name in DATASETS}
    try:
        server = StatisticsServer((args.host, args.port), datasets, args.allow_origin, args.verbose, args.status_file)
    except OSError as error:
        print(f'Port {args.port} is not available ({error.strerror or error}). An older statistics server is probably still running;'
              ' stop it, or choose another --port (and set VITE_STATISTICS_URL to match).', file=sys.stderr)
        return 1
    print(f'Statistics server listening on http://{"localhost" if args.host in ("127.0.0.1", "::1") else args.host}:{args.port}', flush=True)
    for name, folder in server.datasets.items():
        version = Handler.manifest_version(folder)
        print(f'  /{name}: {folder} ({"version " + version if version else "nothing published yet"})', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == '__main__':
    sys.exit(main())
