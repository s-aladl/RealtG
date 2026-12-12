"""MKTIQ Research's table of municipal residential property tax rates across Canada, imported by importer.py.

MKTIQ (mktiq.ca, an independent Canadian publisher) copies each rate from the municipality's own rate
schedule or the province's official file and publishes the whole table as one CSV, with every source and
licence in the file's header. Rates are percentages of assessed value; each province assesses on its own
basis and date, so rates compare within a province, not across provinces.
"""
from __future__ import annotations

CSV_URL = 'https://mktiq.ca/research/data/property-tax-rates-by-municipality.csv'
PAGE_URL = 'https://mktiq.ca/research/property-tax-rates-by-municipality/'
ALLOWED = ('https://mktiq.ca/research/data/',)
TITLE = 'Municipal property tax rates across Canada'
PUBLISHER = 'MKTIQ Research'

#: The CSV's columns, in order. Any change stops the import (the published version stays).
COLUMNS = (
    'Municipality', 'Province or territory', 'Tax year', 'Residential rate (% of assessed value)', 'Tax per $100,000 assessed',
    'Points above or below provincial median', 'Rank in province (1 = lowest)', 'What the rate covers', 'Published by', 'Source URL',
)

#: Province or territory name → Statistics Canada province code (the app's `ca-pr-<code>`).
PROVINCES = {
    'Newfoundland and Labrador': '10', 'Prince Edward Island': '11', 'Nova Scotia': '12', 'New Brunswick': '13', 'Quebec': '24',
    'Ontario': '35', 'Manitoba': '46', 'Saskatchewan': '47', 'Alberta': '48', 'British Columbia': '59', 'Yukon': '60',
    'Northwest Territories': '61', 'Nunavut': '62',
}

#: What each "What the rate covers" value means (MKTIQ's methodology). A new value is kept and reported.
SCOPES = {
    'Residential total': 'The full residential rate: municipal, regional or county, education and other levies on the bill.',
    'General property tax only': 'The general property tax and general special taxes only: water, sewer and waste are usually billed separately, '
                                 'and the school tax is billed separately.',
    'Local rate': "The local government's residential rate only, without the provincial levy.",
}

#: What the rates apply to, by province code (MKTIQ's methodology); shown with each rate.
ASSESSMENT = {
    '35': "Applied to MPAC's assessed value, which is still based on January 1, 2016 values, so it is usually well below today's price.",
    '59': "Applied to BC Assessment's market value as of July 1 of the year before the tax year.",
    '48': 'Applied to the assessed market value as of July 1 of the year before the tax year. Local improvement and special levies are extra.',
    '12': 'General residential rate reported to the province; area rates for special services (fire, transit, streetlights) are extra in many places.',
    '13': 'For the former city, town or village area; the special provincial levy and services provided by the minister are not included.',
    '24': 'Most municipalities bill water, sewer and waste separately, and the school tax is billed separately, so this covers only part of the bill.',
}

MIN_ROWS = 500
MIN_SHARE_OF_PREVIOUS = 0.8
#: Rates are percentages of assessed value; anything outside this range is a source error.
RATE_RANGE = (0.01, 10.0)
#: The CSV rounds the rate to two decimals; the tax per $100,000 (rate × 1,000) must agree with it.
RATE_TOLERANCE = 0.0051
#: Rows that may be left out (unreadable numbers, impossible values, unknown provinces) before the import stops.
MAX_REJECTED_SHARE = 0.02
MAX_FILE_BYTES = 16 * 2**20
KEEP_VERSIONS = 3
#: Bump when parsing or the published layout changes, so the next run republishes.
PARSER_VERSION = 1
