"""Tests for sources/zillow/importer.py on excerpts of Zillow Research's real files (market_fixtures.py)."""
import tempfile
import unittest
from pathlib import Path

from shared.markets import lookup
from tests.markets_support import published, run
from tests.test_markets import DATASET, lenient, zillow_web
from sources.zillow import importer as zillow


class NamesTest(unittest.TestCase):
    def test_zillow_spelling(self):
        self.assertEqual(zillow.clean('Ca±on City, CO'), 'Cañon City, CO')
        self.assertEqual(zillow.short_metro('Austin-Round Rock-Georgetown, TX'), 'Austin, TX')
        self.assertEqual(zillow.short_metro('New York-Newark-Jersey City, NY-NJ-PA'), 'New York, NY')
        self.assertEqual(zillow.short_metro('Nashville-Davidson--Murfreesboro--Franklin, TN'), 'Nashville, TN')


class ZillowImportTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.root = Path(tempfile.mkdtemp())
        with lenient:
            cls.result = run(DATASET, zillow.parse_all, zillow_web(), cls.root)
        cls.manifest, read = published(cls.root, 'zillow')
        cls.read = staticmethod(read)

    def series(self, geo_id, metric, horizon=None):
        area = self.read('geography', geo_id)
        return [(s['start'], s['values']) for s in area['series']
                if s['metric'] == metric and (horizon is None or s['dimensions'].get('Horizon') == horizon)]

    def test_published(self):
        self.assertEqual(self.result['outcome'], 'published', self.result)
        self.assertEqual(self.manifest['currency'], 'USD')
        self.assertIn('Zillow', self.manifest['attribution'])

    def test_values_rounded_to_whole_dollars(self):
        self.assertEqual(self.series('us-metro-394355', 'home_value_index'), [('2026-08', [408357, 408964, 409032])])
        self.assertEqual(self.series('us-nation', 'home_value_index'), [('2026-08', [363937, 364236, 364288])])
        self.assertEqual(self.series('us-zip-78701', 'rent_index'), [('2026-08', [3227, 3234, 3212])])

    def test_areas(self):
        travis = self.read('geography', 'us-county-48453')
        self.assertEqual((travis['name'], travis['parents']), ('Travis County', ['us-metro-394355', 'us-state-48', 'us-nation']))
        self.assertEqual(self.read('geography', 'us-metro-394437')['name'], 'Cañon City, CO')
        self.assertEqual(self.read('geography', 'us-state-11')['name'], 'District of Columbia')
        austin = self.read('geography', 'us-city-48-austin')
        self.assertEqual(austin['parents'], ['us-county-48453', 'us-metro-394355', 'us-state-48', 'us-nation'])
        self.assertEqual(self.read('geography', 'us-city-27-austin')['parents'], ['us-nation'])  # nothing else of Minnesota in the excerpt

    def test_forecasts_by_horizon(self):
        self.assertEqual(self.series('us-zip-78701', 'home_value_forecast', '1 month'), [('2026-11', [-0.1])])
        self.assertEqual(self.series('us-zip-78701', 'home_value_forecast', '3 months'), [('2027-01', [-0.4])])
        self.assertEqual(self.series('us-zip-78701', 'home_value_forecast', '12 months'), [('2027-10', [-2.3])])
        self.assertEqual(self.series('us-nation', 'home_value_forecast', '1 month'), [('2026-11', [0])])  # a published 0.0

    def test_same_city_name_in_one_state(self):
        north_carolina = self.read('cities', '37')
        self.assertEqual(north_carolina, [{'id': 'us-city-37-fairview-37021', 'name': 'Fairview', 'county': 'Buncombe County'},
                                          {'id': 'us-city-37-fairview-37179', 'name': 'Fairview', 'county': 'Union County'}])
        # "Mount Morris" and "Mt Morris" are both in Genesee County, Michigan: left out, never guessed.
        self.assertIsNone(self.read('cities', '26'))
        self.assertEqual(self.read('cities', '40'), [{'id': 'us-city-40-fairview', 'name': 'Fairview'}])
        self.assertTrue(any('Mt Morris (city 397729)' in w for w in self.result['warnings']))

    def test_zip_code_index(self):
        self.assertEqual(self.read('zips', '787'), {
            '78701': ['us-zip-78701', 'us-city-48-austin', 'us-county-48453', 'us-metro-394355', 'us-state-48', 'us-nation'],
            '78737': ['us-state-48', 'us-nation'],  # Hays County has no published figures in the excerpt
        })
        self.assertEqual(self.read('zips', '100'), {'10001': ['us-nation']})

    def test_lookup(self):
        found = lookup(self.root / 'zillow/public', '78701', 'Austin', 'TX')
        self.assertEqual([a['id'] for a in found],
                         ['us-zip-78701', 'us-city-48-austin', 'us-county-48453', 'us-metro-394355', 'us-state-48', 'us-nation'])
        self.assertEqual(found[0]['series'], ['zhvf/zip:home_value_forecast', 'zori/zip:rent_index'])
        self.assertEqual([a['id'] for a in lookup(self.root / 'zillow/public', city='Fairview', state='NC')],
                         ['us-city-37-fairview-37021', 'us-city-37-fairview-37179', 'us-nation'])


if __name__ == '__main__':
    unittest.main()
