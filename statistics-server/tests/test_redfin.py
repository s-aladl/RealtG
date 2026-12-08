"""Tests for sources/redfin/importer.py on excerpts of the Redfin Data Center's real files (market_fixtures.py)."""
import tempfile
import unittest
from pathlib import Path

from shared.markets import Context, FormatError, References, Staging
from sources.redfin import importer as redfin
from sources.redfin.datasets import DATASET as REDFIN
from tests import market_fixtures as fx
from tests.markets_support import FakeWeb, published, run, subset
from tests.test_markets import lenient
from shared.usgeo import Counties, zcta_counties

FILES = {'market/nation': fx.R_COUNTRY, 'market/state': fx.R_STATES, 'market/metro': fx.R_METROS, 'market/county': fx.R_COUNTIES,
         'market/city': fx.R_CITIES, 'market/zip': fx.R_ZIPS, 'price_drops/nation': fx.R_PRICE_DROPS_COUNTRY}
DATASET = subset(REDFIN, tuple(FILES))


def redfin_web():
    return FakeWeb({f.url: FILES[f.table] for f in DATASET.files})


class RedfinImportTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.root = Path(tempfile.mkdtemp())
        with lenient:  # one unmatched county of three, one ambiguous city name of two, one impossible value
            cls.result = run(DATASET, redfin.parse_all, redfin_web(), cls.root)
        cls.manifest, read = published(cls.root, 'redfin')
        cls.read = staticmethod(read)

    def values(self, geo_id, metric, source=None):
        area = self.read('geography', geo_id)
        return [(s['start'], s['values']) for s in area['series'] if s['metric'] == metric and (source is None or s['source'] == source)]

    def test_published(self):
        self.assertEqual(self.result['outcome'], 'published', self.result)
        self.assertEqual(self.manifest['coverage']['areas'], {'zip_code': 2, 'city': 1, 'county': 2, 'metro_area': 2, 'state': 2, 'nation': 1})
        self.assertEqual(self.manifest['metrics']['median_sale_price']['kind'], 'sale_price')
        self.assertEqual(self.manifest['metrics']['median_new_listing_price']['kind'], 'asking_price')
        frequency = {d['table']: d['frequency'] for d in self.manifest['datasets']}
        self.assertEqual((frequency['market/nation'], frequency['market/city'], frequency['market/zip']),
                         ('Monthly', 'Rolling 3 Months', 'Rolling 3 Months'))

    def test_only_rows_without_seasonal_adjustment(self):
        gap = [None] * 11
        self.assertEqual(self.values('us-nation', 'median_sale_price'), [('2025-10', [390000, *gap, 388634])])
        self.assertEqual(self.values('us-nation', 'homes_sold'), [('2025-10', [310918, *gap, 276914])])  # not the adjusted 274987
        self.assertEqual(self.values('us-nation', 'sale_to_list_ratio'), [('2025-10', [98.24, *gap, 98.26])])
        self.assertEqual(self.values('us-nation', 'listings_with_price_drops'), [('2026-09', [23.19, 22.72])])
        self.assertEqual(self.values('us-nation', 'average_price_drop'), [('2026-09', [4.04, 4.1])])

    def test_only_the_price_drop_share_has_its_own_limit_on_impossible_values(self):
        # Measured on the real November 2026 files: above 100% for 0.28% of city and 0.24% of ZIP code values.
        limits = {name: metric.max_invalid_share for name, metric in REDFIN.metrics.items() if metric.max_invalid_share is not None}
        self.assertEqual(limits, {'listings_with_price_drops': 0.01})

    def test_areas(self):
        self.assertEqual(self.read('geography', 'us-state-11')['name'], 'District of Columbia')  # Redfin: "Columbia"
        self.assertEqual(self.values('us-state-11', 'median_sale_price'), [('2026-10', [699569])])
        self.assertEqual(self.read('geography', 'us-metro-12420')['name'], 'Austin, TX')
        travis = self.read('geography', 'us-county-48453')
        self.assertEqual(travis['parents'], ['us-metro-12420', 'us-state-48', 'us-nation'])
        baltimore = self.read('geography', 'us-county-24510')
        self.assertEqual(baltimore['name'], 'Baltimore city')
        self.assertEqual(self.values('us-county-24510', 'sold_above_list'), [('2026-10', [32.93])])
        self.assertEqual(self.read('geography', 'us-zip-07002')['parents'], ['us-metro-35614', 'us-nation'])
        self.assertEqual(self.values('us-zip-07002', 'median_sale_price'), [('2026-10', [699641])])
        self.assertEqual(self.values('us-city-01-abbeville', 'median_days_on_market'), [('2026-10', [30])])

    def test_unmatched_and_ambiguous_regions_are_left_out(self):
        self.assertIsNone(self.read('geography', 'us-city-42-aaronsburg'))  # two Redfin cities of that name in Pennsylvania
        self.assertEqual(self.read('cities', '01'), [{'id': 'us-city-01-abbeville', 'name': 'Abbeville'}])
        warnings = ' '.join(self.result['warnings'])
        self.assertIn('market/county: 1 of 3 regions not matched to an area (e.g. Valdez-Cordova Census Area, AK)', warnings)
        self.assertIn('market/city: 1 of 2 regions not matched to an area (e.g. Aaronsburg, PA)', warnings)
        # 100.07% of homes sold above list price (Aaronsburg, PA, region 21117) is not a possible share.
        self.assertIn('market/city: 1 values outside their possible range were left out', warnings)

    def test_zip_code_index(self):
        self.assertEqual(self.read('zips', '070'), {'07002': ['us-zip-07002', 'us-metro-35614', 'us-nation'],
                                                    '07010': ['us-zip-07010', 'us-metro-35614', 'us-nation']})
        self.assertEqual(self.read('zips', '787'), {'78701': ['us-county-48453', 'us-metro-12420', 'us-state-48', 'us-nation'],
                                                    '78737': ['us-state-48', 'us-nation']})


class FormatTest(unittest.TestCase):
    def setUp(self):
        folder = Path(tempfile.mkdtemp())
        self.staging = Staging(folder / 'work.sqlite')
        self.addCleanup(self.staging.close)
        self.ctx = Context(self.staging, References(Counties(fx.COUNTIES), zcta_counties(fx.ZCTA_COUNTY), []), DATASET, None, None, log=lambda m: None)
        self.path = folder / 'file.csv'

    def parse(self, table, text):
        self.path.write_text(text, encoding='utf-8')
        spec = next(f for f in DATASET.files if f.table == table)
        redfin.parse(self.ctx, spec, self.path, redfin.Areas(self.ctx))

    def test_a_missing_column_stops_the_import(self):
        with self.assertRaisesRegex(FormatError, r"\['MEDIAN SALE PRICE NSA \(\$\)'\] are missing"):
            self.parse('market/state', fx.R_STATES.replace('"MEDIAN SALE PRICE NSA ($)"', '"MEDIAN SALE PRICE ($)"'))

    def test_rows_of_another_level_stop_the_import(self):
        with self.assertRaisesRegex(FormatError, "unexpected region type 'State'"):
            self.parse('market/county', fx.R_COUNTIES.replace('"County","Travis County, TX"', '"State","Travis County, TX"'))


if __name__ == '__main__':
    unittest.main()
