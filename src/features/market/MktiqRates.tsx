/**
 * MKTIQ Research's tab under Data by source (Canada): the location's municipal property tax rate, the rates of
 * every municipality MKTIQ lists in the province, and the publications and licences behind them. Shown only
 * when MKTIQ publishes rates for the province.
 */
import { useMemo, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { Section } from '@/components/States';
import { municipalityName, type MunicipalityMatch } from '@/domain/finance/propertyTax';
import type { MktiqManifest, MunicipalTaxRate } from '@/domain/mktiq/models';
import { nameKey } from '@/domain/statistics/series';
import { formatCurrency, formatDate, formatNumber } from '@/i18n/format';
import { MKTIQ_NAME } from './sourceNames';
import { FigureTile, TileGrid } from './Tiles';

const COUNTRY = 'CA';
const PAGE = 25;
const percent = (per100k: number) => `${formatNumber(per100k / 1000, COUNTRY, 3)}%`;
const per100kLabel = (per100k: number) => `${formatCurrency(per100k, COUNTRY, { fractionDigits: 2 })} per ${formatCurrency(100_000, COUNTRY)}`;

function Link({ href, children }: { href: string; children: string }) {
  return (
    <a className="inline-flex items-center gap-0.5 underline hover:text-ink" href={href} target="_blank" rel="noreferrer">
      {children} <ExternalLink className="size-3" aria-hidden />
    </a>
  );
}

export function MktiqPanel({ manifest, rows, provinceName, provinceCode, cityName, match }: {
  manifest: MktiqManifest;
  /** The province's municipalities (at least one). */
  rows: MunicipalTaxRate[];
  provinceName: string;
  provinceCode: string;
  cityName: string | null;
  match: MunicipalityMatch;
}) {
  const province = provinceName;
  return (
    <>
      <div className="space-y-1 text-[12.5px] text-ink-2">
        <p>{MKTIQ_NAME}: residential property tax rates of {formatNumber(manifest.coverage.municipalities, COUNTRY)} municipalities across Canada, each copied from the municipality’s or province’s published rates. The property tax calculator uses them.</p>
        <p className="text-[12px] text-ink-3">
          {[manifest.source.version && `Version ${manifest.source.version}`, manifest.source.updated && `updated ${formatDate(manifest.source.updated, COUNTRY)}`,
            manifest.source.period, `imported ${formatDate(manifest.generated, COUNTRY)}`].filter(Boolean).join(' · ')}
          {' · '}<Link href={manifest.source.url}>{manifest.source.title}</Link>
        </p>
      </div>

      <Section id="mktiq-location" title="This location">
        <TileGrid columns={3}>
          <LocationRate match={match} cityName={cityName} province={province} />
        </TileGrid>
      </Section>

      <RateTable rows={rows} province={province} highlight={match.match ? [match.match] : match.candidates} />

      <Section id="mktiq-notes" title="What the rates cover">
        <ul className="space-y-1 text-[12.5px] text-ink-2">
          {manifest.assessment[provinceCode] && <li>{manifest.assessment[provinceCode]}</li>}
          {[...new Set(rows.map((row) => row.scope))].map((scope) => <li key={scope}><span className="text-ink">{scope}:</span> {manifest.scopes[scope] ?? 'as published'}</li>)}
          <li>Rates are as each publisher set them for the tax year shown; they are not adjusted, averaged or filled in.</li>
        </ul>
      </Section>

      <Sources manifest={manifest} />
    </>
  );
}

function LocationRate({ match, cityName, province }: { match: MunicipalityMatch; cityName: string | null; province: string }) {
  const row = match.match;
  if (row) {
    return (
      <FigureTile sources={[MKTIQ_NAME]} label="Residential property tax rate" value={percent(row.per100k)}
        lines={[`${row.year} · ${row.name}`, per100kLabel(row.per100k)]} footnote={`${row.scope} · published by ${row.publisher}`} />
    );
  }
  const shared = match.candidates;
  return (
    <FigureTile sources={[MKTIQ_NAME]} label="Residential property tax rate" value={null}
      lines={shared.length > 1
        ? [`${shared.length} municipalities are named ${municipalityName(shared[0].name)}:`, ...shared.map((r) => `${r.name}: ${percent(r.per100k)} (${r.year})`)]
        : [cityName ? `No municipality named ${cityName} in ${province}` : 'The city of this location is not known']}
      footnote="See the table below" />
  );
}

function RateTable({ rows, province, highlight }: { rows: MunicipalTaxRate[]; province: string; highlight: MunicipalTaxRate[] }) {
  const [filter, setFilter] = useState('');
  const [all, setAll] = useState(false);
  const shown = useMemo(() => {
    const wanted = nameKey(filter);
    const matching = wanted ? rows.filter((row) => nameKey(row.name).includes(wanted)) : rows;
    // The location's municipality first.
    return [...matching.filter((row) => highlight.includes(row)), ...matching.filter((row) => !highlight.includes(row))];
  }, [rows, filter, highlight]);
  const visible = all || filter ? shown : shown.slice(0, PAGE);

  return (
    <Section id="mktiq-rates" title={`Rates in ${province}`}
      subtitle={`${rows.length} municipalities, as percent of assessed value and tax per $100,000 of assessment.`}
      actions={<input type="search" className="field w-48" placeholder="Filter municipalities" aria-label="Filter municipalities" value={filter} onChange={(event) => setFilter(event.target.value)} />}>
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[640px] text-[12.5px]">
          <thead className="border-b border-line text-left text-[11.5px] text-ink-3">
            <tr>
              <th className="px-4 py-2 font-medium">Municipality</th><th className="px-2 py-2 font-medium">Tax year</th>
              <th className="px-2 py-2 text-right font-medium">Rate</th><th className="px-2 py-2 text-right font-medium">Per $100,000</th>
              <th className="px-2 py-2 font-medium">Covers</th><th className="px-4 py-2 font-medium">Published by</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {visible.map((row) => (
              <tr key={row.name} className={highlight.includes(row) ? 'bg-accent-soft' : undefined}>
                <td className="px-4 py-1.5 text-ink">{row.name}</td>
                <td className="px-2 py-1.5 text-ink-2">{row.year}</td>
                <td className="tabular px-2 py-1.5 text-right font-medium text-ink">{percent(row.per100k)}</td>
                <td className="tabular px-2 py-1.5 text-right text-ink-2">{formatCurrency(row.per100k, COUNTRY, { fractionDigits: 2 })}</td>
                <td className="px-2 py-1.5 text-ink-2">{row.scope}</td>
                <td className="px-4 py-1.5 text-ink-2"><Link href={row.url}>{row.publisher}</Link></td>
              </tr>
            ))}
            {visible.length === 0 && <tr><td colSpan={6} className="px-4 py-3 text-ink-3">No municipality matches “{filter}”.</td></tr>}
          </tbody>
        </table>
        {!all && !filter && shown.length > PAGE && (
          <button type="button" className="w-full border-t border-line px-4 py-2 text-[12.5px] font-medium text-accent-ink hover:bg-surface-2" onClick={() => setAll(true)}>
            Show all {shown.length}
          </button>
        )}
      </div>
    </Section>
  );
}

function Sources({ manifest }: { manifest: MktiqManifest }) {
  return (
    <details className="card">
      <summary className="cursor-pointer px-4 py-3 text-[13px] font-medium text-ink">Publications and licences behind {MKTIQ_NAME}’s table</summary>
      <div className="space-y-3 border-t border-line px-4 py-3 text-[12.5px] text-ink-2">
        <ul className="space-y-1">
          {manifest.licences.map((licence) => (
            <li key={licence.name}>
              <span className="text-ink">{licence.name}</span>
              {licence.urls.length === 1 ? <> · <Link href={licence.urls[0]}>terms</Link></> : licence.urls.length > 1 ? ` · ${licence.urls.length} publications` : null}
            </li>
          ))}
        </ul>
        {manifest.citation && <p className="text-[12px] text-ink-3">Cite as: {manifest.citation}</p>}
        <p className="text-[12px] text-ink-3"><Link href={manifest.source.file}>Download MKTIQ’s CSV</Link></p>
      </div>
    </details>
  );
}
