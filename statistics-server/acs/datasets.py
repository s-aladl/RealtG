"""American Community Survey tables imported by acs/importer.py, and the metrics they become.

Each `Table` names one ACS 5-year table (group) and the variables kept from it. Variables are
found by their label path, not their code, because codes and label punctuation change between
years: labels are compared after dropping "Estimate", the "--" and ":" punctuation, the
"(in 2024 inflation-adjusted dollars)" phrase and case. A path matches a variable whose label
ends with it; it must match exactly one estimate of the table, or the table is reported and
skipped for that year instead of guessing.

- `variables`: single values (`Variable`), each becoming one metric with fixed dimensions.
- `breakdown`: every "Total!!<member>" estimate becomes the table's `metric` with
  `{breakdown: <member>}`, and "Total" becomes `{breakdown: "Total"}`. Members may differ by
  year (e.g. "Built 2020 or later" only from 2020-2024).

Data profile tables (`DP…`) come from the acs/acs5/profile dataset, the others from acs/acs5.
"""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Variable:
    path: tuple[str, ...]
    metric: str
    dimensions: tuple[tuple[str, str], ...] = ()
    #: Medians and quartiles can fall in an open-ended interval ("2,000,000+"); their
    #: annotations are requested so the value is stored as the published bound with a flag.
    median: bool = False


@dataclass(frozen=True)
class Table:
    group: str
    topic: str
    variables: tuple[Variable, ...] = ()
    breakdown: str | None = None
    metric: str | None = None
    medians: bool = False

    @property
    def dataset(self):
        return 'acs/acs5/profile' if self.group.startswith('DP') else 'acs/acs5'

    def __post_init__(self):
        if bool(self.breakdown) != bool(self.metric) or (self.breakdown and self.variables) or not (self.variables or self.breakdown):
            raise ValueError(f'{self.group}: give either variables, or breakdown and metric')


def one(group, topic, path, metric, median=False):
    return Table(group, topic, (Variable(tuple(path), metric, median=median),))


def by(dimension, members, metric, median=False, prefix=()):
    return tuple(Variable((*prefix, member), metric, ((dimension, label),), median) for member, label in members)


TABLES: tuple[Table, ...] = (
    # Home values (owner-occupied units, owners' estimates)
    one('B25077', 'prices', ['median value (dollars)'], 'median_home_value', median=True),
    one('B25076', 'prices', ['lower value quartile (dollars)'], 'lower_quartile_home_value', median=True),
    one('B25078', 'prices', ['upper value quartile (dollars)'], 'upper_quartile_home_value', median=True),
    # Rent
    one('B25064', 'rent', ['median gross rent'], 'median_gross_rent', median=True),
    Table('B25031', 'rent', by('Bedrooms', [('no bedroom', 'No bedroom'), ('1 bedroom', '1 bedroom'), ('2 bedrooms', '2 bedrooms'),
                                            ('3 bedrooms', '3 bedrooms'), ('4 bedrooms', '4 bedrooms'), ('5 or more bedrooms', '5 or more bedrooms')],
                                'median_gross_rent_by_bedrooms', median=True, prefix=('total',))),
    one('B25058', 'rent', ['median contract rent'], 'median_contract_rent', median=True),
    Table('DP04', 'rent', (Variable(('homeowner vacancy rate',), 'homeowner_vacancy_rate'), Variable(('rental vacancy rate',), 'rental_vacancy_rate'))),
    # Income
    one('B19013', 'income', ['median household income in the past 12 months'], 'median_household_income', median=True),
    Table('B25119', 'income', by('Tenure', [('owner occupied (dollars)', 'Owner occupied'), ('renter occupied (dollars)', 'Renter occupied')],
                                 'median_household_income_by_tenure', median=True)),
    # Affordability and owner costs
    one('B25071', 'affordability', ['median gross rent as a percentage of household income'], 'median_rent_to_income', median=True),
    Table('B25092', 'affordability', by('Mortgage status', [('housing units with a mortgage', 'With a mortgage'), ('housing units without a mortgage', 'Without a mortgage')],
                                        'median_owner_costs_to_income', median=True)),
    Table('B25088', 'affordability', by('Mortgage status', [('housing units with a mortgage (dollars)', 'With a mortgage'),
                                                            ('housing units without a mortgage (dollars)', 'Without a mortgage')], 'median_owner_costs', median=True)),
    Table('B25070', 'affordability', breakdown='Gross rent as a percentage of household income', metric='renter_households'),
    # Homeownership
    Table('B25003', 'ownership', (Variable(('total',), 'occupied_housing_units', (('Tenure', 'Total'),)),
                                  *by('Tenure', [('owner occupied', 'Owner occupied'), ('renter occupied', 'Renter occupied')], 'occupied_housing_units', prefix=('total',)))),
    # Property characteristics
    Table('B25024', 'property', breakdown='Units in structure', metric='housing_units_by_structure'),
    Table('B25034', 'property', breakdown='Year structure built', metric='housing_units_by_year_built'),
    one('B25035', 'property', ['median year structure built'], 'median_year_built', median=True),
    one('B25018', 'property', ['median number of rooms'], 'median_rooms', median=True),
    # Population and households
    one('B01003', 'population', ['total'], 'population'),
    one('B01002', 'population', ['median age', 'total'], 'median_age', median=True),
    one('B11001', 'population', ['total'], 'households'),
)

#: metric id → (label, unit).
METRICS: dict[str, tuple[str, str]] = {
    'median_home_value': ('Median home value (owner-occupied homes, owners’ estimates)', 'Dollars'),
    'lower_quartile_home_value': ('Lower-quartile home value (owner-occupied homes)', 'Dollars'),
    'upper_quartile_home_value': ('Upper-quartile home value (owner-occupied homes)', 'Dollars'),
    'median_gross_rent': ('Median gross rent (rent plus utilities)', 'Dollars'),
    'median_gross_rent_by_bedrooms': ('Median gross rent by bedrooms', 'Dollars'),
    'median_contract_rent': ('Median contract rent (rent only)', 'Dollars'),
    'homeowner_vacancy_rate': ('Homeowner vacancy rate', 'Percent'),
    'rental_vacancy_rate': ('Rental vacancy rate', 'Percent'),
    'median_household_income': ('Median household income', 'Dollars'),
    'median_household_income_by_tenure': ('Median household income by tenure', 'Dollars'),
    'median_rent_to_income': ('Median gross rent as a percentage of household income', 'Percent'),
    'median_owner_costs_to_income': ('Median owner costs as a percentage of household income', 'Percent'),
    'median_owner_costs': ('Median monthly owner costs', 'Dollars'),
    'renter_households': ('Renter households by gross rent as a percentage of income', 'Households'),
    'occupied_housing_units': ('Occupied homes by tenure', 'Homes'),
    'housing_units_by_structure': ('Homes by units in structure', 'Homes'),
    'housing_units_by_year_built': ('Homes by year built', 'Homes'),
    'median_year_built': ('Median year built', 'Year'),
    'median_rooms': ('Median number of rooms', 'Rooms'),
    'population': ('Population', 'Persons'),
    'median_age': ('Median age', 'Years'),
    'households': ('Households', 'Households'),
}

#: Status codes kept with each value.
STATUS_NOTES = {
    'n': 'not published: too few sample observations to compute a reliable estimate',
    'x': 'not applicable to this area',
    '+': 'falls in the highest interval of the table: the value is a lower bound (this amount or more)',
    '-': 'falls in the lowest interval of the table: the value is an upper bound (this amount or less)',
}

#: Area levels: id prefix → (level, API geography).
LEVELS = {
    'nation': ('nation', 'us:1'),
    'state': ('state', 'state:*'),
    'cbsa': ('metro_area', 'metropolitan statistical area/micropolitan statistical area:*'),
    'county': ('county', 'county:*'),
    'place': ('place', 'place:*'),
    'zcta': ('zip_code_area', 'zip code tabulation area:*'),
}

STATE_FIPS = {
    'AL': '01', 'AK': '02', 'AZ': '04', 'AR': '05', 'CA': '06', 'CO': '08', 'CT': '09', 'DE': '10', 'DC': '11', 'FL': '12',
    'GA': '13', 'HI': '15', 'ID': '16', 'IL': '17', 'IN': '18', 'IA': '19', 'KS': '20', 'KY': '21', 'LA': '22', 'ME': '23',
    'MD': '24', 'MA': '25', 'MI': '26', 'MN': '27', 'MS': '28', 'MO': '29', 'MT': '30', 'NE': '31', 'NV': '32', 'NH': '33',
    'NJ': '34', 'NM': '35', 'NY': '36', 'NC': '37', 'ND': '38', 'OH': '39', 'OK': '40', 'OR': '41', 'PA': '42', 'RI': '44',
    'SC': '45', 'SD': '46', 'TN': '47', 'TX': '48', 'UT': '49', 'VT': '50', 'VA': '51', 'WA': '53', 'WV': '54', 'WI': '55',
    'WY': '56', 'PR': '72',
}

#: Free Census Bureau reference files for the area hierarchy (no key needed).
ZCTA_COUNTY_URL = 'https://www2.census.gov/geo/docs/maps-data/data/rel2020/zcta520/tab20_zcta520_county20_natl.txt'
CBSA_DELINEATION_URL = 'https://www2.census.gov/programs-surveys/metro-micro/geographies/reference-files/2023/delineation-files/list1_2023.xlsx'
