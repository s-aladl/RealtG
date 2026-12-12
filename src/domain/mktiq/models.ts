/**
 * MKTIQ Research's table of municipal property tax rates across Canada, as published by the statistics
 * server (statistics-server/sources/mktiq; format in statistics-server/README.md, "HTTP interface").
 * Each rate is copied from the municipality's or province's own published rates and names that publisher.
 */

export interface MktiqManifest {
  version: string;
  generated: string;
  dataset: 'mktiq';
  title: string;
  currency: 'CAD';
  source: {
    name: string;
    title: string;
    url: string;
    file: string;
    version: string | null;
    updated: string | null;
    period: string | null;
    status: string | null;
  };
  licences: { name: string; urls: string[] }[];
  attribution: string;
  citation: string | null;
  paths: { rates: string };
  /** What a rate covers, by scope ("Residential total", "General property tax only", "Local rate"). */
  scopes: Record<string, string>;
  /** What value a province's rates apply to, by province code (e.g. `35`: Ontario's 2016 assessments). */
  assessment: Record<string, string>;
  coverage: { municipalities: number; provinces: Record<string, number>; taxYears: string[] };
}

/** One municipality's residential rate. */
export interface MunicipalTaxRate {
  /** As MKTIQ lists it, with a qualifier where names repeat, e.g. `North Vancouver (District)`. */
  name: string;
  /** Tax year, e.g. `2026` or `2025–26`. */
  year: string;
  /** Percent of the assessed value, rounded to 2 decimals. */
  rate: number;
  /** Tax per $100,000 of assessed value (the published precision). */
  per100k: number;
  scope: string;
  /** Who published the rate (the municipality or the province). */
  publisher: string;
  url: string;
}

/** `rates.json`: municipalities by province code, sorted by name. */
export interface MktiqRates {
  provinces: Record<string, MunicipalTaxRate[]>;
}
