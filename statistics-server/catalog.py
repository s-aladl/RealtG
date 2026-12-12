"""Every dataset the statistics server publishes, in one place: its importer, where its files are
published, how often its source releases data, and what an import needs. update.py runs the importers
from this list and serve.py serves exactly these datasets. Source file URLs live with each importer's
table definitions (sources/<name>/datasets.py).
"""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

DATA_DIR = Path(__file__).resolve().parent / 'data'


@dataclass(frozen=True)
class Dataset:
    name: str
    title: str
    #: Importer module; `markets` importers expose DATASET and parse_all, `table` importers `check()` and
    #: `update()`, the `incremental` ones a `main(argv)` CLI plus `changes(recorded)` and `recorded_releases()`
    #: for `update.py --check`.
    module: str
    #: `markets`: rebuilt from the source's full files, no state kept. `table`: rebuilt from one file, no
    #: state kept. `incremental`: keeps a SQLite database, which the workflow fetches from the server before
    #: an import and saves back after it.
    kind: str
    #: When the source publishes and how the daily check (update.py --check) notices it.
    releases: str
    #: Environment variables an import needs (the check needs none).
    requires: tuple[str, ...] = ()

    @property
    def public_dir(self) -> Path:
        return DATA_DIR / self.name / 'public'


DATASETS: dict[str, Dataset] = {d.name: d for d in (
    Dataset('statcan', 'Statistics Canada (and CMHC) housing tables', 'sources.statcan.importer', 'incremental',
            "Table by table, on weekdays at 8:30 Eastern; the check reads every table's release time (one request)."),
    Dataset('acs', 'U.S. Census Bureau American Community Survey 5-year estimates', 'sources.acs.importer', 'incremental',
            "Once a year, in December; the check reads the Census Bureau's catalogue dates.", requires=('CENSUS_API_KEY',)),
    Dataset('zillow', 'Zillow Research home values, rents and forecasts', 'sources.zillow.importer', 'markets',
            'Monthly, around the 16th, all files at once; the check compares their fingerprints.'),
    Dataset('redfin', 'Redfin Data Center housing market and price drops', 'sources.redfin.importer', 'markets',
            'Monthly, in the second week, all files at once; the check compares their fingerprints.'),
    Dataset('mktiq', 'MKTIQ Research municipal property tax rates (Canada)', 'sources.mktiq.importer', 'table',
            "When MKTIQ updates its table (municipalities set their rates once a year, mostly in spring and summer); "
            "the check compares the file's fingerprint."),
)}

#: Checked and imported by `python statistics-server/update.py` when no dataset is named.
DEFAULT = tuple(DATASETS)
