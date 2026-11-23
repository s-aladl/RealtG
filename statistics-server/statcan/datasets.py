"""Statistics Canada tables imported by statcan/importer.py, and the metrics they become.

Each `Dataset` names one WDS table (product id) and says which slice of it to keep:

- `measure`: the dimension whose members become metrics (`metrics` maps member → metric id,
  or → (metric id, reference date) when the census puts the year in the member name).
  Without `measure`, every kept row is the single `metric`.
- `keep`: dimensions limited to the listed members (usually the "Total" member).
- `breakdown`: dimensions kept as labels on each value (`dimensions` in the database).

Every dimension of a table must be the measure, a breakdown or kept; an unknown dimension
or a member that no longer exists stops that table's import instead of mixing series.
Labels are compared after whitespace and dash normalisation (`clean` in statcan/importer.py).

All tables are published under the Statistics Canada Open Licence; CMHC tables are
republished by Statistics Canada under the same licence.
"""
from __future__ import annotations

from dataclasses import dataclass, field

TOTAL_HOUSEHOLDS = {'Household size': ('Total - Households by household size',),
                    'Household type including census family structure': ('Total - Household type including census family structure',)}
INCOME_MEASURES = {
    'Number of households (2021)': ('households', '2021'),
    'Number of households (2016)': ('households', '2016'),
    'Median household total income (2020) (2020 constant dollars)': ('median_household_total_income', '2020'),
    'Median household total income (2015) (2020 constant dollars)': ('median_household_total_income', '2015'),
    'Median household after-tax income (2020) (2020 constant dollars)': ('median_household_after_tax_income', '2020'),
    'Median household after-tax income (2015) (2020 constant dollars)': ('median_household_after_tax_income', '2015'),
}
CENSUS_COUNTS = {
    'Population, 2021': ('population', '2021'),
    'Population, 2016': ('population', '2016'),
    'Total private dwellings, 2021': ('private_dwellings', '2021'),
    'Total private dwellings, 2016': ('private_dwellings', '2016'),
    'Private dwellings occupied by usual residents, 2021': ('occupied_private_dwellings', '2021'),
    'Private dwellings occupied by usual residents, 2016': ('occupied_private_dwellings', '2016'),
    'Land area in square kilometres, 2021': ('land_area', '2021'),
}
CENSUS_COUNT_DIMENSION = 'Population and dwelling counts'
TENURES = ('Total - Tenure', 'Owner', 'Renter')


@dataclass(frozen=True)
class Dataset:
    product_id: int
    topic: str
    measure: str | None = None
    metrics: dict[str, str | tuple[str, str]] = field(default_factory=dict)
    metric: str | None = None
    keep: dict[str, tuple[str, ...]] = field(default_factory=dict)
    breakdown: tuple[str, ...] = ()
    #: Record the table's geography parents (DA → CSD → CD → PR, CSD → CMA, CT → CMA, FSA).
    hierarchy: bool = False
    #: Tables preferred for the same metric: an area's series from this table is not published
    #: where one of these tables has that metric for the area (the database keeps both).
    defer_to: tuple[int, ...] = ()

    def __post_init__(self):
        if bool(self.measure) == bool(self.metric):
            raise ValueError(f'{self.product_id}: give either measure+metrics or metric')


def census(product_id, topic, measures, hierarchy=False, dimension=CENSUS_COUNT_DIMENSION, **extra):
    return Dataset(product_id, topic, measure=dimension, metrics=measures, hierarchy=hierarchy, **extra)


DATASETS: tuple[Dataset, ...] = (
    # Prices and values
    Dataset(18100205, 'prices', measure='New housing price indexes', metrics={
        'Total (house and land)': 'new_housing_price_index',
        'House only': 'new_housing_price_index_house',
        'Land only': 'new_housing_price_index_land'}),
    Dataset(46100030, 'prices', measure='Estimates', metrics={
        'Average sale price of properties purchased in a market sale': 'average_market_sale_price',
        'Median sale price of properties purchased in a market sale': 'median_market_sale_price',
        'Average of total assessment value': 'average_owner_total_assessment_value',
        'Median of total assessment value': 'median_owner_total_assessment_value',
        'Number of property owners': 'property_owners'},
        keep={'Ownership type': ('Total, all ownership types',),
              'Residency status': ('Total, all residency status of property owner categories',),
              'Number of residential properties owned': ('Total, all number of properties owned categories',)}),
    census(98100256, 'prices', {
        'Median value of dwelling $': ('median_owner_estimated_dwelling_value', '2021'),
        'Average value of dwellings $': ('average_owner_estimated_dwelling_value', '2021')},
        dimension='Value (owner-estimated) of dwelling',
        keep={'Condominium status': ('Total - Condominium status',),
              'Age of primary household maintainer': ('Total - Age of primary household maintainer',),
              'Presence of mortgage payments': ('Total - Presence of mortgage payments',),
              'Number of bedrooms': ('Total - Number of bedrooms',),
              'Statistics': ('Number of private households',)},
        breakdown=('Structural type of dwelling',)),
    # Rent: CMHC's broadest rental universe, row and apartment structures of three units and over
    Dataset(34100133, 'rent', metric='average_rent', keep={'Type of structure': ('Row and apartment structures of three units and over',)},
            breakdown=('Type of unit',)),
    Dataset(46100092, 'rent', measure='Estimates', metrics={
        'Average asking rent': 'average_asking_rent', 'Average paid rent': 'average_paid_rent'},
        breakdown=('Rental unit type',)),
    # Vacancy rates for the same universe, in three tables by area size (CMAs; CAs of 50,000+; smaller CAs and cities).
    # They overlap where an area changed size class, so each area is published from the first table that has it.
    Dataset(34100130, 'rent', metric='rental_vacancy_rate'),
    Dataset(34100131, 'rent', metric='rental_vacancy_rate', defer_to=(34100130,)),
    Dataset(34100132, 'rent', metric='rental_vacancy_rate', defer_to=(34100130, 34100131)),
    # Household income (2021 census: 2020 and 2015 incomes)
    census(98100057, 'income', INCOME_MEASURES, dimension='Household income statistics', keep=TOTAL_HOUSEHOLDS),
    census(98100058, 'income', INCOME_MEASURES, dimension='Household income statistics', keep=TOTAL_HOUSEHOLDS),
    # Affordability: households by shelter-cost-to-income ratio and tenure
    census(98100252, 'affordability', {'Total - Total income of household': ('private_households', '2021')},
           dimension='Household total income groups',
           keep={'Household type including census family structure': ('Total - Household type including census family structure',),
                 'Housing suitability': ('Total - Housing suitability',),
                 'Dwelling condition': ('Total - Dwelling condition',),
                 'Statistics': ('Number of private households',),
                 'Tenure': TENURES},
           breakdown=('Tenure', 'Shelter-cost-to-income ratio')),
    # Homeownership and dwelling characteristics
    census(98100239, 'ownership', {'Number of private households': ('private_households', '2021')},
           dimension='Statistics',
           keep={'Number of bedrooms': ('Total - Number of bedrooms',),
                 'Household size': ('Total - Household size',),
                 'Tenure': TENURES},
           breakdown=('Tenure', 'Structural type of dwelling', 'Condominium status')),
    Dataset(46100101, 'property', measure='Estimates', metrics={
        'Number of properties': 'residential_properties',
        'Number of private dwellings': 'private_dwellings_in_residential_properties',
        'Average assessment value of properties': 'average_assessment_value',
        'Median assessment value of properties': 'median_assessment_value'},
        keep={'Number of private dwellings of residential property': ('Total, all categories of private dwelling numbers',)},
        breakdown=('Period of construction',)),
    # Population (annual estimates; 2021 census counts also define the geography hierarchy)
    Dataset(17100155, 'population', metric='population'),
    Dataset(17100148, 'population', metric='population', keep={'Gender': ('Total - gender',), 'Age group': ('All ages',)}, defer_to=(17100155,)),
    # The census count tables repeat the same counts for shared areas; 98-10-0003 also has 2016 values.
    census(98100003, 'population', CENSUS_COUNTS, hierarchy=True),
    census(98100014, 'population', CENSUS_COUNTS, hierarchy=True, defer_to=(98100003,)),
    census(98100015, 'population', CENSUS_COUNTS, hierarchy=True, defer_to=(98100003,)),
    census(98100019, 'population', CENSUS_COUNTS, hierarchy=True, defer_to=(98100015,)),
    # Construction
    Dataset(34100154, 'construction', measure='Housing estimates', metrics={
        'Housing starts': 'housing_starts',
        'Housing under construction': 'housing_under_construction',
        'Housing completions': 'housing_completions'},
        breakdown=('Type of unit',)),
)

#: metric id → (label, unit used when the table gives none). Units from the table win.
METRICS: dict[str, tuple[str, str]] = {
    'new_housing_price_index': ('New housing price index, house and land', 'Index'),
    'new_housing_price_index_house': ('New housing price index, house only', 'Index'),
    'new_housing_price_index_land': ('New housing price index, land only', 'Index'),
    'average_market_sale_price': ('Average sale price of residential properties bought in a market sale', 'Dollars'),
    'median_market_sale_price': ('Median sale price of residential properties bought in a market sale', 'Dollars'),
    'average_owner_total_assessment_value': ('Average total assessment value of the properties each owner holds', 'Dollars'),
    'median_owner_total_assessment_value': ('Median total assessment value of the properties each owner holds', 'Dollars'),
    'property_owners': ('Residential property owners', 'Number'),
    'median_owner_estimated_dwelling_value': ('Median owner-estimated value of dwelling', 'Dollars'),
    'average_owner_estimated_dwelling_value': ('Average owner-estimated value of dwelling', 'Dollars'),
    'average_rent': ('Average rent, row and apartment structures of three units and over (CMHC)', 'Dollars'),
    'average_asking_rent': ('Average asking rent (experimental)', 'Dollars'),
    'average_paid_rent': ('Average paid rent (experimental)', 'Dollars'),
    'rental_vacancy_rate': ('Rental vacancy rate, all units (CMHC rental survey: purpose-built rows and apartments of three units and over)', 'Percent'),
    'households': ('Private households', 'Number'),
    'median_household_total_income': ('Median household total income (2020 constant dollars)', 'Dollars'),
    'median_household_after_tax_income': ('Median household after-tax income (2020 constant dollars)', 'Dollars'),
    'private_households': ('Private households', 'Number'),
    'residential_properties': ('Residential properties', 'Number'),
    'private_dwellings_in_residential_properties': ('Private dwellings in residential properties', 'Number'),
    'average_assessment_value': ('Average assessment value of residential properties', 'Dollars'),
    'median_assessment_value': ('Median assessment value of residential properties', 'Dollars'),
    'population': ('Population', 'Persons'),
    'private_dwellings': ('Total private dwellings', 'Number'),
    'occupied_private_dwellings': ('Private dwellings occupied by usual residents', 'Number'),
    'land_area': ('Land area', 'Square kilometres'),
    'housing_starts': ('Housing starts (CMHC)', 'Units'),
    'housing_under_construction': ('Housing under construction (CMHC)', 'Units'),
    'housing_completions': ('Housing completions (CMHC)', 'Units'),
}

#: Statistics Canada status symbols, kept with each value.
STATUS_NOTES = {
    '..': 'not available for this reference period',
    '...': 'not applicable',
    'x': 'suppressed to meet the confidentiality requirements of the Statistics Act',
    'F': 'too unreliable to be published',
    'E': 'use with caution',
    'r': 'revised',
    'A': 'data quality: excellent', 'B': 'data quality: very good', 'C': 'data quality: good', 'D': 'data quality: acceptable',
}

#: DGUID schema → (level, id prefix). CMAs and CAs share one code space, as do their parts.
GEO_LEVELS = {
    'A0000': ('country', 'country'), 'A0001': ('region', 'region'), 'A0002': ('province', 'pr'),
    'A0003': ('census_division', 'cd'), 'A0005': ('census_subdivision', 'csd'), 'A0011': ('forward_sortation_area', 'fsa'),
    'S0503': ('census_metropolitan_area', 'cma'), 'S0504': ('census_agglomeration', 'cma'),
    'S0505': ('cma_part', 'cmapart'), 'S0506': ('ca_part', 'cmapart'),
    'S0507': ('census_tract', 'ct'), 'S0512': ('dissemination_area', 'da'),
}

PROVINCE_CODES = {'NL': '10', 'PE': '11', 'NS': '12', 'NB': '13', 'QC': '24', 'ON': '35', 'MB': '46',
                  'SK': '47', 'AB': '48', 'BC': '59', 'YT': '60', 'NT': '61', 'NU': '62'}
#: First letter of a postal code → province codes (X covers both territories).
FSA_PROVINCES = {'A': ('10',), 'B': ('12',), 'C': ('11',), 'E': ('13',), 'G': ('24',), 'H': ('24',), 'J': ('24',),
                 'K': ('35',), 'L': ('35',), 'M': ('35',), 'N': ('35',), 'P': ('35',), 'R': ('46',), 'S': ('47',),
                 'T': ('48',), 'V': ('59',), 'X': ('61', '62'), 'Y': ('60',)}
