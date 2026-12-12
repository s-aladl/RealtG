/**
 * Property tax from published figures only. Canada: the municipality's residential rate from MKTIQ Research's
 * table, applied to the assessed value the person enters. United States: the area's median real estate taxes
 * ÷ median home value (ACS, same area and period), applied to the home price. Without a published rate the
 * calculator says so; nothing is approximated.
 */
import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { ErrorState, Skeleton } from '@/components/States';
import { acsLevelLabel } from '@/domain/acs/areas';
import { ACS_TAX_TABLES, municipalityName, taxFromRate, type AcsTaxRatio } from '@/domain/finance/propertyTax';
import type { MktiqManifest, MunicipalTaxRate } from '@/domain/mktiq/models';
import { nameKey } from '@/domain/statistics/series';
import { formatSurveyPeriod } from '@/features/market/format';
import { MKTIQ_NAME, SOURCE_LABELS } from '@/features/market/sourceNames';
import { KindBadge } from '@/features/market/Tiles';
import { formatCurrency, formatNumber } from '@/i18n/format';
import { AmountField, CalculatorCard, MoreAbout, ResultRow, SearchField, Waiting, parseAmount, type AmountReference } from './fields';

/** A rate per $100,000 of assessment as a percentage, e.g. 1727.11 → "1.727%". */
export const ratePercent = (per100k: number) => `${formatNumber(per100k / 1000, 'CA', 3)}%`;

function YearlyAndMonthly({ yearly, country }: { yearly: number; country: 'CA' | 'US' }) {
  return (
    <>
      <ResultRow strong label="Yearly property tax" value={formatCurrency(yearly, country)} />
      <ResultRow label="Per month" value={formatCurrency(yearly / 12, country)} />
    </>
  );
}

function ExternalLinkText({ href, children }: { href: string; children: string }) {
  return (
    <a className="inline-flex items-center gap-0.5 underline hover:text-ink" href={href} target="_blank" rel="noreferrer">
      {children} <ExternalLink className="size-3" aria-hidden />
    </a>
  );
}

export function CanadaPropertyTax({ status, error, onRetry, manifest, rows, provinceName, provinceCode, cityName, municipality, candidates, onMunicipalityChange, assessed, onAssessedChange, references }: {
  status: 'pending' | 'error' | 'success';
  error: unknown;
  onRetry: () => void;
  manifest: MktiqManifest | null;
  /** The province's municipalities in MKTIQ's table. */
  rows: MunicipalTaxRate[];
  provinceName: string | null;
  /** Statistics Canada province code, e.g. `35`. */
  provinceCode: string | null;
  /** The location's city, when the geocoder gave one. */
  cityName: string | null;
  municipality: MunicipalTaxRate | null;
  /** Municipalities sharing the location's name, when there are several. */
  candidates: MunicipalTaxRate[];
  onMunicipalityChange: (name: string) => void;
  assessed: string;
  onAssessedChange: (value: string) => void;
  /** Amounts offered when the assessed value box is clicked. */
  references: AmountReference[];
}) {
  const [query, setQuery] = useState<string | null>(null);
  const value = parseAmount(assessed);
  const yearly = municipality && value != null ? taxFromRate(value, municipality.per100k) : null;
  const assessment = provinceCode ? manifest?.assessment[provinceCode] : undefined;

  // Municipalities sharing the location's name come first; typing filters the province's list.
  const wanted = query ? nameKey(query) : '';
  const listed = wanted ? rows.filter((row) => nameKey(row.name).includes(wanted)) : [...candidates, ...rows.filter((row) => !candidates.includes(row))];

  return (
    <CalculatorCard id="property-tax-calculator" title="Property tax" sources={[MKTIQ_NAME]} badge={<KindBadge kind="calculated" />}>
      {status === 'pending' ? (
        <Skeleton className="h-24" />
      ) : status === 'error' ? (
        <ErrorState title={`${MKTIQ_NAME} rates could not be loaded`} error={error} onRetry={onRetry} />
      ) : !rows.length ? (
        <Waiting>No municipal rates are published for {provinceName ?? 'this province'}.</Waiting>
      ) : (
        <>
          <div>
            <SearchField label="Municipality" selected={municipality?.name ?? ''} query={query} onQueryChange={setQuery}
              placeholder={candidates.length > 1 ? `Which ${municipalityName(candidates[0].name)}?` : 'Search municipalities'}
              items={listed.map((row) => ({ id: row.name, primary: row.name, secondary: `${row.year} · ${row.scope}`, trailing: ratePercent(row.per100k) }))}
              onPick={(index) => onMunicipalityChange(listed[index].name)} empty={`No municipality matches “${query ?? ''}”.`} />
            {!municipality && cityName && candidates.length < 2 && <p className="mt-1 text-[11.5px] text-ink-3">{cityName} is not in the table; choose a municipality.</p>}
          </div>

          <AmountField label="Assessed value" value={assessed} onChange={onAssessedChange} references={references} country="CA"
            placeholder="From the assessment notice" note={assessment} />

          {municipality ? (
            <dl className="divide-y divide-line border-t border-line pt-1">
              {yearly != null && <YearlyAndMonthly yearly={yearly} country="CA" />}
              <ResultRow label={`Rate, ${municipality.year}`} value={ratePercent(municipality.per100k)} />
            </dl>
          ) : null}
          {municipality && yearly == null && <Waiting>Enter the assessed value.</Waiting>}

          {municipality && (
            <MoreAbout title="About this rate">
              <p>
                {formatCurrency(municipality.per100k, 'CA', { fractionDigits: 2 })} per {formatCurrency(100_000, 'CA')} of assessed value, published by{' '}
                <ExternalLinkText href={municipality.url}>{municipality.publisher}</ExternalLinkText>.
              </p>
              <p>{municipality.scope}{manifest?.scopes[municipality.scope] ? `: ${manifest.scopes[municipality.scope]}` : ''}</p>
              {assessment && <p>{assessment}</p>}
              {manifest && <p>{manifest.attribution} <ExternalLinkText href={manifest.source.url}>{MKTIQ_NAME}</ExternalLinkText></p>}
            </MoreAbout>
          )}
        </>
      )}
    </CalculatorCard>
  );
}

export function UnitedStatesPropertyTax({ status, error, onRetry, ratio, price }: {
  status: 'pending' | 'error' | 'success';
  error: unknown;
  onRetry: () => void;
  ratio: AcsTaxRatio | null;
  /** The mortgage calculator's home price. */
  price: number | null;
}) {
  const money = (value: number) => formatCurrency(value, 'US');
  const withMoe = (value: number, moe: number | null | undefined) => (moe != null ? `${money(value)} ± ${money(moe)}` : money(value));
  return (
    <CalculatorCard id="property-tax-calculator" title="Property tax" sources={[SOURCE_LABELS.acs]} badge={<KindBadge kind="calculated" />}>
      {status === 'pending' ? (
        <Skeleton className="h-24" />
      ) : status === 'error' ? (
        <ErrorState title={`${SOURCE_LABELS.acs} figures could not be loaded`} error={error} onRetry={onRetry} />
      ) : !ratio ? (
        <Waiting>Real estate taxes paid (ACS table {ACS_TAX_TABLES[0]}) are not published for this location’s areas.</Waiting>
      ) : (
        <>
          <dl className="divide-y divide-line border-t border-line pt-1">
            {price != null && <YearlyAndMonthly yearly={(price * ratio.percent) / 100} country="US" />}
            <ResultRow label="Typical rate" note={`${ratio.area.name}, ${formatSurveyPeriod(ratio.taxes.date)}`} value={`${formatNumber(ratio.percent, 'US', 2)}%`} />
          </dl>
          {price == null && <Waiting>Enter a home price above.</Waiting>}
          <MoreAbout title="About this rate">
            <p>
              Median real estate taxes paid ({withMoe(ratio.taxes.value, ratio.taxes.moe)} a year) ÷ median home value ({withMoe(ratio.value.value, ratio.value.moe)}),
              owner-occupied homes, {ratio.area.name} ({acsLevelLabel(ratio.area.level)}), {formatSurveyPeriod(ratio.taxes.date)} 5-year estimates; tables {ACS_TAX_TABLES.join(' and ')}.
            </p>
            <p>The area’s typical tax as a share of value, not this home’s rate: the bill depends on the local assessment, exemptions (such as homestead) and caps, and a purchase is often reassessed at its price.</p>
          </MoreAbout>
        </>
      )}
    </CalculatorCard>
  );
}
