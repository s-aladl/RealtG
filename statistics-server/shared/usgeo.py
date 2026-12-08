"""U.S. reference geography shared by the ACS, Zillow and Redfin imports: state codes, the Census
Bureau's free reference files (ZCTA-county relationships, metro area delineations, county codes) and
the name rules used to match areas by name. Standard library only.

Everything here reads files the Census Bureau publishes without a key; the importers download them.
"""
from __future__ import annotations

import io
import re
import unicodedata
import zipfile
from xml.etree import ElementTree

#: Free Census Bureau reference files (no key needed).
ZCTA_COUNTY_URL = 'https://www2.census.gov/geo/docs/maps-data/data/rel2020/zcta520/tab20_zcta520_county20_natl.txt'
CBSA_DELINEATION_URL = 'https://www2.census.gov/programs-surveys/metro-micro/geographies/reference-files/2023/delineation-files/list1_2023.xlsx'
COUNTY_LIST_URL = 'https://www2.census.gov/geo/docs/reference/codes2020/national_county2020.txt'

STATE_FIPS = {
    'AL': '01', 'AK': '02', 'AZ': '04', 'AR': '05', 'CA': '06', 'CO': '08', 'CT': '09', 'DE': '10', 'DC': '11', 'FL': '12',
    'GA': '13', 'HI': '15', 'ID': '16', 'IL': '17', 'IN': '18', 'IA': '19', 'KS': '20', 'KY': '21', 'LA': '22', 'ME': '23',
    'MD': '24', 'MA': '25', 'MI': '26', 'MN': '27', 'MS': '28', 'MO': '29', 'MT': '30', 'NE': '31', 'NV': '32', 'NH': '33',
    'NJ': '34', 'NM': '35', 'NY': '36', 'NC': '37', 'ND': '38', 'OH': '39', 'OK': '40', 'OR': '41', 'PA': '42', 'RI': '44',
    'SC': '45', 'SD': '46', 'TN': '47', 'TX': '48', 'UT': '49', 'VT': '50', 'VA': '51', 'WA': '53', 'WV': '54', 'WI': '55',
    'WY': '56', 'PR': '72',
}

STATE_NAMES = {
    'Alabama': 'AL', 'Alaska': 'AK', 'Arizona': 'AZ', 'Arkansas': 'AR', 'California': 'CA', 'Colorado': 'CO', 'Connecticut': 'CT',
    'Delaware': 'DE', 'District of Columbia': 'DC', 'Florida': 'FL', 'Georgia': 'GA', 'Hawaii': 'HI', 'Idaho': 'ID', 'Illinois': 'IL',
    'Indiana': 'IN', 'Iowa': 'IA', 'Kansas': 'KS', 'Kentucky': 'KY', 'Louisiana': 'LA', 'Maine': 'ME', 'Maryland': 'MD',
    'Massachusetts': 'MA', 'Michigan': 'MI', 'Minnesota': 'MN', 'Mississippi': 'MS', 'Missouri': 'MO', 'Montana': 'MT',
    'Nebraska': 'NE', 'Nevada': 'NV', 'New Hampshire': 'NH', 'New Jersey': 'NJ', 'New Mexico': 'NM', 'New York': 'NY',
    'North Carolina': 'NC', 'North Dakota': 'ND', 'Ohio': 'OH', 'Oklahoma': 'OK', 'Oregon': 'OR', 'Pennsylvania': 'PA',
    'Rhode Island': 'RI', 'South Carolina': 'SC', 'South Dakota': 'SD', 'Tennessee': 'TN', 'Texas': 'TX', 'Utah': 'UT',
    'Vermont': 'VT', 'Virginia': 'VA', 'Washington': 'WA', 'West Virginia': 'WV', 'Wisconsin': 'WI', 'Wyoming': 'WY', 'Puerto Rico': 'PR',
}


def state_fips(state: str | None) -> str | None:
    """FIPS code of a state given by its two-letter code or its full name ("TX", "Texas", "District of Columbia")."""
    text = (state or '').strip()
    return STATE_FIPS.get(text.upper()) or STATE_FIPS.get(STATE_NAMES.get(text, ''))


# ---------------------------------------------------------------- Names

ABBREVIATIONS = ((r'\bst\.?\s', 'saint '), (r'\bste\.?\s', 'sainte '), (r'\bft\.?\s', 'fort '), (r'\bmt\.?\s', 'mount '))


def name_key(text):
    """Case, accents, punctuation and St./Ft./Mt. do not matter (as cityKey in src/domain/acs/areas.ts)."""
    text = ''.join(c for c in unicodedata.normalize('NFKD', text) if not unicodedata.combining(c)).lower().strip() + ' '
    for pattern, replacement in ABBREVIATIONS:
        text = re.sub(pattern, replacement, text)
    return re.sub(r'[^a-z0-9]+', ' ', text).strip()


def city_slug(name):
    """The part of a city's area id after the state: "St. Louis" → "saint-louis" (as citySlug in src/domain/markets/areas.ts)."""
    return name_key(name).replace(' ', '-')


# ---------------------------------------------------------------- Reference files

def zcta_counties(text):
    """{zcta: (county fips, share of the ZCTA's land)} — the county holding most of each ZCTA's land."""
    lines = text.lstrip('﻿').splitlines()
    header = lines[0].split('|')
    zi, ci, part, total = (header.index(name) for name in ('GEOID_ZCTA5_20', 'GEOID_COUNTY_20', 'AREALAND_PART', 'AREALAND_ZCTA5_20'))
    best = {}
    for line in lines[1:]:
        cells = line.split('|')
        if len(cells) < len(header) or not cells[zi] or not cells[ci]:
            continue
        land, whole = float(cells[part] or 0), float(cells[total] or 0)
        if cells[zi] not in best or land > best[cells[zi]][1]:
            best[cells[zi]] = (cells[ci], land, whole)
    return {z: (c, round(land / whole, 4) if whole else None) for z, (c, land, whole) in best.items()}


def xlsx_rows(data: bytes):
    """Rows of the first worksheet of an .xlsx file as lists of strings (standard library only)."""
    ns = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
    with zipfile.ZipFile(io.BytesIO(data)) as book:
        shared = []
        if 'xl/sharedStrings.xml' in book.namelist():
            for item in ElementTree.fromstring(book.read('xl/sharedStrings.xml')).findall('m:si', ns):
                shared.append(''.join(node.text or '' for node in item.iter(f'{{{ns["m"]}}}t')))
        sheet = ElementTree.fromstring(book.read('xl/worksheets/sheet1.xml'))
    rows = []
    for row in sheet.iter(f'{{{ns["m"]}}}row'):
        cells = {}
        for cell in row.findall('m:c', ns):
            column = re.match(r'[A-Z]+', cell.get('r')).group(0)
            index = 0
            for char in column:
                index = index * 26 + ord(char) - 64
            value = cell.find('m:v', ns)
            text = cell.find('m:is/m:t', ns)
            raw = value.text if value is not None else (text.text if text is not None else '')
            cells[index - 1] = shared[int(raw)] if cell.get('t') == 's' and raw else (raw or '')
        rows.append([cells.get(i, '') for i in range(max(cells) + 1)] if cells else [])
    return rows


def county_cbsas(rows):
    """{county fips: cbsa code} from the OMB delineation file."""
    header_at = next(i for i, row in enumerate(rows) if 'CBSA Code' in row and 'FIPS County Code' in row)
    header = rows[header_at]
    code, state, county = header.index('CBSA Code'), header.index('FIPS State Code'), header.index('FIPS County Code')
    out = {}
    for row in rows[header_at + 1:]:
        if len(row) > county and row[code].strip().isdigit() and row[state].strip() and row[county].strip():
            out[row[state].strip().zfill(2) + row[county].strip().zfill(3)] = row[code].strip()
    return out


#: County-equivalent types at the end of Census county names.
COUNTY_TYPE = re.compile(r'\s+(county|parish|borough|census area|municipality|city and borough|municipio|planning region|city)$')


class Counties:
    """County FIPS codes by state and name, from the Census Bureau's county list (national_county2020.txt).

    Sources name counties loosely ("Baltimore City County, MD", "Alexandria, VA", "King & Queen County",
    "Anchorage Borough"); `fips` tries the published name, then these spellings of independent cities
    and '&', then the name without its type when exactly one county of the state has it. Anything else
    is unmatched (None), never guessed."""

    def __init__(self, text: str):
        self.by_key: dict[tuple[str, str], str] = {}
        self.names: dict[str, str] = {}
        bases: dict[tuple[str, str], list[str]] = {}
        lines = text.lstrip('﻿').splitlines()
        header = lines[0].split('|')
        st, sf, cf, nm = (header.index(name) for name in ('STATE', 'STATEFP', 'COUNTYFP', 'COUNTYNAME'))
        for line in lines[1:]:
            cells = line.split('|')
            if len(cells) < len(header):
                continue
            fips = cells[sf] + cells[cf]
            key = name_key(cells[nm])
            self.by_key[(cells[st], key)] = fips
            self.names[fips] = cells[nm]
            bases.setdefault((cells[st], COUNTY_TYPE.sub('', key)), []).append(fips)
        self.by_base = {k: v[0] for k, v in bases.items() if len(v) == 1}

    def fips(self, state: str, name: str) -> str | None:
        state = (state or '').strip().upper()
        if not name or state not in STATE_FIPS:
            return None
        text = name.strip().replace(' & ', ' and ')
        city = re.sub(r'\s+city county$', ' city', text, flags=re.I)
        for candidate in (text, city, f'{text} city', f'{text} County'):
            found = self.by_key.get((state, name_key(candidate)))
            if found:
                return found
        return self.by_base.get((state, COUNTY_TYPE.sub('', name_key(text))))
