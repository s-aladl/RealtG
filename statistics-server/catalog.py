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
    #: Importer module; `markets` importers expose DATASET and parse_all, the others a `main(argv)` CLI.
    module: str
    kind: str
    #: When the source publishes, which the GitHub Actions schedule follows (.github/workflows/statistics-data.yml).
    releases: str
    #: Environment variables an import needs.
    requires: tuple[str, ...] = ()
    #: Imported by GitHub Actions (stateless, rebuilt from the source's full files); the others keep an
    #: incremental SQLite database and run where that database lives (see README.md).
    ci: bool = False

    @property
    def public_dir(self) -> Path:
        return DATA_DIR / self.name / 'public'


DATASETS: dict[str, Dataset] = {d.name: d for d in (
    Dataset('statcan', 'Statistics Canada (and CMHC) housing tables', 'sources.statcan.importer', 'incremental',
            'Table by table, on weekdays; the importer asks the Web Data Service which tables changed.'),
    Dataset('acs', 'U.S. Census Bureau American Community Survey 5-year estimates', 'sources.acs.importer', 'incremental',
            'Once a year, in December.', requires=('CENSUS_API_KEY',)),
    Dataset('zillow', 'Zillow Research home values, rents and forecasts', 'sources.zillow.importer', 'markets',
            'Monthly, around the 16th.', ci=True),
    Dataset('redfin', 'Redfin Data Center housing market and price drops', 'sources.redfin.importer', 'markets',
            'Monthly, in the second week.', ci=True),
)}

#: Imported by `python statistics-server/update.py` when no dataset is named.
DEFAULT = tuple(name for name, dataset in DATASETS.items() if dataset.ci)
