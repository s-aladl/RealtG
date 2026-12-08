"""Zillow Research files imported by importer.py, and the measures they become.

Source: https://www.zillow.com/research/data/ (downloads at files.zillowstatic.com). Zillow states the
data is free for public use with proper and clear attribution to Zillow. Files are republished with
their whole history around the middle of each month.

- ZHVI: Zillow Home Value Index, all homes (single-family and condo), middle third of values, smoothed
  and seasonally adjusted. A model's estimate of the typical home's value, not a sale price.
- ZORI: Zillow Observed Rent Index, all homes plus multifamily, smoothed. Typical asking rent of
  listed rentals (repeat-rent method), not rents paid by sitting tenants.
- ZHVF: Zillow's forecast of ZHVI growth 1, 3 and 12 months ahead of the newest month.

Sales, inventory and days-on-market files exist too, but Redfin's (sources/redfin) cover them down to ZIP
codes, so they are not imported twice.
"""
from __future__ import annotations

from shared.markets import MarketDataset, Metric, SourceFile

FILES_URL = 'https://files.zillowstatic.com/research/public_csvs'
ZHVI = 'zhvi/{}_zhvi_uc_sfrcondo_tier_0.33_0.67_sm_sa_month.csv'
ZORI = 'zori/{}_zori_uc_sfrcondomfr_sm_month.csv'
ZHVF = 'zhvf_growth/{}_zhvf_growth_uc_sfrcondo_tier_0.33_0.67_sm_sa_month.csv'
ZHVI_TITLE = 'Zillow Home Value Index (ZHVI), all homes, mid-tier, smoothed and seasonally adjusted'
ZORI_TITLE = 'Zillow Observed Rent Index (ZORI), all homes plus multifamily, smoothed'
ZHVF_TITLE = 'Zillow Home Value Forecast (ZHVF), growth of the ZHVI'


def _file(kind, geo, level, minimum):
    path, metric, topic, title = {
        'zhvi': (ZHVI, 'home_value_index', 'values', ZHVI_TITLE),
        'zori': (ZORI, 'rent_index', 'rent', ZORI_TITLE),
        'zhvf': (ZHVF, 'home_value_forecast', 'forecast', ZHVF_TITLE),
    }[kind]
    frequency = 'Monthly forecast (1, 3 and 12 months ahead)' if kind == 'zhvf' else 'Monthly'
    return SourceFile(f'{kind}/{level_key(level)}', f'{FILES_URL}/{path.format(geo)}', level, topic, title, frequency, minimum, metric=metric)


def level_key(level):
    return {'zip_code': 'zip', 'metro_area': 'metro'}.get(level, level)


# Parsed in this order: metro areas first (ZIP codes, cities and counties name their metro area by title).
# Minimums are about three quarters of the November 2026 release's areas.
FILES = (
    _file('zhvi', 'Metro', 'metro_area', 650), _file('zori', 'Metro', 'metro_area', 550), _file('zhvf', 'Metro', 'metro_area', 680),
    _file('zhvi', 'State', 'state', 45),
    _file('zhvi', 'County', 'county', 2300), _file('zori', 'County', 'county', 1000),
    _file('zhvi', 'City', 'city', 18000), _file('zori', 'City', 'city', 3300),
    _file('zhvi', 'Zip', 'zip_code', 15000), _file('zori', 'Zip', 'zip_code', 6000), _file('zhvf', 'Zip', 'zip_code', 17000),
)

METRICS = {
    'home_value_index': Metric('Typical home value (Zillow Home Value Index)', 'Dollars', 'estimated_value', low=1000, high=1e8, decimals=0),
    'rent_index': Metric('Typical asking rent (Zillow Observed Rent Index)', 'Dollars', 'rent', low=50, high=1e6, decimals=0),
    'home_value_forecast': Metric('Forecast change in the typical home value (Zillow)', 'Percent', 'forecast', low=-100, high=1000),
}

DATASET = MarketDataset(
    name='zillow',
    title='Zillow Research home values, rents and forecasts',
    page='https://www.zillow.com/research/data/',
    files=FILES,
    metrics=METRICS,
    licence={'name': 'Zillow Research data: free for public use with attribution to Zillow', 'url': 'https://www.zillow.com/research/data/'},
    attribution='Source: Zillow Research (Zillow Home Value Index, Zillow Observed Rent Index, Zillow Home Value Forecast), zillow.com/research/data.',
    allowed=(FILES_URL + '/',),
    parser_version=1,
    topics=(('values', 'Home values'), ('rent', 'Rents'), ('forecast', 'Forecasts')),
    notes=(
        'ZHVI is a model estimate of the typical value of homes in the middle third of the area, not a sale or asking price.',
        'ZORI measures asking rents of listed rentals, not rents paid by sitting tenants.',
        'Dollar indexes are rounded to whole dollars.',
    ),
)
