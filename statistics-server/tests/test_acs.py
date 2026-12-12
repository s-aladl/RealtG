"""Tests for sources/acs/importer.py. Responses, labels and reference-file lines are copied from the real
Census Data API and www2.census.gov files (2014 and 2024 ACS 5-year)."""
import io
import json
import sqlite3
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest import mock
from urllib.error import HTTPError

from sources.acs import importer as acs
from sources.acs.datasets import TABLES, Table, Variable

KEY = 'test-key-0123456789'

# Real group metadata (labels only), 2014 and 2024.
B25119_2014 = {'variables': {
    'B25119_001E': {'label': 'Estimate!!Median household income in the past 12 months (in 2014 Inflation-adjusted dollars)!!Total', 'concept': 'MEDIAN HOUSEHOLD INCOME'},
    'B25119_002E': {'label': 'Estimate!!Median household income in the past 12 months (in 2014 Inflation-adjusted dollars)!!Owner occupied (dollars)'},
    'B25119_003E': {'label': 'Estimate!!Median household income in the past 12 months (in 2014 Inflation-adjusted dollars)!!Renter occupied (dollars)'},
    'B25119_002M': {'label': 'Margin of Error!!Median household income in the past 12 months (in 2014 Inflation-adjusted dollars)!!Owner occupied (dollars)'},
}}
B25119_2024 = {'variables': {
    'B25119_001E': {'label': 'Estimate!!Median household income in the past 12 months (in 2024 inflation-adjusted dollars) --!!Total:'},
    'B25119_002E': {'label': 'Estimate!!Median household income in the past 12 months (in 2024 inflation-adjusted dollars) --!!Total:!!Owner occupied (dollars)'},
    'B25119_003E': {'label': 'Estimate!!Median household income in the past 12 months (in 2024 inflation-adjusted dollars) --!!Total:!!Renter occupied (dollars)'},
}}
B25034_2024 = {'variables': {f'B25034_{i:03}E': {'label': label} for i, label in enumerate([
    'Estimate!!Total:', 'Estimate!!Total:!!Built 2020 or later', 'Estimate!!Total:!!Built 2010 to 2019', 'Estimate!!Total:!!Built 2000 to 2009',
    'Estimate!!Total:!!Built 1990 to 1999', 'Estimate!!Total:!!Built 1980 to 1989', 'Estimate!!Total:!!Built 1970 to 1979', 'Estimate!!Total:!!Built 1960 to 1969',
    'Estimate!!Total:!!Built 1950 to 1959', 'Estimate!!Total:!!Built 1940 to 1949', 'Estimate!!Total:!!Built 1939 or earlier'], start=1)}}
DP04_2024 = {'variables': {
    'DP04_0004E': {'label': 'Estimate!!HOUSING OCCUPANCY!!Total housing units!!Homeowner vacancy rate'},
    'DP04_0004PE': {'label': 'Percent!!HOUSING OCCUPANCY!!Total housing units!!Homeowner vacancy rate'},
    'DP04_0005E': {'label': 'Estimate!!HOUSING OCCUPANCY!!Total housing units!!Rental vacancy rate'},
    'DP04_0005PE': {'label': 'Percent!!HOUSING OCCUPANCY!!Total housing units!!Rental vacancy rate'},
}}
B25077_2024 = {'variables': {'B25077_001E': {'label': 'Estimate!!Median value (dollars)', 'concept': 'MEDIAN VALUE (DOLLARS)', 'universe': 'Owner-occupied housing units'}}}
B25103_2014 = {'variables': {
    'B25103_001E': {'label': 'Estimate!!Median real estate taxes paid!!Total', 'concept': 'MORTGAGE STATUS BY MEDIAN REAL ESTATE TAXES PAID (DOLLARS)'},
    'B25103_002E': {'label': 'Estimate!!Median real estate taxes paid!!Total!!Median real estate taxes paid for units with a mortgage'},
    'B25103_003E': {'label': 'Estimate!!Median real estate taxes paid!!Total!!Median real estate taxes paid for units without a mortgage'},
}}
B25103_2024 = {'variables': {
    'B25103_001E': {'label': 'Estimate!!Median real estate taxes paid --!!Total:', 'concept': 'Mortgage Status by Median Real Estate Taxes Paid (Dollars)'},
    'B25103_002E': {'label': 'Estimate!!Median real estate taxes paid --!!Total:!!Median real estate taxes paid for units with a mortgage'},
    'B25103_003E': {'label': 'Estimate!!Median real estate taxes paid --!!Total:!!Median real estate taxes paid for units without a mortgage'},
}}
B25064_2024 = {'variables': {'B25064_001E': {'label': 'Estimate!!Median gross rent', 'concept': 'MEDIAN GROSS RENT (DOLLARS)'}}}
# Real 2024 group metadata, in the API's order: NAME and GEO_ID come first, with every concept of the dataset (shortened here).
EVERY_CONCEPT = 'Allocation of Medicare Coverage;Allocation of Medicaid/Means-Tested Public Coverage;Unweighted Sample Count of the Population'
B25076_2024 = {'variables': {
    'NAME': {'label': 'Geographic Area Name', 'concept': EVERY_CONCEPT, 'universe': 'Owner-occupied housing units'},
    'GEO_ID': {'label': 'Geography', 'concept': EVERY_CONCEPT, 'universe': 'Owner-occupied housing units'},
    'B25076_001MA': {'label': 'Annotation of Margin of Error!!Lower value quartile (dollars)', 'concept': 'Lower Value Quartile (Dollars)', 'universe': 'Owner-occupied housing units'},
    'B25076_001E': {'label': 'Estimate!!Lower value quartile (dollars)', 'concept': 'Lower Value Quartile (Dollars)', 'universe': 'Owner-occupied housing units'},
}}

# Real 2024 responses.
TEXAS = [['NAME', 'B25077_001E', 'B25077_001M', 'B25077_001EA', 'B25064_001E', 'B25064_001M', 'B25064_001EA', 'state'],
         ['Texas', '283800', '738', None, '1403', '4', None, '48']]
TEXAS_PROFILE = [['NAME', 'DP04_0004E', 'DP04_0004M', 'DP04_0005E', 'DP04_0005M', 'state'], ['Texas', '1.1', '0.1', '7.7', '0.1', '48']]
JAM = [['NAME', 'B25077_001E', 'B25077_001M', 'B25077_001EA', 'B25077_001MA', 'B25064_001E', 'B25064_001EA', 'zip code tabulation area'],
       ['ZCTA5 10007', '2000001', '-333333333', '2,000,000+', '***', '3501', '3,500+', '10007']]

ZCTA_COUNTY = '\n'.join([
    '﻿OID_ZCTA5_20|GEOID_ZCTA5_20|NAMELSAD_ZCTA5_20|AREALAND_ZCTA5_20|AREAWATER_ZCTA5_20|MTFCC_ZCTA5_20|CLASSFP_ZCTA5_20|FUNCSTAT_ZCTA5_20|OID_COUNTY_20|GEOID_COUNTY_20|NAMELSAD_COUNTY_20|AREALAND_COUNTY_20|AREAWATER_COUNTY_20|MTFCC_COUNTY_20|CLASSFP_COUNTY_20|FUNCSTAT_COUNTY_20|AREALAND_PART|AREAWATER_PART',
    '||||||||27590114112812|01003|Baldwin County|4117656199|1132956041|G4020|H1|A|339765765|9272182',
    '221704258478005|78701|ZCTA5 78701|3906395|239536|G6350|B5|S|27590377912845|48453|Travis County|2574584400|80222169|G4020|H1|A|3906395|239536',
    '221704258478029|78737|ZCTA5 78737|94367373|4561|G6350|B5|S|27590476173259|48209|Hays County|1753033395|5054128|G4020|H1|A|67181773|0',
    '221704258478029|78737|ZCTA5 78737|94367373|4561|G6350|B5|S|27590377912845|48453|Travis County|2574584400|80222169|G4020|H1|A|27185600|4561',
])
DELINEATION = [
    ['Table with row headers in column A and column headers in row 3'],
    ['List 1. CORE BASED STATISTICAL AREAS (CBSAs), METROPOLITAN DIVISIONS, AND COMBINED STATISTICAL AREAS (CSAs), JULY 2023'],
    ['CBSA Code', 'Metropolitan Division Code', 'CSA Code', 'CBSA Title', 'Metropolitan/Micropolitan Statistical Area', 'Metropolitan Division Title',
     'CSA Title', 'County/County Equivalent', 'State Name', 'FIPS State Code', 'FIPS County Code', 'Central/Outlying County'],
    ['12420', '', '', 'Austin-Round Rock-San Marcos, TX', 'Metropolitan Statistical Area', '', '', 'Hays County', 'Texas', '48', '209', 'Central'],
    ['12420', '', '', 'Austin-Round Rock-San Marcos, TX', 'Metropolitan Statistical Area', '', '', 'Travis County', 'Texas', '48', '453', 'Central'],
]


def xlsx(rows):
    """A minimal .xlsx with the rows as shared strings, as Excel writes them."""
    strings = sorted({cell for row in rows for cell in row if cell})
    index = {s: i for i, s in enumerate(strings)}
    ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
    cells = ''.join(
        f'<row r="{r + 1}">' + ''.join(f'<c r="{chr(65 + c)}{r + 1}" t="s"><v>{index[v]}</v></c>' for c, v in enumerate(row) if v) + '</row>'
        for r, row in enumerate(rows))
    from xml.sax.saxutils import escape
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, 'w') as book:
        book.writestr('xl/sharedStrings.xml', f'<sst xmlns="{ns}">' + ''.join(f'<si><t>{escape(s)}</t></si>' for s in strings) + '</sst>')
        book.writestr('xl/worksheets/sheet1.xml', f'<worksheet xmlns="{ns}"><sheetData>{cells}</sheetData></worksheet>')
    return buffer.getvalue()


class Response(io.BytesIO):
    status = 200

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()


class FakeOpener:
    """Answers by URL substring; records every URL requested."""

    def __init__(self, routes):
        self.routes, self.urls = routes, []

    def __call__(self, request, timeout=None):
        url = request.full_url
        self.urls.append(url)
        for needle, answer in self.routes:
            if needle in url:
                answer = answer(url) if callable(answer) else answer
                if isinstance(answer, Exception):
                    raise answer
                return Response(answer if isinstance(answer, bytes) else json.dumps(answer).encode())
        raise HTTPError(url, 404, 'Not Found', {}, io.BytesIO(b'not found'))


def api(routes):
    opener = FakeOpener(routes)
    return acs.CensusApi(KEY, opener=opener, sleep=lambda s: None, pause=0, retry_delays=(0, 0)), opener


SMALL = (Table('B25077', 'prices', (Variable(('median value (dollars)',), 'median_home_value', median=True),)),
         Table('B25064', 'rent', (Variable(('median gross rent',), 'median_gross_rent', median=True),)),
         Table('DP04', 'rent', (Variable(('homeowner vacancy rate',), 'homeowner_vacancy_rate'), Variable(('rental vacancy rate',), 'rental_vacancy_rate'))))


def small_routes(texas=TEXAS):
    return [('/groups/B25077.json', B25077_2024), ('/groups/B25064.json', B25064_2024), ('/groups/DP04.json', DP04_2024),
            ('acs/acs5.json', {'dataset': [{'modified': '2025-12-11'}]}), ('acs/acs5/profile.json', {'dataset': [{'modified': '2025-12-11'}]}),
            ('acs5/profile?', TEXAS_PROFILE), ('acs/acs5?', texas)]


class Labels(unittest.TestCase):
    def test_label_paths_ignore_year_wording_and_punctuation(self):
        old = acs.label_path(B25119_2014['variables']['B25119_002E']['label'])
        new = acs.label_path(B25119_2024['variables']['B25119_002E']['label'])
        self.assertEqual(old, ('median household income in the past 12 months', 'owner occupied (dollars)'))
        self.assertEqual(new, ('median household income in the past 12 months', 'total', 'owner occupied (dollars)'))

    def test_the_same_variables_are_found_in_both_years(self):
        table = next(t for t in TABLES if t.group == 'B25119')
        self.assertEqual([r[:3] for r in acs.resolve(table, B25119_2014)], [r[:3] for r in acs.resolve(table, B25119_2024)])
        self.assertEqual(acs.resolve(table, B25119_2024)[0], ('B25119_002E', 'median_household_income_by_tenure', {'Tenure': 'Owner occupied'}, True))

    def test_real_estate_taxes_by_mortgage_status_in_every_period(self):
        table = next(t for t in TABLES if t.group == 'B25103')
        expected = [('B25103_001E', 'median_real_estate_taxes', {'Mortgage status': 'Total'}, True),
                    ('B25103_002E', 'median_real_estate_taxes', {'Mortgage status': 'With a mortgage'}, True),
                    ('B25103_003E', 'median_real_estate_taxes', {'Mortgage status': 'Without a mortgage'}, True)]
        self.assertEqual(sorted(acs.resolve(table, B25103_2014)), expected)
        self.assertEqual(sorted(acs.resolve(table, B25103_2024)), expected)

    def test_breakdowns_take_every_member_with_the_published_label(self):
        table = next(t for t in TABLES if t.group == 'B25034')
        members = [dims['Year structure built'] for _, _, dims, _ in acs.resolve(table, B25034_2024)]
        self.assertEqual(members[:3], ['Total', 'Built 2020 or later', 'Built 2010 to 2019'])
        self.assertEqual(len(members), 11)

    def test_profile_estimates_not_percents(self):
        table = next(t for t in TABLES if t.group == 'DP04')
        self.assertEqual([r[0] for r in acs.resolve(table, DP04_2024)], ['DP04_0004E', 'DP04_0005E'])

    def test_the_title_is_the_tables_own_concept_not_the_datasets_list(self):
        self.assertEqual(acs.table_concept(B25076_2024, 'B25076'), ('Lower Value Quartile (Dollars)', 'Owner-occupied housing units'))
        self.assertEqual(acs.table_concept(B25077_2024, 'B25077'), ('MEDIAN VALUE (DOLLARS)', 'Owner-occupied housing units'))
        self.assertEqual(acs.table_concept({'variables': {'NAME': B25076_2024['variables']['NAME']}}, 'B25076'), (None, None))
        self.assertEqual(acs.table_concept(None, 'B25076'), (None, None))

    def test_published_titles_skip_dataset_lists_stored_by_earlier_imports(self):
        stored = [(2014, 'Lower Value Quartile (Dollars)'), (2019, EVERY_CONCEPT.title()), (2024, EVERY_CONCEPT.title())]
        self.assertEqual(acs.table_title(stored), 'Lower Value Quartile (Dollars)')
        self.assertEqual(acs.table_title([(2019, 'Old'), (2024, 'New')]), 'New')
        self.assertIsNone(acs.table_title([(2024, EVERY_CONCEPT), (2019, None)]))

    def test_a_missing_or_ambiguous_label_stops_the_table(self):
        with self.assertRaisesRegex(acs.TableError, 'matches 0'):
            acs.resolve(Table('B25077', 'prices', (Variable(('median price',), 'x'),)), B25077_2024)
        with self.assertRaisesRegex(acs.TableError, 'matches 2'):
            acs.resolve(Table('DP04', 'rent', (Variable(('vacancy rate',), 'x'),)), {'variables': {
                'DP04_0004E': {'label': 'Estimate!!A!!vacancy rate'}, 'DP04_0005E': {'label': 'Estimate!!B!!vacancy rate'}}})
        with self.assertRaisesRegex(acs.TableError, 'not published'):
            acs.resolve(SMALL[0], {'variables': {}})


class Values(unittest.TestCase):
    def test_open_ended_medians_keep_the_published_bound(self):
        header, row = JAM
        values = dict(zip(header, row))
        self.assertEqual(acs.parse_value(values['B25077_001E'], values['B25077_001EA']), (2000000.0, '+'))
        self.assertEqual(acs.parse_value(values['B25064_001E'], values['B25064_001EA']), (3500.0, '+'))
        self.assertIsNone(acs.parse_moe(values['B25077_001M']))

    def test_special_values_are_unavailable_with_a_status(self):
        self.assertEqual(acs.parse_value('-666666666'), (None, 'n'))
        self.assertEqual(acs.parse_value('-888888888'), (None, 'x'))
        self.assertEqual(acs.parse_value(None), (None, 'n'))
        self.assertEqual(acs.parse_value('283800'), (283800.0, None))
        self.assertEqual(acs.parse_moe('738'), 738.0)
        self.assertIsNone(acs.parse_moe('-555555555'))


class Api(unittest.TestCase):
    def test_retries_rate_limits_then_succeeds_and_never_reveals_the_key(self):
        calls = []

        def flaky(url):
            calls.append(url)
            return HTTPError(url, 429, 'Too Many', {}, io.BytesIO(b'slow down')) if len(calls) == 1 else TEXAS
        client, opener = api([('acs/acs5?', flaky)])
        self.assertEqual(client.json('2024/acs/acs5', {'get': 'NAME', 'for': 'state:48'}), TEXAS)
        self.assertEqual(len(calls), 2)
        self.assertIn(f'key={KEY}', opener.urls[0])
        self.assertIn('for=state:48', opener.urls[0])

        echo, _ = api([('acs/acs5?', lambda url: HTTPError(url, 400, 'Bad', {}, io.BytesIO(f'error: unknown variable in {url}'.encode())))])
        with self.assertRaises(acs.ApiError) as raised:
            echo.json('2024/acs/acs5', {'get': 'X', 'for': 'state:48'})
        self.assertNotIn(KEY, str(raised.exception))
        self.assertIn('<key>', str(raised.exception))

    def test_metadata_requests_do_not_send_the_key_and_downloads_stay_on_census_hosts(self):
        client, opener = api([('/groups/B25077.json', B25077_2024)])
        client.group(2024, 'acs/acs5', 'B25077')
        self.assertNotIn('key=', opener.urls[0])
        with self.assertRaises(acs.ApiError):
            client.download('https://example.com/file.txt')

    def test_the_key_is_read_from_the_environment_or_env_file(self):
        with tempfile.TemporaryDirectory() as folder:
            env = Path(folder) / '.env'
            env.write_text('# comment\nCENSUS_API_KEY=abc123\n', encoding='utf-8')
            self.assertEqual(acs.api_key({}, env), 'abc123')
            self.assertEqual(acs.api_key({'CENSUS_API_KEY': 'fromenv'}, env), 'fromenv')
            self.assertIsNone(acs.api_key({}, Path(folder) / 'missing'))


class Storage(unittest.TestCase):
    def setUp(self):
        self.db = acs.connect(Path(':memory:'))
        self.addCleanup(self.db.close)

    def run_update(self, texas=TEXAS, force=False):
        client, opener = api(small_routes(texas))
        original = acs.TABLES
        acs.TABLES = SMALL
        try:
            return acs.update(self.db, client, [2024], ['state'], force=force, now=lambda: '2026-11-20T00:00:00+00:00'), opener
        finally:
            acs.TABLES = original

    def test_imports_values_with_margins_and_skips_unchanged_periods(self):
        results, _ = self.run_update()
        self.assertEqual(results[0][2], 'imported')
        rows = self.db.execute("SELECT grp, metric, value, status, moe, unit, vintage FROM observations WHERE geo_id = 'us-state-48' ORDER BY metric").fetchall()
        self.assertEqual(rows, [
            ('DP04', 'homeowner_vacancy_rate', 1.1, None, 0.1, 'Percent', '2024'),
            ('B25064', 'median_gross_rent', 1403.0, None, 4.0, 'Dollars', '2024'),
            ('B25077', 'median_home_value', 283800.0, None, 738.0, 'Dollars', '2024'),
            ('DP04', 'rental_vacancy_rate', 7.7, None, 0.1, 'Percent', '2024'),
        ])
        self.assertEqual(self.db.execute("SELECT name, level FROM geographies WHERE geo_id = 'us-state-48'").fetchone(), ('Texas', 'state'))
        again, opener = self.run_update()
        self.assertEqual(again[0][2], 'unchanged')
        self.assertFalse(any('for=' in url for url in opener.urls))

    def test_a_forced_import_applies_only_the_differences(self):
        self.run_update()
        version = acs.get_meta(self.db, 'data_version')
        revised = [TEXAS[0], ['Texas', '284000', '740', None, '1403', '4', None, '48']]
        results, _ = self.run_update(revised, force=True)
        self.assertEqual(results[0][3]['updated'], 1)
        self.assertEqual(results[0][3]['inserted'], 0)
        self.assertNotEqual(acs.get_meta(self.db, 'data_version'), version)
        self.assertEqual(self.db.execute("SELECT count(*) FROM observations").fetchone()[0], 4)

    def test_recorded_releases_are_periods_complete_at_every_level(self):
        rows = [(2024, level, 'def', 'm24', None) for level in acs.LEVELS]
        rows += [(2019, level, 'def', 'm19', None) for level in list(acs.LEVELS)[1:]]  # one level never imported
        rows += [(2014, level, 'def', 'm14', 'HTTP 503' if level == 'state' else None) for level in acs.LEVELS]  # one failed
        with self.db:
            self.db.executemany('INSERT INTO imports (year, level, definition, modified, error) VALUES (?, ?, ?, ?, ?)', rows)
        self.assertEqual(acs.releases(self.db), {'2024': ['m24', 'def']})

    def test_the_daily_check_compares_catalogue_dates_with_the_recorded_releases(self):
        datasets = sorted({table.dataset for table in TABLES})

        class Catalogue:  # the Census Bureau's dataset catalogue (no key)
            dates = {2014: 'a', 2019: 'b', 2024: 'c'}

            def dataset_modified(self, year, dataset):
                return f'{self.dates[year]}-{dataset}' if year in self.dates else None
        catalogue = Catalogue()

        def marker(year):
            return ['|'.join(f'{catalogue.dates[year]}-{dataset}' for dataset in datasets), acs.definition_hash()]
        recorded = {str(year): marker(year) for year in (2014, 2019, 2024)}
        self.assertEqual(acs.changes(None, catalogue), ['no import recorded yet'])
        with mock.patch.object(acs, 'latest_year', lambda api: 2024):
            self.assertEqual(acs.changes(recorded, catalogue), [])
            catalogue.dates[2024] = 'revised'
            self.assertEqual(acs.changes(recorded, catalogue), [f'2024: republished ({marker(2024)[0]})'])
            catalogue.dates[2024] = 'c'
            self.assertEqual(acs.changes({**recorded, '2024': [marker(2024)[0], 'older']}, catalogue), ['2024: definition changed'])
        catalogue.dates.update({2015: 'e', 2020: 'f', 2025: 'g'})
        with mock.patch.object(acs, 'latest_year', lambda api: 2025):  # December's release: three new 5-year periods
            self.assertEqual(acs.changes(recorded, catalogue), [f'{year}: new period (or not imported yet)' for year in (2015, 2020, 2025)])

    def test_a_failed_period_is_recorded_and_retried(self):
        client, _ = api([('acs/acs5.json', lambda url: HTTPError(url, 503, 'down', {}, io.BytesIO(b'')))])
        results = acs.update(self.db, client, [2024], ['state'], now=lambda: 'now')
        self.assertEqual(results[0][2], 'failed')
        self.assertIn('HTTP 503', self.db.execute('SELECT error FROM imports').fetchone()[0])


class Hierarchy(unittest.TestCase):
    def test_zip_areas_belong_to_the_county_with_most_of_their_land(self):
        counties = acs.zcta_counties(ZCTA_COUNTY)
        self.assertEqual(counties['78701'], ('48453', 1.0))
        self.assertEqual(counties['78737'], ('48209', round(67181773 / 94367373, 4)))
        self.assertNotIn('', counties)

    def test_counties_belong_to_their_metro_area(self):
        self.assertEqual(acs.county_cbsas(acs.xlsx_rows(xlsx(DELINEATION))), {'48209': '12420', '48453': '12420'})


class Export(unittest.TestCase):
    def test_publishes_areas_with_every_containing_area_and_a_place_index(self):
        db = acs.connect(Path(':memory:'))
        self.addCleanup(db.close)
        acs.store_hierarchy(db, acs.zcta_counties(ZCTA_COUNTY), acs.county_cbsas(acs.xlsx_rows(xlsx(DELINEATION))))
        rows = {
            'zcta': [('us-zcta-78701', '78701', '78701', None, 'B25077', 'median_home_value', {}, 2000000.0, '+', None, 'Dollars')],
            'county': [('us-county-48453', '48453', 'Travis County, Texas', '48', 'B25077', 'median_home_value', {}, 523000.0, None, 6613.0, 'Dollars')],
            'cbsa': [('us-cbsa-12420', '12420', 'Austin-Round Rock-San Marcos, TX Metro Area', None, 'B25077', 'median_home_value', {}, 465000.0, None, 2494.0, 'Dollars')],
            'place': [('us-place-4805000', '4805000', 'Austin city, Texas', '48', 'B25077', 'median_home_value', {}, 555300.0, None, 8017.0, 'Dollars')],
            'state': [('us-state-48', '48', 'Texas', '48', 'B25077', 'median_home_value', {}, 283800.0, None, 738.0, 'Dollars')],
            'nation': [('us-nation', '1', 'United States', None, 'B25077', 'median_home_value', {}, 332700.0, None, 236.0, 'Dollars')],
        }
        for level, data in rows.items():
            acs.store_level(db, 2024, level, data, 'now')
        with db:
            db.execute("INSERT INTO tables VALUES ('B25077', 2024, 'acs/acs5', 'prices', ?, 'Owner-occupied housing units', '[]', NULL)", (EVERY_CONCEPT.title(),))
            db.execute("INSERT INTO tables VALUES ('B25077', 2019, 'acs/acs5', 'prices', 'Median Value (Dollars)', 'Owner-occupied housing units', '[]', NULL)")
        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder)
            version = acs.export(db, out)
            manifest = json.loads((out / 'manifest.json').read_text(encoding='utf-8'))
            self.assertIn('not endorsed or certified by the Census Bureau', manifest['attribution'])
            self.assertEqual(manifest['datasets'][0]['url'], 'https://data.census.gov/table/ACSDT5Y2024.B25077')
            self.assertEqual((manifest['datasets'][0]['title'], manifest['datasets'][0]['years']), ('Median Value (Dollars)', [2019, 2024]))
            zcta = json.loads((out / 'v' / version / 'geo' / 'us-zcta-78701.json').read_text(encoding='utf-8'))
            self.assertEqual(zcta['parents'], ['us-county-48453', 'us-cbsa-12420', 'us-state-48', 'us-nation'])
            self.assertEqual(zcta['series'][0]['points'], [['2024', 2000000, '+', None]])
            self.assertEqual(zcta['series'][0]['boundaries'], '2020')
            place = json.loads((out / 'v' / version / 'geo' / 'us-place-4805000.json').read_text(encoding='utf-8'))
            self.assertEqual((place['name'], place['parents']), ('Austin city', ['us-state-48', 'us-nation']))
            self.assertEqual(json.loads((out / 'v' / version / 'places' / '48.json').read_text(encoding='utf-8')), [{'id': 'us-place-4805000', 'name': 'Austin city'}])
            published = ''.join(p.read_text(encoding='utf-8') for p in out.rglob('*.json'))
            self.assertNotIn(KEY, published)
            self.assertIsNone(acs.export(db, out))
        self.assertEqual(acs.lookup(db, '78701', 'Austin', 'TX'),
                         ['us-zcta-78701', 'us-county-48453', 'us-cbsa-12420', 'us-state-48', 'us-nation', 'us-place-4805000'])


class Registry(unittest.TestCase):
    def test_every_metric_has_a_label_and_tables_are_unique(self):
        from sources.acs.datasets import METRICS
        groups = [t.group for t in TABLES]
        self.assertEqual(len(groups), len(set(groups)))
        for table in TABLES:
            for metric in [table.metric] if table.breakdown else [v.metric for v in table.variables]:
                self.assertIn(metric, METRICS)

    def test_default_periods_do_not_overlap(self):
        self.assertEqual(acs.default_years(2024), [2014, 2019, 2024])


if __name__ == '__main__':
    unittest.main()
