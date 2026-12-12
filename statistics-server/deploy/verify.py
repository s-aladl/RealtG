"""Checks a deployed version through the public URL: the manifest names it, and one area file of it
answers with series (for MKTIQ: its rate table answers with municipalities). Exit status 0 when it does
(used by deploy.sh, which rolls back otherwise).

    python3 statistics-server/deploy/verify.py https://…/statistics zillow 20261207T220344Z
"""
import json
import sys
import time
from urllib.error import URLError
from urllib.request import Request, urlopen

#: An area every release of the dataset publishes.
SAMPLE_AREA = {'statcan': 'ca-pr-35'}


def get(url):
    request = Request(url, headers={'User-Agent': 'PropertyScout-deploy-check/1.0', 'Cache-Control': 'no-cache', 'Accept': 'application/json'})
    with urlopen(request, timeout=60) as response:
        return json.loads(response.read())


def main(argv):
    base, dataset, version = argv[0].rstrip('/'), argv[1], argv[2]
    manifest = None
    for attempt in range(6):
        try:
            manifest = get(f'{base}/{dataset}/manifest.json')
            if manifest.get('version') == version:
                break
        except (URLError, OSError, ValueError) as error:
            print(f'{dataset}: manifest not readable yet ({error})', file=sys.stderr)
        time.sleep(5 * (attempt + 1))
    if not manifest or manifest.get('version') != version:
        print(f'{dataset}: the live manifest names {manifest and manifest.get("version")!r}, not {version!r}', file=sys.stderr)
        return 1
    if 'rates' in manifest.get('paths', {}):
        try:
            rates = get(f'{base}/{dataset}/{manifest["paths"]["rates"]}')
        except (URLError, OSError, ValueError) as error:
            print(f'{dataset}: the rate table did not answer ({error})', file=sys.stderr)
            return 1
        if not isinstance(rates, dict) or not any((rates.get('provinces') or {}).values()):
            print(f'{dataset}: the rate table lists no municipalities', file=sys.stderr)
            return 1
        print(f'{dataset}: version {version} answers at {base}/{dataset}/')
        return 0
    area = SAMPLE_AREA.get(dataset, 'us-nation')
    try:
        data = get(f'{base}/{dataset}/{manifest["paths"]["geography"].replace("{id}", area)}')
    except (URLError, OSError, ValueError, KeyError) as error:
        print(f'{dataset}: {area} did not answer ({error})', file=sys.stderr)
        return 1
    if not isinstance(data, dict) or not data.get('series'):
        print(f'{dataset}: {area} has no series', file=sys.stderr)
        return 1
    print(f'{dataset}: version {version} answers at {base}/{dataset}/')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
