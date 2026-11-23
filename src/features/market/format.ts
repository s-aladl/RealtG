/**
 * Display formatting for area statistics: Statistics Canada values in CAD, U.S. Census Bureau
 * values in USD. Each value is formatted in its own country's currency and never converted.
 */
import type { CountryCode } from '@/domain/models/geo';
import { isPercentUnit, percentChange } from '@/domain/statistics/series';
import { formatCurrency, formatNumber, formatPercent } from '@/i18n/format';

export function formatStatValue(value: number, unit: string, country: CountryCode = 'CA'): string {
  if (/^year$/i.test(unit.trim())) return String(Math.round(value));
  if (/dollar/i.test(unit)) return formatCurrency(value, country);
  if (isPercentUnit(unit)) return formatPercent(value, country);
  if (/^index/i.test(unit)) return formatNumber(value, country, 1);
  if (/square kilometre/i.test(unit)) return `${formatNumber(value, country, value < 100 ? 2 : 0)} km²`;
  return formatNumber(value, country, Number.isInteger(value) ? 0 : 1);
}

/** Axis labels: dollars in compact form. */
export function formatAxisValue(value: number, unit: string, country: CountryCode = 'CA'): string {
  return /dollar/i.test(unit) ? formatCurrency(value, country, { compact: true, fractionDigits: 1 }) : formatStatValue(Math.round(value * 10) / 10, unit, country);
}

/** A margin of error, e.g. "±$738" or "±0.4%". */
export function formatMargin(moe: number, unit: string, country: CountryCode = 'CA'): string {
  return `±${formatStatValue(moe, unit, country)}`;
}

const MONTH = new Intl.DateTimeFormat('en-CA', { month: 'short', year: 'numeric', timeZone: 'UTC' });

/** "2026-10" → "Oct 2026", or "Q2 2026" for quarterly tables; years stay as they are. */
export function formatRefDate(date: string, frequency?: string | null): string {
  const match = /^(\d{4})-(\d{2})/.exec(date);
  if (!match) return date;
  const [year, month] = [Number(match[1]), Number(match[2])];
  if (/quarter/i.test(frequency ?? '')) return `Q${Math.floor((month - 1) / 3) + 1} ${year}`;
  return MONTH.format(Date.UTC(year, month - 1, 1));
}

/** An ACS 5-year estimate is dated by its last year: "2024" → "2020–2024". */
export function formatSurveyPeriod(date: string): string {
  return /^\d{4}$/.test(date) ? `${Number(date) - 4}–${date}` : date;
}

/** "+3.2%" for values, "+0.4 pts" for percentages; none for years. */
export function formatChange(from: number, to: number, unit: string, country: CountryCode = 'CA'): string | null {
  if (/^year$/i.test(unit.trim())) return null;
  if (isPercentUnit(unit)) {
    const points = to - from;
    return `${points > 0 ? '+' : points < 0 ? '−' : '±'}${formatNumber(Math.abs(points), country, 1)} pts`;
  }
  const change = percentChange(from, to);
  return change == null ? null : formatPercent(change, country, { signed: true });
}
