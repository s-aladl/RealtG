"""Redfin Data Center files imported by importer.py, and the measures they become.

Source: https://www.redfin.com/news/data-center/ (downloads hub; files on Redfin's public S3 bucket).
Redfin's terms on the download hub: "Data may be used for non-commercial purposes only, with
attribution to Redfin." PropertyScout is a personal, non-commercial tool.

Redfin publishes MLS-based figures for completed sales and listings each month (around the second week),
with every month since 2012 in each file. ZIP codes and cities are published as rolling three-month periods;
other areas as single months. Only rows that are not seasonally adjusted are imported (the adjusted rows leave
prices out), and only the levels, not Redfin's pre-computed month-over-month or year-over-year changes,
which the app calculates from the levels.
"""
from __future__ import annotations

from shared.markets import MarketDataset, Metric, SourceFile

FILES_URL = 'https://redfin-public-data.s3.us-west-2.amazonaws.com/redfin_data_center'

MARKET_COLUMNS = (
    ('MEDIAN SALE PRICE NSA ($)', 'median_sale_price'),
    ('MEDIAN SALE PRICE PER SQ.FT. ($)', 'median_sale_price_per_sqft'),
    ('MEDIAN NEW LISTING PRICE ($)', 'median_new_listing_price'),
    ('HOMES SOLD', 'homes_sold'),
    ('NEW LISTINGS', 'new_listings'),
    ('INVENTORY', 'inventory'),
    ('MONTHS OF SUPPLY', 'months_of_supply'),
    ('MEDIAN DAYS ON MARKET (DAYS)', 'median_days_on_market'),
    ('AVERAGE SALE TO LIST RATIO (%)', 'sale_to_list_ratio'),
    ('SHARE SOLD ABOVE LIST (%)', 'sold_above_list'),
    ('PERCENT OFF MARKET IN TWO WEEKS (%)', 'off_market_in_two_weeks'),
)
PRICE_DROP_COLUMNS = (
    ('PERCENT ACTIVE WITH PRICE DROPS (%)', 'listings_with_price_drops'),
    ('AVERAGE SIZE OF PRICE DROP (%)', 'average_price_drop'),
)
GEOGRAPHIES = (  # (file, level, table suffix, minimum areas: about three quarters of the November 2026 release)
    ('country', 'nation', 'nation', 1),
    ('all_states', 'state', 'state', 45),
    ('all_metros', 'metro_area', 'metro', 650),
    ('all_counties', 'county', 'county', 2200),
    ('all_cities', 'city', 'city', 6000),
    ('all_zips', 'zip_code', 'zip', 9000),
)


def _files():
    out = []
    for folder, table, topic, title, columns in (
            ('housing_market', 'market', 'sales', 'Redfin Housing Market Tracker (all residential)', MARKET_COLUMNS),
            ('price_drops', 'price_drops', 'price_drops', 'Redfin Price Drops tracker', PRICE_DROP_COLUMNS)):
        for name, level, suffix, minimum in GEOGRAPHIES:
            frequency = 'Rolling 3 months, published monthly' if level in ('zip_code', 'city') else 'Monthly'
            out.append(SourceFile(f'{table}/{suffix}', f'{FILES_URL}/{folder}/monthly/{name}.csv', level, topic, title, frequency,
                                  minimum if table == 'market' else max(1, minimum // 2), columns=columns))
    # Metro areas before counties and ZIP codes (which name their metro area), within each tracker.
    return tuple(out)


FILES = _files()

METRICS = {
    'median_sale_price': Metric('Median sale price (completed sales)', 'Dollars', 'sale_price', low=1000, high=1e9),
    'median_sale_price_per_sqft': Metric('Median sale price per square foot (completed sales)', 'Dollars', 'sale_price', low=1, high=1e6),
    'median_new_listing_price': Metric('Median asking price of new listings', 'Dollars', 'asking_price', low=1000, high=1e9),
    'homes_sold': Metric('Homes sold', 'Homes', 'activity', low=0, high=1e7),
    'new_listings': Metric('New listings', 'Homes', 'activity', low=0, high=1e7),
    'inventory': Metric('Homes for sale at the end of the period', 'Homes', 'activity', low=0, high=1e7),
    'months_of_supply': Metric('Months of supply (inventory ÷ monthly sales)', 'Months', 'activity', low=0, high=10000),
    'median_days_on_market': Metric('Median days on market (homes sold)', 'Days', 'activity', low=0, high=10000),
    'sale_to_list_ratio': Metric('Average sale-to-list price ratio', 'Percent', 'activity', low=1, high=1000),
    'sold_above_list': Metric('Homes sold above list price', 'Percent', 'activity', low=0, high=100),
    'off_market_in_two_weeks': Metric('Listings under contract within two weeks', 'Percent', 'activity', low=0, high=100),
    # Redfin publishes this share above 100% (up to 1,550%) for some small cities and ZIP codes, mostly
    # with 2 to 4 price drops, in every year since 2012: 6,464 of 2.32 million city values (0.28%) and
    # 6,742 of 2.76 million ZIP code values (0.24%) in the November 2026 files. Those are left out and
    # reported; the import stops if more than 1% of them are.
    'listings_with_price_drops': Metric('Active listings with a price drop', 'Percent', 'activity', low=0, high=100, max_invalid_share=0.01),
    'average_price_drop': Metric('Average size of a price drop', 'Percent', 'activity', low=0, high=100),
}

DATASET = MarketDataset(
    name='redfin',
    title='Redfin Data Center housing market and price drops',
    page='https://www.redfin.com/news/data-center/',
    files=FILES,
    metrics=METRICS,
    licence={'name': 'Redfin Data Center: non-commercial use with attribution to Redfin', 'url': 'https://www.redfin.com/news/data-center/downloads/'},
    attribution='Source: Redfin Data Center (Housing Market Tracker and Price Drops), redfin.com/news/data-center. Data provided by Redfin, a national real estate brokerage.',
    allowed=(FILES_URL + '/',),
    parser_version=1,
    topics=(('sales', 'Sales and listings'), ('price_drops', 'Price drops')),
    notes=(
        'Sale prices are of homes sold in the period (all residential types), from MLS records; asking prices are of listings newly on the market.',
        'ZIP code and city figures cover rolling three-month periods, dated by their last month; other areas cover single months.',
        'Figures are not seasonally adjusted: compare a month with the same month a year earlier.',
    ),
)
