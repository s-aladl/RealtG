"""Zillow Research home values (ZHVI), rents (ZORI) and forecasts (ZHVF) for U.S. ZIP codes, cities,
counties, metro areas, states and the nation. Standard library only. See statistics-server/README.md ("Zillow Research").

    python statistics-server/sources/zillow/importer.py update [--force] [--previous <live manifest URL>]
    python statistics-server/sources/zillow/importer.py status
    python statistics-server/sources/zillow/importer.py lookup 78701 --city Austin --state TX

Zillow's files are "wide": one row per region, one column per month. Regions are matched to areas:
ZIP codes by code; counties by their FIPS columns; states by name; metro areas keep Zillow's region id
(ZIP codes, cities and counties name their metro area by its full title, which is shortened the way
Zillow names metro files: "Houston-The Woodlands-Sugar Land, TX" → "Houston, TX"); cities by state and
name, with the county added to the id when a state has several cities of that name (when they are in
the same county too, they are left out rather than guessed).
"""
from __future__ import annotations

import csv
import re
import sys
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parents[2]
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))
from shared.markets import (NATION, Context, FormatError, SourceFile, city_id, county_id, main as cli, metro_id,  # noqa: E402
                          month_of, state_id, zip_id)
from shared.usgeo import city_slug, state_fips  # noqa: E402
from sources.zillow.datasets import DATASET  # noqa: E402

DATE = re.compile(r'^\d{4}-\d{2}-\d{2}$')
csv.field_size_limit(2**24)


def clean(name: str) -> str:
    """Zillow's files spell ñ as ± (a lost byte of its UTF-8 encoding): "Ca±on City" → "Cañon City"."""
    return name.replace('±', 'ñ').strip()


def short_metro(title: str) -> str:
    """"Houston-The Woodlands-Sugar Land, TX" → "Houston, TX" (the names of Zillow's metro files)."""
    place, _, states = clean(title).rpartition(', ')
    return f'{place.split("-")[0].strip()}, {states.split("-")[0].strip()}' if place else clean(title)


def rows(path: Path):
    with open(path, encoding='utf-8', newline='') as handle:
        reader = csv.reader(handle)
        header = next(reader, None)
        if not header:
            raise FormatError(f'{path.name}: empty file')
        yield [h.lstrip('﻿') for h in header]
        yield from reader


def columns(header, needed, table):
    found = {name: i for i, name in enumerate(header)}
    missing = [name for name in needed if name not in found]
    if missing:
        raise FormatError(f'{table}: columns {missing} are missing')
    return found


class Areas:
    """Zillow regions → area ids."""

    def __init__(self, ctx: Context):
        self.ctx = ctx
        self.metros: dict[str, str] = {}
        self.cities: dict[str, str] = {}             # Zillow RegionID → city id
        self.city_names: dict[tuple, str | None] = {}  # (state, slug, county fips | None) → city id (None: ambiguous)

    def scan_metros(self, path: Path, table: str):
        it = rows(path)
        col = columns(next(it), ('RegionID', 'RegionName', 'RegionType'), table)
        for row in it:
            if row[col['RegionType']] == 'msa':
                self.metros[clean(row[col['RegionName']])] = metro_id(row[col['RegionID']])

    def metro(self, title: str) -> str | None:
        return self.metros.get(short_metro(title)) if title else None

    def scan_cities(self, paths: list[tuple[Path, str]]):
        """City ids: the state and name, plus the county where a state has several cities of that name."""
        groups: dict[tuple, dict[str, tuple]] = {}
        for path, table in paths:
            it = rows(path)
            col = columns(next(it), ('RegionID', 'RegionName', 'State', 'CountyName'), table)
            for row in it:
                state, name = row[col['State']], clean(row[col['RegionName']])
                fips = state_fips(state)
                if not fips:
                    continue
                county = self.ctx.references.counties.fips(state, row[col['CountyName']])
                groups.setdefault((state, city_slug(name)), {})[row[col['RegionID']]] = (fips, name, county)
        for (state, slug), regions in groups.items():
            counties = [county for _, _, county in regions.values()]
            for region, (fips, name, county) in regions.items():
                if len(regions) == 1:
                    geo_id = city_id(fips, name)
                elif county and counties.count(county) == 1:
                    geo_id = city_id(fips, name, county)
                else:
                    geo_id = None  # same name in the same (or an unknown) county: left out
                if geo_id:
                    self.cities[region] = geo_id
                self.city_names[(state, slug, county)] = geo_id
                if len(regions) == 1:
                    self.city_names[(state, slug, None)] = geo_id

    def city(self, state: str, name: str, county: str | None) -> str | None:
        slug = city_slug(clean(name))
        return self.city_names.get((state, slug, county)) or self.city_names.get((state, slug, None))

    def resolve(self, level: str, row, col):
        """(geo id, level, code, name, state FIPS, links) for a row, or None when it matches no area."""
        get = lambda name: row[col[name]] if name in col else ''  # noqa: E731
        region_type, name = get('RegionType'), clean(get('RegionName'))
        if region_type == 'country':
            return NATION, 'nation', 'US', 'United States', None, ()
        if level == 'metro_area' and region_type == 'msa':
            return metro_id(get('RegionID')), 'metro_area', get('RegionID'), name, None, ()
        if level == 'state' and region_type == 'state':
            fips = state_fips(name)
            return (state_id(fips), 'state', fips, name, fips, ()) if fips else None
        state = get('State')
        fips = state_fips(state)
        if not fips:
            return None
        metro = self.metro(get('Metro'))
        if level == 'county' and region_type == 'county':
            code = get('StateCodeFIPS').zfill(2) + get('MunicipalCodeFIPS').zfill(3)
            return county_id(code), 'county', code, name, fips, (metro,)
        county = self.ctx.references.counties.fips(state, get('CountyName'))
        if level == 'city' and region_type == 'city':
            geo_id = self.cities.get(get('RegionID'))
            return (geo_id, 'city', get('RegionID'), name, fips, (county and county_id(county), metro)) if geo_id else None
        if level == 'zip_code' and region_type == 'zip':
            code = name.zfill(5)
            if not code.isdigit() or len(code) != 5:
                return None
            city = self.city(state, get('City'), county) if get('City') else None
            return zip_id(code), 'zip_code', code, code, fips, (city, county and county_id(county), metro)
        return None


def parse(ctx: Context, spec: SourceFile, path: Path, areas: Areas):
    it = rows(path)
    header = next(it)
    col = columns(header, ('RegionID', 'RegionName', 'RegionType'), spec.table)
    months = [(i, month_of(h)) for i, h in enumerate(header) if DATE.match(h)]
    if not months:
        raise FormatError(f'{spec.table}: no monthly columns')
    forecast = spec.metric == 'home_value_forecast'
    if forecast and 'BaseDate' not in col:
        raise FormatError(f'{spec.table}: no BaseDate column')
    staging, plain = ctx.staging, ctx.staging.series_id(spec.table, spec.metric)
    ctx.frequencies[spec.table] = spec.frequency
    for row in it:
        if len(row) < len(header):
            continue
        found = areas.resolve(spec.level, row, col)
        ctx.region(spec.table, found is not None, f'{row[col["RegionName"]]} ({row[col["RegionType"]]} {row[col["RegionID"]]})')
        if not found:
            continue
        geo_id, level, code, name, fips, links = found
        area = staging.area(geo_id, level, code, name, fips)
        for link in links:
            staging.link(geo_id, link)
        base = month_of(row[col['BaseDate']]) if forecast and row[col['BaseDate']] else None
        for i, month in months:
            value = ctx.value(spec.table, spec.metric, row[i])
            if value is None:
                continue
            if forecast:
                if base is None or month <= base:
                    continue
                horizon = month - base
                series = staging.series_id(spec.table, spec.metric, {'Horizon': f'{horizon} month{"s" if horizon > 1 else ""}'})
            else:
                series = plain
            staging.add(area, series, month, value)


def parse_all(ctx: Context):
    """Downloads Zillow's files (about 250 MB), reads metro and city names first, then every file."""
    paths = {spec.table: ctx.fetch(spec) for spec in ctx.dataset.files}
    areas = Areas(ctx)
    for spec in ctx.dataset.files:
        if spec.level == 'metro_area':
            areas.scan_metros(paths[spec.table], spec.table)
    areas.scan_cities([(paths[s.table], s.table) for s in ctx.dataset.files if s.level == 'city'])
    for spec in ctx.dataset.files:
        ctx.log(f'zillow: reading {spec.table}')
        parse(ctx, spec, paths[spec.table], areas)
        ctx.done(paths[spec.table])


def main(argv=None):
    return cli(DATASET, parse_all, argv)


if __name__ == '__main__':
    sys.exit(main())
