"""Redfin Data Center sales, listings and price drops for U.S. ZIP codes, cities, counties, metro areas,
states and the nation. Standard library only. See statistics-server/README.md ("Redfin Data Center").

    python statistics-server/sources/redfin/importer.py update [--force] [--previous <live manifest URL>]
    python statistics-server/sources/redfin/importer.py status
    python statistics-server/sources/redfin/importer.py lookup 78701 --city Austin --state TX

Redfin's files are "long": one row per region and period, about 5 GB in all. They are downloaded, read
and deleted one at a time. Regions are matched to areas: ZIP codes by code (and to the county holding
most of the ZIP code's land, from the Census Bureau's relationship file); metro areas by Redfin's
region id, which is the OMB code of the metro area or metropolitan division Redfin uses; counties by
state and name (Census county list); states by name; cities by state and name. A city name used by
several of Redfin's cities in one state is left out rather than guessed (Redfin's files give no county).
"""
from __future__ import annotations

import csv
import sys
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parents[2]
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))
from shared.markets import (NATION, Context, FormatError, SourceFile, city_id, county_id, main as cli, metro_id,  # noqa: E402
                          month_of, state_id, zip_id)
from sources.redfin.datasets import DATASET  # noqa: E402
from shared.usgeo import city_slug, state_fips  # noqa: E402

csv.field_size_limit(2**24)
REQUIRED = ('PERIOD END', 'REGION ID', 'REGION TYPE', 'REGION NAME', 'IS SEASONALLY ADJUSTED', 'FREQUENCY')
#: Redfin's names for states that differ from the Census Bureau's.
STATE_ALIASES = {'Columbia': 'District of Columbia'}
TYPES = {'nation': 'Country', 'state': 'State', 'metro_area': 'Metro', 'county': 'County', 'city': 'City', 'zip_code': 'Zip'}


def split_state(name: str) -> tuple[str, str]:
    """"Travis County, TX" → ("Travis County", "TX")."""
    place, _, state = name.rpartition(', ')
    return place.strip(), state.strip()


class Areas:
    """Redfin regions → area ids."""

    def __init__(self, ctx: Context):
        self.ctx = ctx
        self.metros: dict[str, str] = {}           # "New York, NY metro area" → metro id
        self.cities: dict[tuple, set] = {}         # (state, slug) → {(Redfin region id, name)}
        self.city_tables: dict[str, set] = {}      # city id → tables that published it
        self.resolved: dict[tuple, tuple | None] = {}

    def metro(self, name: str) -> str | None:
        return self.metros.get(name.strip()) if name and name.strip() not in ('', 'NA') else None

    def resolve(self, level, region_id, name, metro_name):
        if level == 'nation':
            return NATION, 'nation', 'US', 'United States', None, ()
        if level == 'state':
            name = STATE_ALIASES.get(name, name)
            fips = state_fips(name)
            return (state_id(fips), 'state', fips, name, fips, ()) if fips else None
        if level == 'metro_area':
            if not region_id.isdigit():
                return None
            geo_id = metro_id(region_id)
            self.metros[name] = geo_id
            return geo_id, 'metro_area', region_id, name.removesuffix(' metro area'), None, ()
        if level == 'zip_code':
            code = name.zfill(5)
            if not code.isdigit() or len(code) != 5:
                return None
            county = self.ctx.references.zctas.get(code)
            fips = county[0][:2] if county else None
            return zip_id(code), 'zip_code', code, code, fips, (self.metro(metro_name), county and county_id(county[0]))
        place, state = split_state(name)
        fips = state_fips(state)
        if not fips or not place:
            return None
        if level == 'county':
            code = self.ctx.references.counties.fips(state, place)
            return (county_id(code), 'county', code, self.ctx.references.counties.names.get(code, place), fips, (self.metro(metro_name),)) if code else None
        if level == 'city':
            self.cities.setdefault((state, city_slug(place)), set()).add((region_id, name))
            return city_id(fips, place), 'city', region_id, place, fips, ()
        return None


def parse(ctx: Context, spec: SourceFile, path: Path, areas: Areas):
    staging = ctx.staging
    areas.resolved = {}  # per file, so each table's regions are counted
    with open(path, encoding='utf-8', newline='') as handle:
        reader = csv.reader(handle)
        header = [h.lstrip('﻿') for h in next(reader, [])]
        col = {name: i for i, name in enumerate(header)}
        missing = [name for name in (*REQUIRED, *(c for c, _ in spec.columns)) if name not in col]
        if missing:
            raise FormatError(f'{spec.table}: columns {missing} are missing')
        measures = [(col[column], metric, staging.series_id(spec.table, metric)) for column, metric in spec.columns]
        region_type, wanted = col['REGION TYPE'], TYPES[spec.level]
        metro_col = col.get('METRO')
        frequencies = set()
        for row in reader:
            if len(row) < len(header) or row[col['IS SEASONALLY ADJUSTED']].strip().lower() != 'false':
                continue
            if row[region_type] != wanted:
                raise FormatError(f'{spec.table}: unexpected region type {row[region_type]!r}')
            key = (row[col['REGION ID']], row[col['REGION NAME']])
            if key not in areas.resolved:
                found = areas.resolve(spec.level, key[0], key[1], row[metro_col] if metro_col is not None else '')
                areas.resolved[key] = found
                ctx.region(spec.table, found is not None, key[1])
                if found:
                    geo_id, level, code, name, fips, links = found
                    found = (staging.area(geo_id, level, code, name, fips), geo_id)
                    for link in links:
                        staging.link(geo_id, link)
                    if level == 'city':
                        areas.city_tables.setdefault(geo_id, set()).add(spec.table)
                    areas.resolved[key] = found
            found = areas.resolved[key]
            if not found:
                continue
            frequencies.add(row[col['FREQUENCY']])
            month = month_of(row[col['PERIOD END']])
            for index, metric, series in measures:
                value = ctx.value(spec.table, metric, row[index])
                if value is not None:
                    staging.add(found[0], series, month, value)
        ctx.frequencies[spec.table] = ', '.join(sorted(frequencies)) or spec.frequency


def parse_all(ctx: Context):
    """Downloads, reads and deletes Redfin's files one at a time (the largest is about 2 GB)."""
    areas = Areas(ctx)
    for spec in ctx.dataset.files:
        path = ctx.fetch(spec)
        ctx.log(f'redfin: reading {spec.table}')
        parse(ctx, spec, path, areas)
        ctx.done(path)
    # A name shared by several of Redfin's cities in one state: which one a location means is unknown.
    ambiguous = {city_id(state_fips(state), slug.replace('-', ' ')): regions
                 for (state, slug), regions in areas.cities.items() if len(regions) > 1}
    if ambiguous:
        ctx.log(f'redfin: leaving out {len(ambiguous)} city names used by several cities in one state')
        ctx.staging.remove_areas(list(ambiguous))
        for geo_id, regions in ambiguous.items():
            for table in areas.city_tables.get(geo_id, ()):
                for _, name in regions:
                    ctx.region(table, False, name)


def main(argv=None):
    return cli(DATASET, parse_all, argv)


if __name__ == '__main__':
    sys.exit(main())
