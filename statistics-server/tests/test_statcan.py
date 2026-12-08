import io
import json
import tempfile
import unittest
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError

from shared import publishing
from sources.statcan import importer as sc
from sources.statcan.datasets import CENSUS_COUNTS, Dataset, census

# Excerpts copied verbatim from Statistics Canada's full-table CSV downloads.
NHPI_HEADER = '"REF_DATE","GEO","DGUID","New housing price indexes","UOM","UOM_ID","SCALAR_FACTOR","SCALAR_ID","VECTOR","COORDINATE","VALUE","STATUS","SYMBOL","TERMINATED","DECIMALS"'
NHPI_ROWS = [
    '"1981-01","Canada","2016A000011124","Total (house and land)","Index, 201612=100","347","units","0","v111955442","1.1","38.2","","","","1"',
    '"1981-01","Canada","2016A000011124","House only","Index, 201612=100","347","units","0","v111955443","1.2","36.1","","","","1"',
    '"1981-01","Canada","2016A000011124","Land only","Index, 201612=100","347","units","0","v111955444","1.3","40.6","E","","","1"',
    '"2026-10","Toronto, Ontario","2011S0503535","Total (house and land)","Index, 201612=100","347","units","0","v111955499","20.1","104.7","","","","1"',
    '"2026-10","Toronto, Ontario","2011S0503535","Land only","Index, 201612=100","347","units","0","v111955501","20.3","112.0","E","","","1"',
    '"2026-10","Saint John, Fredericton, and Moncton, New Brunswick","","Total (house and land)","Index, 201612=100","347","units","0","v111955469","10.1","120.2","","","","1"',
    '"2026-10","Ottawa-Gatineau, Ontario part, Ontario/Quebec","2011S050335505","Total (house and land)","Index, 201612=100","347","units","0","v111955493","18.1","161.9","","","","1"',
]
FSA_CSV = '\n'.join([
    'REF_DATE,GEO,DGUID,Coordinate,"Population and dwelling counts (3):Population, 2021[1]",Symbol,"Population and dwelling counts (3):Total private dwellings, 2021[2]",Symbol,"Population and dwelling counts (3):Private dwellings occupied by usual residents, 2021[3]",Symbol',
    '2021,Canada,2021A000011124,1,36991981,,16284235,,14978941,',
    '2021,A0A,2021A0011A0A,2,44930,,26102,,19752,',
    '2021,N6A,2021A0011N6A,1068,13810,,9768,,7354,',
    '', '',
    '"Footnotes:"',
])
DA_CSV = '\n'.join([
    '"REF_DATE","GEO","DGUID","Coordinate","Population and dwelling counts (5): Population, 2021 [1]","Symbols","Population and dwelling counts (5): Total private dwellings, 2021 [2]","Symbols","Population and dwelling counts (5): Private dwellings occupied by usual residents, 2021 [3]","Symbols","Population and dwelling counts (5): Land area in square kilometres, 2021 [4]","Symbols","Population and dwelling counts (5): Population density per square kilometre, 2021 [5]","Symbols"',
    '"2021","Canada","2021A000011124","1","36991981",,"16284235",,"14978941",,"8788702.80",,"4.2",',
    '"2021","Newfoundland and Labrador","2021A000210","2","510550",,"269184",,"223253",,"358170.37",,"1.4",',
    '"2021","Division No.  1","2021A00031001","3","271878",,"135137",,"117178",,"9104.58",,"29.9",',
    '"2021","Admirals Beach","2021A00051001186","4","97",,"76",,"48",,"24.20",,"4.0",',
    '"2021","10010725","2021S051210010725","5","97",,"76",,"48",,"24.20",,"4.0",',
])
DA_METADATA = '\n'.join([
    '"Cube Title","Product Id","CANSIM Id",URL,"Cube Notes","Archive Status",Frequency,"Start Reference Period","End Reference Period","Total number of dimensions",Universe,"Variable List"',
    '"Population and dwelling counts: Canada, provinces and territories, census subdivisions and dissemination areas","98100015",,"https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=9810001501",1,"CURRENT - a cube available to the public and that is current","Occasional","2021-01-01","2021-01-01","2","All persons, 2021 Census – 100% data","Population and dwelling counts (5)"',
    '',
    '"Dimension ID","Dimension name","Dimension Notes","Dimension Correction Notes","Dimension Definitions"',
    '"1","Geographic name",,,""',
    '"2","Population and dwelling counts (5)",,,""',
    '',
    '"Dimension ID","Member Name","Classification Code","Member ID","Parent Member ID",Terminated,"Member Notes","Member Correction Notes","Member Geo Attribute Keys","Member Definitions"',
    '"1","Canada","[11124]","1","","",2,,3;4;5;9;10;15;12;16,',
    '"1","Newfoundland and Labrador","[10]","2","1","",,,3;4;5;9;10;15;12;16,',
    '"1","Division No.  1","[1001]","3","2","",,,3;4;5;9;10;15;12;16,',
    '"1","Admirals Beach","[1001186]","4","3","",,,3;4;5;9;10;15;12;16,',
    '"1","10010725","[10010725]","5","4","",,,3;4;5;9;10;15;12;16,',
    '"1","Aquaforte","[1001144]","6","3","",,,3;4;5;9;10;15;12;16,',
    '',
])

NHPI = Dataset(18100205, 'prices', measure='New housing price indexes', metrics={
    'Total (house and land)': 'new_housing_price_index', 'House only': 'new_housing_price_index_house',
    'Land only': 'new_housing_price_index_land'})
FSA_TABLE = census(98100019, 'population', CENSUS_COUNTS, hierarchy=True)
DA_TABLE = census(98100015, 'population', CENSUS_COUNTS, hierarchy=True)


def nhpi(*rows):
    return io.StringIO('\n'.join([NHPI_HEADER, *rows]))


def table_zip(pid, data, metadata=DA_METADATA):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, 'w') as bundle:
        bundle.writestr(f'{pid}.csv', '﻿' + data)
        bundle.writestr(f'{pid}_MetaData.csv', '﻿' + metadata)
    return buffer.getvalue()


class Database(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.root = Path(self.folder.name)
        self.db = sc.connect(self.root / 'statcan.sqlite')

    def tearDown(self):
        self.db.close()
        self.folder.cleanup()

    def values(self, pid=None):
        query = 'SELECT geo_id, metric, ref_date, value, status FROM observations'
        return set(self.db.execute(query + (' WHERE product_id = ?' if pid else ''), (pid,) if pid else ()))


class GeographyTests(unittest.TestCase):
    def test_dguids_become_stable_ids_by_level(self):
        self.assertEqual(sc.geography('2016A000011124'), ('ca-country', 'country', '11124', '2016'))
        self.assertEqual(sc.geography('2021A000235'), ('ca-pr-35', 'province', '35', '2021'))
        self.assertEqual(sc.geography('2011S0503535')[:2], ('ca-cma-535', 'census_metropolitan_area'))
        self.assertEqual(sc.geography('2021S05079320001.00')[:2], ('ca-ct-9320001.00', 'census_tract'))
        self.assertEqual(sc.geography('2021S051210010725')[:2], ('ca-da-10010725', 'dissemination_area'))
        self.assertEqual(sc.geography('2021A0011N6A')[:2], ('ca-fsa-N6A', 'forward_sortation_area'))

    def test_provincial_parts_share_one_id_whatever_schema_the_table_used(self):
        self.assertEqual(sc.geography('2011S050335505')[:2], ('ca-cmapart-35505', 'cma_part'))
        self.assertEqual(sc.geography('2021S050524505')[:2], ('ca-cmapart-24505', 'cma_part'))

    def test_missing_or_malformed_identifiers_are_not_guessed(self):
        for dguid in ('', '2475028', '2021X00011'):
            self.assertIsNone(sc.geography(dguid))


class ReaderTests(unittest.TestCase):
    def test_long_tables_keep_values_statuses_units_and_skip_rows_without_an_area(self):
        reader = sc.TableReader(NHPI, nhpi(*NHPI_ROWS))
        rows = [o for o, _ in reader.rows()]
        self.assertIn(('ca-country', 'new_housing_price_index_land', '{}', '1981-01', 40.6, 'E', 'Index, 201612=100', '2016'), rows)
        self.assertIn(('ca-cmapart-35505', 'new_housing_price_index', '{}', '2026-10', 161.9, None, 'Index, 201612=100', '2011'), rows)
        self.assertEqual(len(rows), 6)
        self.assertEqual(reader.skipped, {'no usable geographic identifier (DGUID)': 1})
        self.assertEqual(reader.geographies['ca-cma-535'][2], 'Toronto, Ontario')

    def test_wide_census_tables_take_the_year_from_the_measure_and_ignore_footnotes(self):
        rows = [o for o, _ in sc.TableReader(FSA_TABLE, io.StringIO(FSA_CSV)).rows()]
        self.assertIn(('ca-fsa-N6A', 'population', '{}', '2021', 13810.0, None, 'Persons', '2021'), rows)
        self.assertIn(('ca-fsa-N6A', 'occupied_private_dwellings', '{}', '2021', 7354.0, None, 'Number', '2021'), rows)
        self.assertEqual(len(rows), 9)

    def test_values_without_a_number_keep_their_status_and_scale_factors_apply(self):
        row = NHPI_ROWS[0].replace('"38.2",""', '"","x"')
        scaled = NHPI_ROWS[1].replace('"units","0"', '"thousands","3"')
        rows = [o for o, _ in sc.TableReader(NHPI, nhpi(row, scaled)).rows()]
        self.assertEqual(rows[0][3:6], ('1981-01', None, 'x'))
        self.assertEqual(rows[1][4], 36100.0)

    def test_a_changed_table_stops_instead_of_mixing_series(self):
        with self.assertRaisesRegex(sc.TableError, 'dimensions not in its definition'):
            sc.TableReader(Dataset(18100205, 'prices', metric='x'), nhpi(*NHPI_ROWS))
        with self.assertRaisesRegex(sc.TableError, 'no longer has dimensions'):
            sc.TableReader(Dataset(18100205, 'prices', metric='x', breakdown=('New housing price indexes', 'Tenure')), nhpi())
        gone = Dataset(18100205, 'prices', metric='new_housing_price_index', keep={'New housing price indexes': ('Total (house and land)', 'Lot only')})
        with self.assertRaisesRegex(sc.TableError, 'no longer has members'):
            list(sc.TableReader(gone, nhpi(*NHPI_ROWS)).rows())

    def test_labels_are_compared_without_dash_or_space_variants(self):
        self.assertEqual(sc.clean('Total – Household type  x '), 'Total - Household type x')
        self.assertEqual(sc.dimension_name('Household type including census family structure  (11)'),
                         'Household type including census family structure')
        self.assertEqual(sc.dimension_name('Statistics (3C)'), 'Statistics')

    def test_geography_parents_come_from_the_metadata_members(self):
        self.assertEqual(sc.geography_parents(io.StringIO(DA_METADATA)), {'2': '1', '3': '2', '4': '3', '5': '4', '6': '3'})


class StorageTests(Database):
    def test_imports_are_incremental_and_never_duplicate(self):
        first = sc.store_table(self.db, NHPI, nhpi(*NHPI_ROWS), release_time='a', now='t1')
        self.assertEqual((first['inserted'], first['updated'], first['removed']), (6, 0, 0))
        version = publishing.get_meta(self.db, 'data_version')
        again = sc.store_table(self.db, NHPI, nhpi(*NHPI_ROWS), release_time='a', now='t2')
        self.assertEqual((again['inserted'], again['updated'], again['removed']), (0, 0, 0))
        self.assertEqual(publishing.get_meta(self.db, 'data_version'), version)
        revised = [row.replace('"104.7"', '"104.9"') for row in NHPI_ROWS[:-1]]
        change = sc.store_table(self.db, NHPI, nhpi(*revised), release_time='b', now='t3')
        self.assertEqual((change['inserted'], change['updated'], change['removed']), (0, 1, 1))
        self.assertIn(('ca-cma-535', 'new_housing_price_index', '2026-10', 104.9, None), self.values())
        self.assertEqual(self.db.execute('SELECT count(*) FROM observations').fetchone()[0], 5)
        self.assertGreater(int(publishing.get_meta(self.db, 'data_version')), int(version))

    def test_terminated_series_only_fill_values_the_current_series_lacks(self):
        rents = Dataset(34100133, 'rent', metric='average_rent', breakdown=('Type of structure', 'Type of unit'))
        csv_text = '\n'.join([
            '"REF_DATE","GEO","DGUID","Type of structure","Type of unit","UOM","UOM_ID","SCALAR_FACTOR","SCALAR_ID","VECTOR","COORDINATE","VALUE","STATUS","SYMBOL","TERMINATED","DECIMALS"',
            '"1987","Kentville, Nova Scotia","2011S0504210","Apartment structures of six units and over","Bachelor units","Dollars","81","units","0","v3824608","11.4.1","","..","","","0"',
            '"1987","Kentville, Nova Scotia","2011S0504210","Apartment structures of six units and over","Bachelor units","Dollars","81","units","0","v3824559","12.4.1","292","","","t","0"',
            '"1987","Abbotsford-Mission, British Columbia","2011S0503932","Apartment structures of six units and over","Bachelor units","Dollars","81","units","0","v3824465","159.4.1","286","","","","0"',
            '"1987","Abbotsford-Mission, British Columbia","2011S0503932","Apartment structures of six units and over","Bachelor units","Dollars","81","units","0","v3824603","160.4.1","","F","","t","0"',
            '"1988","Kentville, Nova Scotia","2011S0504210","Apartment structures of six units and over","Bachelor units","Dollars","81","units","0","v3824608","11.4.1","","..","","","0"',
        ])
        counts = sc.store_table(self.db, rents, io.StringIO(csv_text), now='t')
        self.assertEqual(self.values(), {('ca-cma-210', 'average_rent', '1987', 292.0, None),
                                         ('ca-cma-932', 'average_rent', '1987', 286.0, None),
                                         ('ca-cma-210', 'average_rent', '1988', None, '..')})
        self.assertEqual(counts['skipped'], {'duplicates of a current series (terminated series)': 1,
                                             'current series without a value, filled by a terminated series': 1})

    def test_a_failed_table_keeps_its_previous_values(self):
        sc.store_table(self.db, NHPI, nhpi(*NHPI_ROWS), now='t1')
        gone = Dataset(18100205, 'prices', metric='new_housing_price_index', keep={'New housing price indexes': ('Lot only',)})
        with self.assertRaises(sc.TableError):
            sc.store_table(self.db, gone, nhpi(*NHPI_ROWS[:2]), now='t2')
        self.assertEqual(len(self.values()), 6)

    def test_hierarchy_tables_link_areas_and_postal_codes_resolve(self):
        sc.store_table(self.db, DA_TABLE, io.StringIO(DA_CSV), io.StringIO(DA_METADATA), now='t')
        sc.store_table(self.db, FSA_TABLE, io.StringIO(FSA_CSV), now='t')
        self.assertEqual(sc.ancestors(self.db, 'ca-da-10010725'), ['ca-csd-1001186', 'ca-cd-1001', 'ca-pr-10', 'ca-country'])
        found = sc.lookup(self.db, 'a0a 1a0', city='Admirals beach')
        self.assertEqual(found['fsa'], {'id': 'ca-fsa-A0A', 'name': 'A0A'})
        self.assertEqual(found['subdivisions'], [{'id': 'ca-csd-1001186', 'name': 'Admirals Beach',
                                                  'within': ['ca-cd-1001', 'ca-pr-10', 'ca-country']}])
        self.assertEqual(sc.lookup(self.db, 'A0A1A0', city='Admirals Beach', province='ON')['subdivisions'], [])
        with self.assertRaises(ValueError):
            sc.lookup(self.db, 'D1A 1A1')

    def test_hierarchy_names_replace_names_from_other_tables(self):
        sc.store_table(self.db, NHPI, nhpi(NHPI_ROWS[0]), now='t')
        sc.store_table(self.db, DA_TABLE, io.StringIO(DA_CSV), io.StringIO(DA_METADATA), now='t')
        self.assertEqual(self.db.execute("SELECT name, dguid FROM geographies WHERE geo_id = 'ca-country'").fetchone(),
                         ('Canada', '2021A000011124'))


class FakeWds:
    """Serves real-format WDS answers; records what was requested."""

    def __init__(self, tables, releases):
        self.tables, self.releases, self.requests, self.failures = tables, releases, [], {}

    def __call__(self, request, timeout):
        url = request.full_url
        self.requests.append(url)
        if self.failures.get(url):
            code = self.failures[url].pop(0)
            raise HTTPError(url, code, 'error', {}, None)
        if url.endswith('/getAllCubesListLite'):
            return io.BytesIO(json.dumps([{'productId': pid, 'cubeTitleEn': f'Table {pid}', 'releaseTime': release}
                                          for pid, release in self.releases.items()]).encode())
        if '/getFullTableDownloadCSV/' in url:
            pid = url.split('/')[-2]
            return io.BytesIO(json.dumps({'status': 'SUCCESS', 'object': f'https://www150.statcan.gc.ca/n1/tbl/csv/{pid}-eng.zip'}).encode())
        pid = int(url.rsplit('/', 1)[1].split('-')[0])
        return io.BytesIO(self.tables[pid])


class UpdateTests(Database):
    def setUp(self):
        super().setUp()
        self.fake = FakeWds({18100205: table_zip(18100205, '\n'.join([NHPI_HEADER, *NHPI_ROWS])),
                             98100015: table_zip(98100015, DA_CSV)},
                            {18100205: '2026-11-18T08:30', 98100015: '2022-02-09T08:30'})
        self.sleeps = []
        self.wds = sc.Wds(opener=self.fake, sleep=self.sleeps.append)
        quiet = patch.object(sc, 'log', lambda message: None)
        quiet.start()
        self.addCleanup(quiet.stop)

    def run_update(self, **options):
        return {pid: outcome for pid, outcome, _ in sc.update(self.db, self.wds, [NHPI, DA_TABLE], self.root / 'downloads', pause=0, **options)}

    def downloads(self):
        return [url for url in self.fake.requests if url.endswith('-eng.zip')]

    def test_only_released_tables_are_downloaded_again(self):
        self.assertEqual(self.run_update(), {18100205: 'imported', 98100015: 'imported'})
        self.assertEqual(self.db.execute('SELECT frequency FROM datasets WHERE product_id = 98100015').fetchone(), ('Occasional',))
        self.assertEqual(self.run_update(), {18100205: 'unchanged', 98100015: 'unchanged'})
        self.assertEqual(len(self.downloads()), 2)
        self.fake.releases[18100205] = '2026-12-17T08:30'
        self.assertEqual(self.run_update(), {18100205: 'imported', 98100015: 'unchanged'})
        self.assertEqual(self.run_update(force=True), {18100205: 'imported', 98100015: 'imported'})
        self.assertFalse(any((self.root / 'downloads').iterdir()))

    def test_server_errors_are_retried_and_a_failed_table_does_not_stop_the_others(self):
        listing = f'{sc.WDS}/getAllCubesListLite'
        self.fake.failures[listing] = [503]
        self.fake.failures['https://www150.statcan.gc.ca/n1/tbl/csv/18100205-eng.zip'] = [404]
        self.assertEqual(self.run_update(), {18100205: 'failed', 98100015: 'imported'})
        self.assertEqual(self.sleeps, [5])
        error = self.db.execute('SELECT error FROM datasets WHERE product_id = 18100205').fetchone()[0]
        self.assertIn('HTTP 404', error)
        self.assertEqual(self.run_update(), {18100205: 'imported', 98100015: 'unchanged'})  # a failed table is tried again

    def test_tables_removed_from_the_registry_are_deleted(self):
        retired = Dataset(34100127, 'rent', metric='rental_vacancy_rate')
        header = '"REF_DATE","GEO","DGUID","UOM","UOM_ID","SCALAR_FACTOR","SCALAR_ID","VECTOR","COORDINATE","VALUE","STATUS","SYMBOL","TERMINATED","DECIMALS"'
        row = '"2025","Barrie, Ontario","2011S0503568","Rate","257","units","0","v42135448","32","4.2","","","","1"'
        sc.store_table(self.db, retired, io.StringIO(f'{header}\n{row}'), now='t')
        version = publishing.get_meta(self.db, 'data_version')
        results = sc.update(self.db, self.wds, [NHPI], self.root / 'downloads', pause=0)
        self.assertIn((34100127, 'removed', 'no longer in sources/statcan/datasets.py'), results)
        self.assertEqual(self.db.execute('SELECT count(*) FROM observations WHERE product_id = 34100127').fetchone()[0], 0)
        self.assertIsNone(self.db.execute('SELECT 1 FROM datasets WHERE product_id = 34100127').fetchone())
        self.assertGreater(int(publishing.get_meta(self.db, 'data_version')), int(version))

    def test_the_daily_check_follows_the_same_rules_without_the_database(self):
        def changes(recorded, specs=(NHPI, DA_TABLE)):
            return sc.changes(recorded, self.wds, list(specs))
        self.assertEqual(changes(None), ['no import recorded yet'])
        self.run_update()
        recorded = sc.releases(self.db)
        self.assertEqual(recorded, {'18100205': ['2026-11-18T08:30', sc.definition_hash(NHPI)],
                                    '98100015': ['2022-02-09T08:30', sc.definition_hash(DA_TABLE)]})
        self.fake.requests.clear()
        self.assertEqual(changes(recorded), [])
        self.assertEqual(self.fake.requests, [f'{sc.WDS}/getAllCubesListLite'])  # one request, nothing downloaded
        self.fake.releases[18100205] = '2026-12-17T08:30'
        self.assertEqual(changes(recorded), ['released (or not imported yet): 18-10-0205-01'])
        self.assertEqual(changes(recorded, [NHPI]), ['released (or not imported yet): 18-10-0205-01', 'no longer imported: 98-10-0015-01'])
        self.fake.releases[18100205] = '2026-11-18T08:30'
        with patch.object(sc, 'PARSER_VERSION', sc.PARSER_VERSION + 1):
            self.assertEqual(changes(recorded), ['definition changed: 18-10-0205-01, 98-10-0015-01'])
        # A table that failed is left out of the recorded releases, so the next check reports it again.
        self.fake.releases[18100205] = '2026-12-17T08:30'
        self.fake.failures['https://www150.statcan.gc.ca/n1/tbl/csv/18100205-eng.zip'] = [404]
        self.run_update()
        self.assertNotIn('18100205', sc.releases(self.db))
        self.assertEqual(changes(sc.releases(self.db)), ['released (or not imported yet): 18-10-0205-01'])

    def test_tables_wds_does_not_know_are_reported(self):
        del self.fake.releases[98100015]
        self.assertEqual(self.run_update()[98100015], 'failed')

    def test_oversized_downloads_stop(self):
        self.wds.max_download_bytes = 100
        self.assertEqual(self.run_update(), {18100205: 'failed', 98100015: 'failed'})


class ExportTests(Database):
    def test_publishes_versioned_files_then_the_manifest(self):
        sc.store_table(self.db, NHPI, nhpi(*NHPI_ROWS), now='t')
        sc.store_table(self.db, DA_TABLE, io.StringIO(DA_CSV), io.StringIO(DA_METADATA), now='t')
        out = self.root / 'public'
        moment = datetime(2026, 11, 20, 12, tzinfo=timezone.utc)
        version = sc.export(self.db, out, now=moment)
        self.assertEqual(version, '20261120T120000Z')
        manifest = json.loads((out / 'manifest.json').read_text(encoding='utf-8'))
        self.assertEqual(manifest['paths']['geography'], 'v/20261120T120000Z/geo/{id}.json')
        self.assertEqual({d['table'] for d in manifest['datasets']}, {'18-10-0205-01', '98-10-0015-01'})
        toronto = json.loads((out / 'v' / version / 'geo' / 'ca-cma-535.json').read_text(encoding='utf-8'))
        self.assertEqual([(s['metric'], s['points']) for s in toronto['series']],
                         [('new_housing_price_index', [['2026-10', 104.7, None]]),
                          ('new_housing_price_index_land', [['2026-10', 112, 'E']])])
        self.assertEqual(toronto['series'][0]['source'], '18-10-0205-01')
        areas = json.loads((out / 'v' / version / 'da' / '1001.json').read_text(encoding='utf-8'))
        self.assertEqual([(a['id'], a['parents']) for a in areas], [('ca-da-10010725', ['ca-csd-1001186'])])
        listed = {g['id'] for g in json.loads((out / 'v' / version / 'geographies.json').read_text(encoding='utf-8'))}
        self.assertIn('ca-csd-1001186', listed)
        self.assertNotIn('ca-da-10010725', listed)
        self.assertIsNone(sc.export(self.db, out, now=moment))  # nothing changed

    def test_overlapping_tables_publish_each_area_once(self):
        header = '"REF_DATE","GEO","DGUID","UOM","UOM_ID","SCALAR_FACTOR","SCALAR_ID","VECTOR","COORDINATE","VALUE","STATUS","SYMBOL","TERMINATED","DECIMALS"'
        metros = '\n'.join([header,
                            '"1992","Barrie, Ontario","2011S0503568","Rate","257","units","0","v42135448","32","1.0","","","","1"',
                            '"2025","Barrie, Ontario","2011S0503568","Rate","257","units","0","v42135448","32","4.2","","","","1"'])
        agglomerations = '\n'.join([header, '"1992","Barrie, Ontario","2011S0503568","Rate","257","units","0","v1930331","3","1.2","","","t","1"'])
        sc.store_table(self.db, Dataset(34100130, 'rent', metric='rental_vacancy_rate'), io.StringIO(metros), now='t')
        sc.store_table(self.db, Dataset(34100131, 'rent', metric='rental_vacancy_rate', defer_to=(34100130,)), io.StringIO(agglomerations), now='t')
        self.assertEqual(len(self.values()), 3)  # the database keeps both tables
        out = self.root / 'public'
        version = sc.export(self.db, out, now=datetime(2026, 11, 20, tzinfo=timezone.utc))
        barrie = json.loads((out / 'v' / version / 'geo' / 'ca-cma-568.json').read_text(encoding='utf-8'))
        self.assertEqual([(s['source'], s['points']) for s in barrie['series']],
                         [('34-10-0130-01', [['1992', 1, None], ['2025', 4.2, None]])])

    def test_a_folder_held_open_is_copied_instead_of_renamed(self):
        source, target = self.root / 'v' / 'x.partial', self.root / 'v' / 'x'
        (source / 'geo').mkdir(parents=True)
        (source / 'geo' / 'a.json').write_text('{}', encoding='utf-8')
        waits = []
        with patch.object(Path, 'rename', side_effect=PermissionError('in use')):
            publishing.move_directory(source, target, attempts=2, sleep=waits.append)
        self.assertEqual((target / 'geo' / 'a.json').read_text(encoding='utf-8'), '{}')
        self.assertFalse(source.exists())
        self.assertEqual(waits, [0.5, 1.0])

    def test_old_versions_are_pruned(self):
        sc.store_table(self.db, NHPI, nhpi(*NHPI_ROWS), now='t')
        out = self.root / 'public'
        for hour in range(4):
            sc.export(self.db, out, force=True, keep_versions=2, now=datetime(2026, 11, 20, hour, tzinfo=timezone.utc))
        self.assertEqual(sorted(p.name for p in (out / 'v').iterdir()), ['20261120T020000Z', '20261120T030000Z'])


class RegistryTests(unittest.TestCase):
    def test_every_metric_is_described_and_table_ids_are_unique(self):
        from sources.statcan.datasets import DATASETS, METRICS
        ids = [d.product_id for d in DATASETS]
        self.assertEqual(len(ids), len(set(ids)))
        for spec in DATASETS:
            names = [spec.metric] if spec.metric else [t if isinstance(t, str) else t[0] for t in spec.metrics.values()]
            self.assertTrue(set(names) <= METRICS.keys(), spec.product_id)
        self.assertEqual(sc.table_number(18100205), '18-10-0205-01')


if __name__ == '__main__':
    unittest.main()
