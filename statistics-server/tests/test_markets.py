"""Tests for the shared Zillow and Redfin machinery (shared/fetch.py, shared/markets.py) and shared/usgeo.py: downloads,
change detection, staging, validation, publishing and the reference files. End-to-end runs use the Zillow
importer on real excerpts (market_fixtures.py)."""
import json
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path
from unittest import mock

from shared import markets
from shared.markets import Context, Metric, References, Staging, ValidationError, compact_values, coverage, validate
from shared.fetch import FetchError, Fetcher, fingerprint, same_release
from tests.market_fixtures import COUNTIES, Z_CITY_ZHVI, ZCTA_COUNTY
from tests.markets_support import FakeWeb, dropped, fetcher, moment, published, run, subset, unavailable
from shared.usgeo import Counties, city_slug, state_fips, zcta_counties
from sources.zillow import importer as zillow
from sources.zillow.datasets import DATASET as ZILLOW

TABLES = ('zhvi/metro', 'zhvf/metro', 'zhvi/state', 'zhvi/county', 'zhvi/city', 'zori/zip', 'zhvf/zip')
DATASET = subset(ZILLOW, TABLES)
URL = {f.table: f.url for f in DATASET.files}


def zillow_web():
    from tests import market_fixtures as fx
    return FakeWeb({URL['zhvi/metro']: fx.Z_METRO_ZHVI, URL['zhvf/metro']: fx.Z_METRO_ZHVF, URL['zhvi/state']: fx.Z_STATE_ZHVI,
                    URL['zhvi/county']: fx.Z_COUNTY_ZHVI, URL['zhvi/city']: fx.Z_CITY_ZHVI, URL['zori/zip']: fx.Z_ZIP_ZORI,
                    URL['zhvf/zip']: fx.Z_ZIP_ZHVF})


# Excerpts are small, so one unmatched region or impossible value is a large share of them: the Zillow
# excerpt leaves two of seven cities unmatched on purpose (Mount Morris and Mt Morris, MI, both in Genesee
# County), and Redfin's has a city with 100.07% of homes sold above list price.
lenient = mock.patch.multiple(markets, MAX_UNMATCHED_SHARE=0.5, MAX_INVALID_SHARE=0.1)


class FetchTest(unittest.TestCase):
    ALLOWED = ('https://files.zillowstatic.com/',)
    URL = 'https://files.zillowstatic.com/research/public_csvs/zhvi/State_zhvi.csv'

    def setUp(self):
        self.folder = Path(tempfile.mkdtemp())
        self.web = FakeWeb({self.URL: 'RegionID,RegionName\n54,Texas\n'})
        self.sleeps = []
        self.fetcher = Fetcher(self.ALLOWED, opener=self.web, sleep=self.sleeps.append, pause=0)

    def test_fingerprints_compare_etags_then_date_and_size(self):
        self.assertTrue(same_release({'etag': '"a"', 'lastModified': 'x'}, {'etag': '"a"', 'lastModified': 'y'}))
        self.assertFalse(same_release({'etag': '"a"'}, {'etag': '"b"'}))
        self.assertTrue(same_release({'etag': None, 'lastModified': 'Mon', 'bytes': 5}, {'etag': None, 'lastModified': 'Mon', 'bytes': 5}))
        self.assertFalse(same_release({'etag': None, 'lastModified': 'Mon', 'bytes': 5}, {'etag': None, 'lastModified': 'Mon', 'bytes': 6}))
        self.assertFalse(same_release({'etag': None, 'lastModified': None, 'bytes': 5}, {'etag': None, 'lastModified': None, 'bytes': 5}))
        self.assertFalse(same_release(None, {'etag': '"a"'}))
        self.assertEqual(fingerprint({'ETag': '"a"', 'Content-Length': '12'}), {'etag': '"a"', 'lastModified': None, 'bytes': 12})

    def test_download_checks_the_size_and_records_a_checksum(self):
        got = self.fetcher.download(self.URL, self.folder / 'state.csv', limit=2**20)
        self.assertEqual((self.folder / 'state.csv').read_text(), 'RegionID,RegionName\n54,Texas\n')
        self.assertEqual(got['bytes'], len('RegionID,RegionName\n54,Texas\n'))
        self.assertEqual(len(got['sha256']), 64)
        self.assertTrue(got['etag'])

    def test_unchanged_file_is_not_downloaded_again(self):
        first = self.fetcher.download(self.URL, self.folder / 'state.csv', limit=2**20)
        self.assertIsNone(self.fetcher.download(self.URL, self.folder / 'state.csv', limit=2**20, etag=first['etag']))
        self.assertTrue((self.folder / 'state.csv').exists())

    def test_retries_busy_servers_and_dropped_connections_politely(self):
        self.web.failures[self.URL] = [unavailable, dropped]
        self.assertIsNotNone(self.fetcher.download(self.URL, self.folder / 'state.csv', limit=2**20))
        self.assertEqual(self.sleeps, [10, 60])

    def test_gives_up_after_the_retries(self):
        self.web.failures[self.URL] = [unavailable] * 4
        with self.assertRaises(FetchError):
            self.fetcher.head(self.URL)
        self.assertEqual(self.sleeps, [10, 60, 180])

    def test_a_truncated_transfer_never_leaves_a_file(self):
        self.web.short.add(self.URL)
        with self.assertRaises(FetchError):
            self.fetcher.download(self.URL, self.folder / 'state.csv', limit=2**20)
        self.assertEqual(list(self.folder.iterdir()), [])
        self.assertEqual(len(self.web.gets(self.URL)), 4)  # tried again after 10, 60 and 180 s

    def test_size_limit(self):
        with self.assertRaisesRegex(FetchError, 'larger than'):
            self.fetcher.download(self.URL, self.folder / 'state.csv', limit=10)
        self.assertEqual(list(self.folder.iterdir()), [])

    def test_only_allowed_hosts(self):
        with self.assertRaisesRegex(FetchError, 'not an allowed'):
            self.fetcher.head('https://example.com/zhvi.csv')
        self.assertEqual(self.web.requests, [])

    def test_missing_files(self):
        with self.assertRaisesRegex(FetchError, '404'):
            self.fetcher.head(self.URL + '.missing')
        self.assertIsNone(self.fetcher.json(self.URL + '.missing'))
        with self.assertRaisesRegex(FetchError, 'JSON'):
            self.fetcher.json(self.URL)


class GeographyTest(unittest.TestCase):
    def setUp(self):
        self.counties = Counties(COUNTIES)

    def test_county_names_as_the_sources_write_them(self):
        fips = self.counties.fips
        self.assertEqual(fips('TX', 'Travis County'), '48453')
        self.assertEqual(fips('MD', 'Baltimore City County'), '24510')  # Redfin
        self.assertEqual(fips('MD', 'Baltimore County'), '24005')
        self.assertEqual(fips('VA', 'Alexandria'), '51510')  # Redfin: an independent city without a namesake county
        self.assertEqual(fips('VA', 'Alexandria City'), '51510')  # Zillow
        self.assertEqual(fips('VA', 'Fairfax City County'), '51600')
        self.assertEqual(fips('VA', 'Fairfax County'), '51059')
        self.assertEqual(fips('LA', 'Orleans'), '22071')  # the only county of that name in the state
        self.assertIsNone(fips('AK', 'Valdez-Cordova Census Area'))  # split in 2019: not guessed
        self.assertIsNone(fips('XX', 'Travis County'))
        self.assertEqual(self.counties.names['24510'], 'Baltimore city')

    def test_most_land_county_of_each_zcta(self):
        zctas = zcta_counties(ZCTA_COUNTY)
        self.assertEqual(zctas['78737'], ('48209', round(67181773 / 94367373, 4)))  # Hays, not Travis
        self.assertEqual(zctas['10001'][0], '36061')

    def test_names(self):
        self.assertEqual(city_slug('St. Louis'), 'saint-louis')
        self.assertEqual(city_slug('Mt Morris'), city_slug('Mount Morris'))
        self.assertEqual(city_slug('Cañon City'), 'canon-city')
        self.assertEqual(state_fips('District of Columbia'), '11')
        self.assertEqual(state_fips('tx'), '48')
        self.assertIsNone(state_fips('Guam'))


class StagingTest(unittest.TestCase):
    def setUp(self):
        self.folder = Path(tempfile.mkdtemp())
        self.staging = Staging(self.folder / 'work.sqlite')
        self.addCleanup(self.staging.close)
        references = References(Counties(COUNTIES), zcta_counties(ZCTA_COUNTY), [])
        self.ctx = Context(self.staging, references, DATASET, fetch=None, done=None, log=lambda m: None)

    def test_missing_values_are_skipped_never_zero(self):
        value = self.ctx.value
        self.assertIsNone(value('zhvi/zip', 'home_value_index', ''))
        self.assertIsNone(value('zhvi/zip', 'home_value_index', 'NA'))
        self.assertEqual(value('zhvf/zip', 'home_value_forecast', '0.0'), 0.0)  # a published zero stays
        self.assertEqual(value('zhvi/zip', 'home_value_index', '408964.2717749616'), 408964)
        self.assertEqual(self.ctx.invalid, {})
        self.assertIsNone(value('zhvi/zip', 'home_value_index', '12.5'))  # below any possible home value
        self.assertIsNone(value('zhvi/zip', 'home_value_index', 'n/a?'))
        self.assertEqual(self.ctx.invalid, {'zhvi/zip': 2})

    def test_a_repeated_value_stops_the_import(self):
        area = self.staging.area('us-zip-78701', 'zip_code', '78701', '78701', '48')
        series = self.staging.series_id('zori/zip', 'rent_index')
        self.staging.add(area, series, markets.month_of('2026-10-31'), 3212)
        self.staging.add(area, series, markets.month_of('2026-10-31'), 3226)
        with self.assertRaisesRegex(ValidationError, 'us-zip-78701 zori/zip rent_index 2026-10'):
            self.staging.finish()

    def test_months_and_gaps(self):
        self.assertEqual(markets.month_label(markets.month_of('2026-10-31')), '2026-10')
        start, values = compact_values([(markets.month_of('2026-08'), 1.0), (markets.month_of('2026-10'), 2.5)])
        self.assertEqual((start, values), ('2026-08', [1, None, 2.5]))

    def test_validation_rules(self):
        area = self.staging.area('us-state-48', 'state', '48', 'Texas', '48')
        series = self.staging.series_id('zhvi/state', 'home_value_index')
        for month in ('2026-08', '2026-09', '2026-10'):
            self.staging.add(area, series, markets.month_of(month), 294310)
        self.staging.finish()
        covered = coverage(self.staging)
        self.assertEqual(covered['zhvi/state'], {'areas': 1, 'observations': 3, 'firstDate': '2026-08', 'lastDate': '2026-10'})
        dataset = subset(ZILLOW, ('zhvi/state',))
        ctx = Context(self.staging, self.ctx.references, dataset, None, None)
        self.assertEqual(validate(ctx, covered, None), ([], []))
        newer = {'datasets': [{'table': 'zhvi/state', 'areas': 51, 'lastDate': '2026-11'}]}
        errors, _ = validate(ctx, covered, newer)
        self.assertEqual(len(errors), 2)
        self.assertIn('fewer than 80%', errors[0])
        self.assertIn('older than the previous release', errors[1])
        ctx.invalid['zhvi/state'] = 1
        self.assertIn('outside their possible range', validate(ctx, covered, None)[0][0])
        ctx.invalid.clear()
        for name in ('Texas', 'Guam'):
            ctx.region('zhvi/state', name == 'Texas', name)
        self.assertIn('1 of 2 regions could not be matched', validate(ctx, covered, None)[0][0])
        self.assertEqual(validate(ctx, {}, None)[0], ['zhvi/state: no values'])

    def test_a_measure_with_its_own_limit_is_checked_on_its_own(self):
        # Redfin's share of active listings with a price drop exceeds 100% for a few small areas.
        drops = Metric('Active listings with a price drop', 'Percent', 'activity', low=0, high=100, max_invalid_share=0.01)
        size = Metric('Average size of a price drop', 'Percent', 'activity', low=0, high=100)
        area = self.staging.area('us-zip-07002', 'zip_code', '07002', '07002', '34')
        for metric in ('listings_with_price_drops', 'average_price_drop'):
            self.staging.add(area, self.staging.series_id('price_drops/zip', metric), markets.month_of('2026-10'), 25.0)
        self.staging.finish()
        covered = coverage(self.staging)
        dataset = replace(ZILLOW, files=(replace(ZILLOW.files[0], table='price_drops/zip', min_areas=1),),
                          metrics={'listings_with_price_drops': drops, 'average_price_drop': size})
        ctx = Context(self.staging, self.ctx.references, dataset, None, None)
        for raw in ['197.84', *['25.0'] * 199]:  # 0.5% left out: within the measure's 1%
            ctx.value('price_drops/zip', 'listings_with_price_drops', raw)
        self.assertEqual(ctx.tolerated, {('price_drops/zip', 'listings_with_price_drops'): [1, 199]})
        self.assertEqual(ctx.invalid, {})  # never counted against the table's 0.1%
        self.assertEqual(validate(ctx, covered, None),
                         ([], ['price_drops/zip: 1 listings_with_price_drops values outside their possible range were left out (0.50%)']))
        for _ in range(2):  # 1.5%: more than the measure allows
            ctx.value('price_drops/zip', 'listings_with_price_drops', '148.38')
        errors, _ = validate(ctx, covered, None)
        self.assertEqual(errors, ['price_drops/zip: 3 listings_with_price_drops values outside their possible range (1.49%, more than 1.0%)'])
        self.assertIsNone(ctx.value('price_drops/zip', 'average_price_drop', '120'))  # other measures keep the table's limit
        self.assertEqual(ctx.invalid, {'price_drops/zip': 1})


@lenient
class UpdateTest(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp())
        self.web = zillow_web()

    def update(self, **kwargs):
        return run(DATASET, zillow.parse_all, self.web, self.root, **kwargs)

    def test_publishes_a_version_with_checksums_and_coverage(self):
        result = self.update()
        self.assertEqual(result['outcome'], 'published', result)
        self.assertEqual(result['version'], '20261207T120000Z')
        manifest, read = published(self.root, 'zillow')
        self.assertEqual(manifest['coverage']['areas'], {'zip_code': 1, 'city': 5, 'county': 1, 'metro_area': 2, 'state': 2, 'nation': 1})
        self.assertEqual((manifest['coverage']['firstDate'], manifest['coverage']['lastDate']), ('2026-08', '2027-10'))
        self.assertEqual(manifest['release']['files'], sum(1 for p in (self.root / 'zillow/public/v/20261207T120000Z').rglob('*') if p.is_file()) - 1)
        self.assertEqual(len(manifest['release']['sha256']), 64)
        table = next(d for d in manifest['datasets'] if d['table'] == 'zhvi/city')
        self.assertEqual(table['upstream']['etag'], self.web.etag(URL['zhvi/city']))
        self.assertEqual(len(table['upstream']['sha256']), 64)
        self.assertEqual({r['name'] for r in manifest['references']}, {'counties', 'zcta-county'})
        self.assertEqual(manifest['metrics']['home_value_index']['kind'], 'estimated_value')
        self.assertEqual(manifest['status']['outcome'], 'published')
        # The version folder keeps its own manifest (for rollbacks).
        copy = json.loads((self.root / 'zillow/public/v/20261207T120000Z/manifest.json').read_text(encoding='utf-8'))
        self.assertEqual(copy, manifest)
        self.assertFalse((self.root / 'zillow/work/zillow.sqlite').exists())
        self.assertEqual(list((self.root / 'zillow/work/raw').iterdir()), [])
        self.assertTrue(any('Mount Morris' in w for w in result['warnings']))

    def test_unchanged_files_are_not_downloaded_or_published_again(self):
        self.update()
        self.web.requests.clear()
        result = self.update(now=moment(8))
        self.assertEqual((result['outcome'], result['version']), ('unchanged', '20261207T120000Z'))
        self.assertEqual(self.web.gets(), [])
        self.assertEqual({m for m, _ in self.web.requests}, {'HEAD'})
        self.assertEqual(sorted(p.name for p in (self.root / 'zillow/public/v').iterdir()), ['20261207T120000Z'])

    def test_compares_with_the_live_manifest(self):
        self.update()
        live = 'https://statistics.example/statistics/zillow'
        manifest = (self.root / 'zillow/public/manifest.json').read_text(encoding='utf-8')
        self.web.files[live + '/manifest.json'] = manifest
        other = Path(tempfile.mkdtemp())
        # The source's own allowed hosts: the live manifest's URL is allowed by the import itself.
        result = run(DATASET, zillow.parse_all, self.web, other, previous=live, now=moment(8))
        self.assertEqual(result['outcome'], 'unchanged')
        self.assertIn(live, markets.source_fetcher(ZILLOW, live).allowed)
        self.assertNotIn(live, markets.source_fetcher(ZILLOW, None).allowed)
        # Nothing published there yet: a fresh build.
        self.web.files.pop(live + '/manifest.json')
        self.assertEqual(run(DATASET, zillow.parse_all, self.web, other, previous=live, now=moment(8))['outcome'], 'published')

    def test_check_reports_changes_with_head_requests_only(self):
        def check(dataset=DATASET):
            return markets.check(dataset, data_dir=self.root / 'zillow', fetcher=fetcher(self.web, dataset))
        self.assertEqual((check()['changed'], check()['reasons']), (True, ['nothing published yet']))
        self.update()
        self.web.requests.clear()
        self.assertEqual({k: check()[k] for k in ('changed', 'reasons', 'version', 'error')},
                         {'changed': False, 'reasons': [], 'version': '20261207T120000Z', 'error': None})
        self.web.etags[URL['zori/zip']] = '"new-release"'
        self.assertEqual(check()['reasons'], ['new source files: zori/zip'])
        self.assertEqual({method for method, _ in self.web.requests}, {'HEAD'})  # nothing was downloaded
        bumped = subset(ZILLOW, TABLES, parser_version=ZILLOW.parser_version + 1)
        self.assertEqual(check(bumped)['reasons'], ['its definition changed'])
        self.web.failures[URL['zhvi/state']] = [unavailable] * 4
        failed = check()
        self.assertIsNone(failed['changed'])
        self.assertIn('HTTP 503', failed['error'])

    def test_a_changed_file_or_definition_rebuilds(self):
        self.update()
        self.web.etags[URL['zori/zip']] = '"new-release"'
        self.assertEqual(self.update(now=moment(16))['outcome'], 'published')
        self.assertEqual(self.update(now=moment(17))['outcome'], 'unchanged')
        bumped = subset(ZILLOW, TABLES, parser_version=ZILLOW.parser_version + 1)
        self.assertEqual(run(bumped, zillow.parse_all, self.web, self.root, now=moment(18))['outcome'], 'published')
        with mock.patch.object(markets, 'EXPORT_VERSION', markets.EXPORT_VERSION + 1):  # a new published layout
            self.assertEqual(run(bumped, zillow.parse_all, self.web, self.root, now=moment(18, 13))['outcome'], 'published')
        self.assertEqual(self.update(now=moment(19), force=True)['outcome'], 'published')
        versions = sorted(p.name for p in (self.root / 'zillow/public/v').iterdir())
        self.assertEqual(versions, ['20261218T130000Z', '20261219T120000Z'])  # keep_versions = 2

    def test_failures_keep_the_published_version(self):
        self.update()
        before = (self.root / 'zillow/public/manifest.json').read_bytes()
        # A file whose layout changed.
        self.web.files[URL['zhvi/state']] = self.web.files[URL['zhvi/state']].replace('RegionType', 'Type')
        result = self.update(now=moment(8))
        self.assertEqual(result['outcome'], 'failed')
        self.assertIn('FormatError', result['error'])
        # A download that keeps breaking off.
        self.web.files[URL['zhvi/state']] = self.web.files[URL['zhvi/state']].replace('Type', 'RegionType')
        self.web.etags[URL['zhvi/city']] = '"next-release"'
        self.web.short.add(URL['zhvi/city'])
        result = self.update(now=moment(9))
        self.assertIn('FetchError', result['error'])
        # A release that lost most of its areas.
        self.web.short.clear()
        rows = Z_CITY_ZHVI.splitlines()
        self.web.files[URL['zhvi/city']] = '\n'.join(rows[:2]) + '\n'
        result = self.update(now=moment(10))
        self.assertIn('fewer than 80% of the previous release', result['error'])
        self.assertEqual((self.root / 'zillow/public/manifest.json').read_bytes(), before)
        self.assertEqual(sorted(p.name for p in (self.root / 'zillow/public/v').iterdir()), ['20261207T120000Z'])
        self.assertFalse((self.root / 'zillow/work/zillow.sqlite').exists())

    def test_an_interrupted_publish_is_cleaned_up(self):
        leftover = self.root / 'zillow/public/v/20261201T000000Z.partial'
        leftover.mkdir(parents=True)
        (leftover / 'half.json').write_text('{')
        self.assertEqual(self.update()['outcome'], 'published')
        self.assertFalse(leftover.exists())

    def test_reference_files_are_fetched_again_only_when_changed(self):
        from shared.usgeo import COUNTY_LIST_URL
        self.update()
        self.web.requests.clear()
        self.update(force=True, now=moment(8))
        self.assertEqual(self.web.gets(COUNTY_LIST_URL), [COUNTY_LIST_URL])  # asked, answered 304
        self.assertTrue((self.root / 'reference/counties.txt').exists())


class ImpliedParentsTest(unittest.TestCase):
    def test_a_zip_code_inherits_its_citys_metro_area_but_not_its_county(self):
        """A city can span counties: ZIP 10001's city (New York) must not hand it the city's county."""
        root = Path(tempfile.mkdtemp())
        staging = Staging(root / 'work.sqlite')
        references = References(Counties(COUNTIES), zcta_counties(ZCTA_COUNTY), [])
        ctx = Context(staging, references, DATASET, None, None, log=lambda m: None)
        series = staging.series_id('zori/zip', 'rent_index')
        for geo_id, level, code, name, state in (('us-zip-10001', 'zip_code', '10001', '10001', '36'),
                                                 ('us-city-36-new-york', 'city', '6181', 'New York', '36'),
                                                 ('us-county-36081', 'county', '36081', 'Queens County', '36'),
                                                 ('us-metro-394913', 'metro_area', '394913', 'New York, NY', None),
                                                 ('us-nation', 'nation', 'US', 'United States', None)):
            staging.add(staging.area(geo_id, level, code, name, state), series, markets.month_of('2026-10'), 4000)
        staging.link('us-zip-10001', 'us-city-36-new-york')
        staging.link('us-city-36-new-york', 'us-county-36081')
        staging.link('us-city-36-new-york', 'us-metro-394913')
        staging.finish()
        covered = coverage(staging)
        markets.export(ctx, covered, [], {}, None, root / 'public', now=moment())
        staging.close()
        manifest = json.loads((root / 'public/manifest.json').read_text(encoding='utf-8'))
        area = json.loads((root / 'public' / manifest['paths']['geography'].replace('{id}', 'us-zip-10001')).read_text(encoding='utf-8'))
        self.assertEqual(area['parents'], ['us-city-36-new-york', 'us-metro-394913', 'us-nation'])
        index = json.loads((root / 'public' / manifest['paths']['zips'].replace('{zip3}', '100')).read_text(encoding='utf-8'))
        self.assertEqual(index['10001'][0], 'us-zip-10001')


class MetricTest(unittest.TestCase):
    def test_range(self):
        metric = Metric('x', 'Percent', 'activity', low=0, high=100)
        self.assertTrue(metric.accept(0))
        self.assertFalse(metric.accept(float('nan')))
        self.assertFalse(metric.accept(100.5))


if __name__ == '__main__':
    unittest.main()
