/**
 * Locale-aware formatting built on the standard `Intl` APIs. Currency is
 * always derived from the country — values are never converted or mixed.
 */
import { COUNTRIES } from '@/config/countries';
import type { CountryCode, SearchRadius } from '@/domain/models/geo';

const cache = new Map<string, Intl.NumberFormat>();

function numberFormat(locale: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = locale + JSON.stringify(options);
  let format = cache.get(key);
  if (!format) {
    format = new Intl.NumberFormat(locale, options);
    cache.set(key, format);
  }
  return format;
}

export function formatCurrency(
  value: number,
  country: CountryCode,
  options: { compact?: boolean; fractionDigits?: number } = {},
): string {
  const { locale, currency } = COUNTRIES[country];
  return numberFormat(locale, {
    style: 'currency',
    currency,
    currencyDisplay: 'narrowSymbol',
    notation: options.compact ? 'compact' : 'standard',
    maximumFractionDigits: options.fractionDigits ?? (options.compact ? 2 : 0),
    minimumFractionDigits: options.compact ? 0 : (options.fractionDigits ?? 0),
  }).format(value);
}

export function formatNumber(value: number, country: CountryCode, fractionDigits = 0): string {
  return numberFormat(COUNTRIES[country].locale, {
    maximumFractionDigits: fractionDigits,
    minimumFractionDigits: fractionDigits,
  }).format(value);
}

/** Formats a value already expressed in percent (e.g. 12.5 → "12.5%"). */
export function formatPercent(
  value: number,
  country: CountryCode,
  options: { fractionDigits?: number; signed?: boolean } = {},
): string {
  const digits = options.fractionDigits ?? 1;
  return numberFormat(COUNTRIES[country].locale, {
    style: 'percent',
    maximumFractionDigits: digits,
    minimumFractionDigits: digits,
    signDisplay: options.signed ? 'exceptZero' : 'auto',
  }).format(value / 100);
}

export function formatSearchSize(radius: SearchRadius): string {
  return `${radius.value} ${radius.unit} square`;
}

/** "Nov 21, 2026", or with the time ("dateTime") in the viewer's time zone. */
export function formatDate(iso: string, country: CountryCode, style: 'medium' | 'dateTime' = 'medium'): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const options: Intl.DateTimeFormatOptions = style === 'dateTime' ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium', timeZone: 'UTC' };
  return new Intl.DateTimeFormat(COUNTRIES[country].locale, options).format(date);
}

export function formatBathrooms(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

/** Street line with the unit number, e.g. "456 King Street West #2806". */
export function formatStreetAddress(address: { line1: string; unit?: string }): string {
  return address.unit ? `${address.line1} #${address.unit}` : address.line1;
}

/** "4,356 sq ft lot", or "1.25 acres" for larger lots. */
export function formatLotSize(sqft: number, country: CountryCode): string {
  const acres = sqft / 43_560;
  return acres >= 0.5 ? `${formatNumber(acres, country, 2)} acres` : `${formatNumber(sqft, country)} sq ft lot`;
}

/** Short asking price for map markers: "$849K", "$1.25M" (in the listing's own currency). */
export function formatPriceShort(value: number, country: CountryCode): string {
  return formatCurrency(value, country, { compact: true, fractionDigits: value >= 1_000_000 ? 2 : 0 });
}
