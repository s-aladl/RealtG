"""Tests for the MKTIQ Research property tax import (sources/mktiq/importer.py): parsing the CSV and its header,
validation, publishing, change detection, failures keeping the published version, and update.py's handling of
the `table` kind. The CSV lines are copied from MKTIQ's real file (version 1.0, updated 2026-12-07)."""
import contextlib
import io
import json
import shutil
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

import update
from shared.fetch import Fetcher
from sources.mktiq import importer
from sources.mktiq.datasets import CSV_URL
from tests.markets_support import FakeWeb

HEADER = """# Municipal property tax rates across Canada
# MKTIQ Research, version 1.0, updated 2026-12-07. https://mktiq.ca/research/property-tax-rates-by-municipality/
# Geography: Canada: Ontario, British Columbia, Alberta, Quebec, New Brunswick, Nova Scotia, Newfoundland and Labrador, Northwest Territories
# Period: 2025–26, 2026 tax years
# Status: Confirmed. Rates are those adopted and published by each municipality or province for the year shown.
# Source: Government of British Columbia: Local Government Statistics, Schedule 702: 2026 Tax Rates (2026). https://www2.gov.bc.ca/assets/gov/british-columbians-our-governments/local-governments/finance/local-government-statistics/schedule702_2026.xlsx
# Source: Town of Ajax: Town of Ajax 2026 Tax Rates (2026). https://ajax.ca/wp-content/uploads/2026/07/2026-Final-Tax-Rates.pdf
# Licence: Open Government Licence – British Columbia, https://www2.gov.bc.ca/gov/content/data/policy-standards/open-data/open-government-licence-bc
# Licence: Published municipal rate schedule; no open licence stated, rate reproduced as a published fact with attribution, https://ajax.ca/wp-content/uploads/2026/07/2026-Final-Tax-Rates.pdf
# Licence: Published municipal rate schedule; no open licence stated, rate reproduced as a published fact with attribution, https://www.brampton.ca/EN/residents/Taxes-Assessment/taxation/Pages/Tax-Rates.aspx
# Cite as: MKTIQ editorial team. (2026). Municipal property tax rates across Canada (version 1.0, updated 2026-12-07). MKTIQ Research. https://mktiq.ca/research/property-tax-rates-by-municipality/
Municipality,Province or territory,Tax year,Residential rate (% of assessed value),"Tax per $100,000 assessed",Points above or below provincial median,Rank in province (1 = lowest),What the rate covers,Published by,Source URL
"""
ROWS = """Calgary,Alberta,2026,0.67,664.99,-0.32,79 of 317,Residential total,City of Calgary,https://www.calgary.ca/property-owners/taxes/current-rates.html
Moncton,New Brunswick,2026,1.36,1361.4,-0.07,14 of 35,Local rate,Government of New Brunswick,https://www.gnb.ca/content/dam/GNB3/org/elg-egl/doc/2027-local-rate-stabilizer-rates.pdf
Yellowknife,Northwest Territories,2026,0.96,955,0,1 of 1,Residential total,City of Yellowknife,https://www.yellowknife.ca/sites/default/files/2026-07/By-law%20No.%205137.pdf
Halifax,Nova Scotia,2025–26,1.12,1115,-0.18,17 of 49,Residential total,Government of Nova Scotia,https://data.novascotia.ca/d/ure8-3w7m
Toronto,Ontario,2026,0.77,767.31,-0.76,4 of 63,Residential total,City of Toronto,https://www.toronto.ca/services-payments/property-taxes-utilities/property-tax/property-tax-rates-and-fees/
Newmarket,Ontario,2026,0.92,919.05,-0.61,11 of 63,Residential total,Town of Newmarket,https://www.newmarket.ca/media/file/2026-property-tax-rate-schedule
London,Ontario,2026,1.73,1727.11,0.2,41 of 63,Residential total,City of London,https://london.ca/sites/default/files/2026-06/2026%20City%20of%20London%20Property%20Tax%20Rates.pdf
Lévis,Quebec,2026,0.64,636.1,0.05,109 of 190,General property tax only,Ministère des Affaires municipales et de l'Habitation (Québec),https://www.donneesquebec.ca/recherche/dataset/rapport-financier-des-organismes-municipaux-et-autres-documents
North Vancouver (District),British Columbia,2026,0.33,328.2,-0.29,3 of 161,Residential total,Government of British Columbia,https://www2.gov.bc.ca/assets/gov/british-columbians-our-governments/local-governments/finance/local-government-statistics/schedule702_2026.xlsx
North Vancouver (City),British Columbia,2026,0.35,347.69,-0.27,9 of 161,Residential total,Government of British Columbia,https://www2.gov.bc.ca/assets/gov/british-columbians-our-governments/local-governments/finance/local-government-statistics/schedule702_2026.xlsx
St. John's,Newfoundland and Labrador,2026,0.91,910,0,1 of 1,Residential total,City of St. John's,https://www.stjohns.ca/en/living-in-st-johns/taxation.aspx
Lunenburg (rural municipality),Nova Scotia,2025–26,0.81,810,-0.49,5 of 49,Residential total,Government of Nova Scotia,https://data.novascotia.ca/d/ure8-3w7m
Lunenburg (town),Nova Scotia,2025–26,1.38,1376,0.08,27 of 49,Residential total,Government of Nova Scotia,https://data.novascotia.ca/d/ure8-3w7m
"""
CSV = HEADER + ROWS
LONDON = 'London,Ontario,2026,1.73,1727.11,0.2,41 of 63,Residential total,City of London,https://london.ca/sites/default/files/2026-06/2026%20City%20of%20London%20Property%20Tax%20Rates.pdf\n'


def moment(day=7):
    return datetime(2026, 12, day, 12, 0, 0, tzinfo=timezone.utc)


class ParseTest(unittest.TestCase):
    def test_header_and_rows_as_published(self):
        parsed = importer.parse(CSV)
        meta = parsed['meta']
        self.assertEqual((meta['title'], meta['version'], meta['updated'], meta['period']),
                         ('Municipal property tax rates across Canada', '1.0', '2026-12-07', '2025–26, 2026 tax years'))
        self.assertTrue(meta['status'].startswith('Confirmed.'))
        self.assertEqual(meta['sources'][1], {'title': 'Town of Ajax: Town of Ajax 2026 Tax Rates', 'period': '2026',
                                              'url': 'https://ajax.ca/wp-content/uploads/2026/07/2026-Final-Tax-Rates.pdf'})
        # One entry per licence; a municipal schedule's licence lists every schedule it covers.
        self.assertEqual([len(licence['urls']) for licence in meta['licences']], [1, 2])
        self.assertTrue(meta['citation'].startswith('MKTIQ editorial team. (2026).'))
        self.assertEqual(parsed['rejected'], [])
        rows = {row['name']: row for row in parsed['rows']}
        self.assertEqual(rows['Toronto'], {'name': 'Toronto', 'province': '35', 'year': '2026', 'rate': 0.77, 'per100k': 767.31, 'scope': 'Residential total',
                                           'publisher': 'City of Toronto', 'url': 'https://www.toronto.ca/services-payments/property-taxes-utilities/property-tax/property-tax-rates-and-fees/'})
        self.assertEqual((rows['Halifax']['year'], rows['Halifax']['per100k'], rows['Halifax']['province']), ('2025–26', 1115, '12'))
        self.assertEqual((rows['Lévis']['scope'], rows['Lévis']['province']), ('General property tax only', '24'))
        self.assertEqual(rows['Moncton']['scope'], 'Local rate')

    def test_a_changed_layout_stops_the_import(self):
        with self.assertRaises(importer.FormatError):
            importer.parse(CSV.replace('What the rate covers', 'Rate scope'))
        with self.assertRaises(importer.FormatError):
            importer.parse(HEADER.split('Municipality,')[0])  # no table at all

    def test_rows_that_cannot_be_right_are_left_out_with_the_reason(self):
        parsed = importer.parse(HEADER + ROWS
                                + 'Atlantis,Atlantic,2026,1.00,1000,0,1 of 1,Residential total,Nobody,https://example.org\n'
                                + 'Nowhere,Ontario,2026,45,45000,0,1 of 1,Residential total,Nobody,https://example.org\n'
                                + 'Elsewhere,Ontario,2026,1.73,999.5,0,1 of 1,Residential total,Nobody,https://example.org\n'
                                + 'Sometime,Ontario,next year,1.00,1000,0,1 of 1,Residential total,Nobody,https://example.org\n'
                                + 'Short,Ontario,2026\n')
        reasons = dict(parsed['rejected'])
        self.assertIn('unknown province', reasons['Atlantis'])
        self.assertIn('impossible rate', reasons['Nowhere'])
        self.assertIn('does not match the rate', reasons['Elsewhere'])
        self.assertIn('unreadable tax year', reasons['Sometime'])
        self.assertEqual(reasons['Short'], '3 columns')
        self.assertEqual(len(parsed['rows']), 13)

    def test_names_compare_without_accents_punctuation_or_qualifier(self):
        self.assertEqual(importer.name_key('Lévis'), 'levis')
        self.assertEqual(importer.name_key('Lunenburg (town)'), importer.name_key('Lunenburg'))
        self.assertEqual(importer.name_key("St. John's"), 'stjohns')


class ValidateTest(unittest.TestCase):
    def setUp(self):
        patcher = mock.patch.object(importer, 'MIN_ROWS', 1)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_the_real_excerpt_passes(self):
        self.assertEqual(importer.validate(importer.parse(CSV), None), ([], []))

    def test_size_history_and_duplicates(self):
        with mock.patch.object(importer, 'MIN_ROWS', 500):
            self.assertIn('13 municipalities, expected at least 500', importer.validate(importer.parse(CSV), None)[0])
        errors = importer.validate(importer.parse(CSV), {'coverage': {'municipalities': 20, 'taxYears': ['2026']}})[0]
        self.assertEqual(errors, ['13 municipalities, fewer than 80% of the previous release (20)'])
        errors = importer.validate(importer.parse(CSV), {'coverage': {'municipalities': 13, 'taxYears': ['2027']}})[0]
        self.assertEqual(errors, ['newest tax year 2026 is older than the previous release (2027)'])
        errors = importer.validate(importer.parse(CSV + LONDON), None)[0]
        self.assertEqual(errors, ['London (35) is listed twice'])

    def test_rejected_rows_and_new_scopes(self):
        one_bad = CSV + 'Nowhere,Ontario,2026,45,45000,0,1 of 1,Residential total,Nobody,https://example.org\n'
        errors, warnings = importer.validate(importer.parse(one_bad), None)
        self.assertEqual(len(errors), 1)  # 1 of 14 is more than 2%
        self.assertIn('1 of 14 rows rejected', errors[0])
        with mock.patch.object(importer, 'MAX_REJECTED_SHARE', 0.1):
            errors, warnings = importer.validate(importer.parse(one_bad), None)
        self.assertEqual(errors, [])
        self.assertIn('1 of 14 rows left out (Nowhere: impossible rate 45.0%)', warnings)
        errors, warnings = importer.validate(importer.parse(CSV.replace('Local rate', 'Municipal portion')), None)
        self.assertEqual(warnings, ['new rate scopes, published without a description: Municipal portion'])


class UpdateTest(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.root, True)
        patcher = mock.patch.object(importer, 'MIN_ROWS', 1)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.web = FakeWeb({CSV_URL: CSV})

    def run_update(self, day=7, previous=None, force=False):
        messages = []
        fetcher = Fetcher(importer.source_fetcher(previous).allowed, opener=self.web, sleep=lambda s: None, pause=0)
        result = importer.update(data_dir=self.root / 'mktiq', previous=previous, force=force, fetcher=fetcher, now=moment(day), logger=messages.append)
        result['log'] = messages
        return result

    def published(self):
        out = self.root / 'mktiq' / 'public'
        manifest = json.loads((out / 'manifest.json').read_text(encoding='utf-8'))
        return manifest, json.loads((out / manifest['paths']['rates']).read_text(encoding='utf-8'))

    def test_publishes_then_skips_an_unchanged_file(self):
        result = self.run_update()
        self.assertEqual((result['outcome'], result['version']), ('published', '20261207T120000Z'), result)
        manifest, rates = self.published()
        self.assertEqual(manifest['source']['version'], '1.0')
        self.assertEqual(manifest['source']['updated'], '2026-12-07')
        self.assertEqual(manifest['currency'], 'CAD')
        self.assertIn('MKTIQ Research', manifest['attribution'])
        self.assertEqual(manifest['coverage'], {'municipalities': 13, 'provinces': {'10': 1, '12': 3, '13': 1, '24': 1, '35': 3, '48': 1, '59': 2, '61': 1},
                                                'taxYears': ['2025–26', '2026']})
        self.assertEqual(manifest['scopes']['Local rate'], "The local government's residential rate only, without the provincial levy.")
        self.assertIn('2016', manifest['assessment']['35'])
        self.assertEqual(manifest['upstream']['etag'], self.web.etag(CSV_URL))
        self.assertEqual([row['name'] for row in rates['provinces']['35']], ['London', 'Newmarket', 'Toronto'])  # by name
        self.assertNotIn('province', rates['provinces']['35'][0])
        self.assertFalse((self.root / 'mktiq' / 'work' / 'rates.csv').exists())  # the download is not kept

        again = self.run_update(day=8)
        self.assertEqual((again['outcome'], again['version']), ('unchanged', '20261207T120000Z'))
        self.assertEqual(len(self.web.gets(CSV_URL)), 1)  # a HEAD request only

        self.web.files[CSV_URL] = CSV.replace('1.73,1727.11', '1.75,1748.20')
        newer = self.run_update(day=9)
        self.assertEqual((newer['outcome'], newer['previousVersion']), ('published', '20261207T120000Z'))
        self.assertEqual(next(row for row in self.published()[1]['provinces']['35'] if row['name'] == 'London')['per100k'], 1748.2)

    def test_a_failure_keeps_the_published_version(self):
        self.run_update()
        self.web.files[CSV_URL] = CSV + LONDON
        failed = self.run_update(day=8)
        self.assertEqual(failed['outcome'], 'failed')
        self.assertIn('London (35) is listed twice', failed['error'])
        self.assertEqual(self.published()[0]['version'], '20261207T120000Z')
        self.web.files[CSV_URL] = 'not,a,table\n'
        self.assertIn('FormatError', self.run_update(day=9)['error'])
        self.assertEqual(self.published()[0]['version'], '20261207T120000Z')

    def test_compares_with_the_live_manifest_and_its_definition(self):
        self.run_update()
        live = 'https://example.org/statistics/mktiq/manifest.json'
        self.web.files[live] = (self.root / 'mktiq' / 'public' / 'manifest.json').read_text(encoding='utf-8')
        fetcher = Fetcher(importer.source_fetcher(live).allowed, opener=self.web, sleep=lambda s: None, pause=0)
        result = importer.check(data_dir=self.root / 'elsewhere', previous=live, fetcher=fetcher)
        self.assertEqual((result['changed'], result['version'], result['error']), (False, '20261207T120000Z', None))
        with mock.patch.object(importer, 'PARSER_VERSION', 99):
            result = importer.check(data_dir=self.root / 'elsewhere', previous=live, fetcher=fetcher)
        self.assertEqual(result['reasons'], ['its definition changed'])
        self.web.etags[CSV_URL] = '"new"'
        self.assertEqual(importer.check(data_dir=self.root / 'elsewhere', previous=live, fetcher=fetcher)['reasons'], ['new source file'])
        self.assertEqual(len(self.web.gets(CSV_URL)), 1)  # checks download nothing
        self.assertEqual(importer.check(data_dir=self.root / 'nothing', fetcher=fetcher)['reasons'], ['nothing published yet'])

    def test_only_mktiq_research_files_are_downloaded(self):
        self.assertEqual(importer.source_fetcher().allowed, ('https://mktiq.ca/research/data/',))

    def test_lookup_matches_names_as_the_app_does(self):
        self.run_update()
        out = self.root / 'mktiq' / 'public'
        self.assertEqual([row['per100k'] for row in importer.lookup(out, 'ON', 'london')], [1727.11])
        self.assertEqual([row['name'] for row in importer.lookup(out, '59', 'North Vancouver')], ['North Vancouver (City)', 'North Vancouver (District)'])
        self.assertEqual(importer.lookup(out, 'ON', 'Ottawa'), [])


class UpdateCommandTest(unittest.TestCase):
    def test_runs_and_checks_the_table_import(self):
        result = {'dataset': 'mktiq', 'checked': '2026-12-08T15:17:00+00:00', 'outcome': 'unchanged', 'version': 'v', 'error': None, 'warnings': []}
        with mock.patch.object(importer, 'update', return_value=result) as run, contextlib.redirect_stderr(io.StringIO()):
            ran = update.run(['mktiq'], previous_base='https://example.org/statistics', data_dir=Path('data'))['run']
        run.assert_called_once_with(data_dir=Path('data') / 'mktiq', previous='https://example.org/statistics/mktiq/manifest.json', force=False)
        self.assertEqual(ran['mktiq']['lastSuccess'], '2026-12-08T15:17:00+00:00')
        answer = {'dataset': 'mktiq', 'changed': True, 'reasons': ['new source file'], 'version': 'v', 'error': None}
        with mock.patch.object(importer, 'check', return_value=answer) as asked:
            self.assertTrue(update.check(['mktiq'], previous_base='https://example.org/statistics')['mktiq']['changed'])
        asked.assert_called_once_with(data_dir=update.DATA_DIR / 'mktiq', previous='https://example.org/statistics/mktiq/manifest.json')


if __name__ == '__main__':
    unittest.main()
