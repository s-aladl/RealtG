/**
 * Housing market figures for U.S. locations, from Zillow Research (estimated home values, asking rents,
 * forecasts) and the Redfin Data Center (sale prices, asking prices, market activity): the key figure
 * tiles, the comparison with the search's listings, and each source's tab (charts, every series, tables).
 * Each measure is labelled with its kind, so estimated values, sale prices, asking prices and rents are
 * never presented as one another. Calculated figures (appreciation, price to rent, yields, value to
 * income, listings vs benchmarks) use published values only, for the dates shown. Context about areas,
 * not a valuation of any property.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { ExternalLink } from 'lucide-react';
import { Section, Skeleton } from '@/components/States';
import { acsAreaIdFor, marketComparisonArea, marketLevelLabel } from '@/domain/markets/areas';
import { ACTIVITY_HIGHLIGHTS, FORECAST_HORIZONS, KIND_LABELS, PRICE_HIGHLIGHTS, SOURCE_NAMES, type MarketHighlight } from '@/domain/markets/highlights';
import { differenceFrom, newestObservedMonth, priceToRent, priceToRentSeries, summarizeListings, type PriceToRent } from '@/domain/markets/indicators';
import type { MarketDatasetId, MarketManifest, MarketTable, MetricKind } from '@/domain/markets/models';
import type { SearchRadius, SourceLocation } from '@/domain/models/geo';
import { kindOf } from '@/domain/sources/listingKind';
import { locationKeyFor } from '@/domain/sources/models';
import type { CensusArea, StatSeries } from '@/domain/statistics/models';
import { findSeries, highlightFor, latestPoint, newestSeries, observedPoints, pickHighlight, type HighlightValue, type ObservedPoint } from '@/domain/statistics/series';
import { useSourceFeed } from '@/hooks/useSources';
import { formatDate, formatNumber, formatPercent } from '@/i18n/format';
import { useAcsAreasById } from '@/services/statistics/acsQueries';
import type { MarketData } from '@/services/statistics/marketQueries';
import { AppreciationTable } from './Appreciation';
import { LineChart, Sparkline } from './charts';
import { formatAxisValue, formatChange, formatRefDate, formatStatValue, formatSurveyPeriod } from './format';
import { SeriesExplorer } from './SeriesExplorer';
import { SourcePanel, type SourceTableRow } from './SourceTabs';

const COUNTRY = 'US';
/** Area comparisons: the most local area, the state, the country (checked together for colour-blind separation). */
const ROLE_COLORS: Record<'local' | 'state' | 'nation', string> = { local: 'var(--series-asking)', state: 'var(--series-sold)', nation: 'var(--series-third)' };
const KIND_COLORS: Record<MetricKind, string> = {
  estimated_value: 'var(--series-estimate)', sale_price: 'var(--series-sold)', asking_price: 'var(--series-asking)',
  rent: 'var(--series-neutral)', forecast: 'var(--series-neutral)', activity: 'var(--series-neutral)',
};

export const AGENCY_NAMES: Record<MarketDatasetId, string> = { zillow: 'Zillow Research', redfin: 'Redfin Data Center' };

export type DateOf = (series: StatSeries, date: string) => string;

/** Rolling three-month figures (Redfin's ZIP codes and cities) are dated by their last month. */
export function marketDateOf(manifests: (MarketManifest | null)[]): DateOf {
  const frequencies = new Map(manifests.flatMap((manifest) => manifest?.datasets.map((d) => [d.table, d.frequency] as const) ?? []));
  return (series, date) => (/rolling 3/i.test(frequencies.get(series.source) ?? '') ? `3 months to ${formatRefDate(date)}` : formatRefDate(date));
}

// ---------------------------------------------------------------- Tiles

export function KindBadge({ kind }: { kind: MetricKind | 'calculated' }) {
  const label = kind === 'calculated' ? 'Calculated' : KIND_LABELS[kind];
  return (
    <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border border-line px-1.5 py-px text-[10.5px] font-medium text-ink-2">
      {kind !== 'calculated' && <span className="size-1.5 rounded-full" style={{ background: KIND_COLORS[kind] }} aria-hidden />}
      {label}
    </span>
  );
}

function Tile({ label, kind, value, lines, points, footnote }: {
  label: string; kind: MetricKind | 'calculated'; value: string | null; lines: ReactNode[]; points?: ObservedPoint[]; footnote: string;
}) {
  return (
    <div className="card flex flex-col gap-1 p-4">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[12px] text-ink-3">{label}</p>
        {kind !== 'activity' && <KindBadge kind={kind} />}
      </div>
      <div className="flex items-end justify-between gap-3">
        <p className={`tabular text-[19px] font-semibold tracking-tight ${value ? 'text-ink' : 'text-ink-3'}`}>{value ?? '—'}</p>
        {points && points.length > 1 && <Sparkline points={points.slice(-60)} label={`${label} trend`} className="h-7 w-24" />}
      </div>
      {lines.map((line, i) => <p key={i} className="tabular text-[11.5px] text-ink-2">{line}</p>)}
      <p className="mt-auto pt-1 text-[11px] text-ink-3">{footnote}</p>
    </div>
  );
}

function HighlightTile({ highlight, data, dateOf }: { highlight: MarketHighlight; data: MarketData; dateOf: DateOf }) {
  if (data.status === 'pending') return <Skeleton className="h-28" />;
  const { areas } = data;
  const value = pickHighlight(highlight, areas);
  const source = SOURCE_NAMES[highlight.dataset];
  if (!value) {
    return <Tile label={highlight.label} kind={highlight.kind} value={null} lines={[data.status === 'error' ? `${source}’s figures are unavailable (see above)` : 'Not published for this location’s areas']} footnote={`${highlight.note} · ${source}`} />;
  }
  const compare = highlight.count ? null : marketComparisonArea(value.area, areas);
  const context = compare ? highlightFor(highlight, compare) : null;
  const { latest, previous, series, area } = value;
  const change = previous ? formatChange(previous.value, latest.value, series.unit, COUNTRY) : null;
  return (
    <Tile
      label={highlight.label}
      kind={highlight.kind}
      value={formatStatValue(latest.value, series.unit, COUNTRY)}
      points={observedPoints(series)}
      lines={[
        `${dateOf(series, latest.date)} · ${area.name} (${marketLevelLabel(area.level)})`,
        ...(change && previous ? [`${change} vs ${dateOf(series, previous.date)}`] : []),
        ...(context ? [<span key="c" className="text-ink-3">{context.area.name}: {formatStatValue(context.latest.value, context.series.unit, COUNTRY)} ({dateOf(context.series, context.latest.date)})</span>] : []),
      ]}
      footnote={`${highlight.note} · ${source}, table ${series.source}`}
    />
  );
}

/** The most local area that publishes both a home value and a rent for a common month. */
function priceToRentOf(areas: CensusArea[]): { area: CensusArea; ratio: PriceToRent } | null {
  for (const area of areas) {
    const value = newestSeries(findSeries(area, 'home_value_index'));
    const rent = newestSeries(findSeries(area, 'rent_index'));
    const ratio = value && rent ? priceToRent(value, rent) : null;
    if (ratio) return { area, ratio };
  }
  return null;
}

/** Key figures: prices and rents (Zillow and Redfin), with the figures calculated from them. */
export function MarketPrices({ zillow, redfin, dateOf }: { zillow: MarketData; redfin: MarketData; dateOf: DateOf }) {
  const setOf = (dataset: MarketDatasetId) => (dataset === 'zillow' ? zillow : redfin);
  const ptr = priceToRentOf(zillow.areas);
  // Compared with the state, or the country when the state has no rents (Zillow publishes none for states).
  const ptrContext = ptr && ptr.area.level !== 'nation'
    ? priceToRentOf(zillow.areas.filter((a) => a !== ptr.area && (a.level === 'nation' || (a.level === 'state' && ptr.area.level !== 'state'))))
    : null;
  const where = (area: CensusArea) => `${area.name} (${marketLevelLabel(area.level)})`;
  const zillowPending = zillow.status === 'pending';
  return (
    <Section id="market-prices" title="Home prices and rents"
      subtitle="Zillow Research and Redfin Data Center, monthly. Each figure comes from the most local area that publishes it and is compared with the state. Estimated values, sale prices, asking prices and rents are different measures; the label on each tile says which.">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {PRICE_HIGHLIGHTS.map((h) => <HighlightTile key={h.id} highlight={h} data={setOf(h.dataset)} dateOf={dateOf} />)}
        {zillowPending ? <Skeleton className="h-28" /> : (
          <Tile label="Price to rent ratio" kind="calculated" value={ptr ? `${formatNumber(ptr.ratio.ratio, COUNTRY, 1)}×` : null}
            lines={ptr ? [`${formatRefDate(ptr.ratio.date)} · ${where(ptr.area)}`, ...(ptrContext ? [<span key="c" className="text-ink-3">{ptrContext.area.name}: {formatNumber(ptrContext.ratio.ratio, COUNTRY, 1)}×</span>] : [])]
              : ['Needs a home value and a rent for the same area and month']}
            footnote="Typical home value ÷ 12 months of typical asking rent, same area and month · Zillow ZHVI and ZORI" />
        )}
        {zillowPending ? <Skeleton className="h-28" /> : (
          <Tile label="Gross rental yield" kind="calculated" value={ptr ? formatPercent(ptr.ratio.grossYield, COUNTRY) : null}
            lines={ptr ? [`${formatRefDate(ptr.ratio.date)} · ${where(ptr.area)}`, ...(ptrContext ? [<span key="c" className="text-ink-3">{ptrContext.area.name}: {formatPercent(ptrContext.ratio.grossYield, COUNTRY)}</span>] : [])]
              : ['Needs a home value and a rent for the same area and month']}
            footnote="12 months of typical asking rent ÷ typical home value, before taxes, insurance, upkeep and vacancy. An area estimate, not the yield of any property · Zillow" />
        )}
        {zillowPending ? <Skeleton className="h-28" /> : <ValueToIncomeTile areas={zillow.areas} />}
      </div>
    </Section>
  );
}

/** Zillow's typical home value ÷ the ACS median household income of the same area. */
function ValueToIncomeTile({ areas }: { areas: CensusArea[] }) {
  const pairs = areas.map((area) => ({ area, acsId: acsAreaIdFor(area, 'zillow') })).filter((p): p is { area: CensusArea; acsId: string } => !!p.acsId);
  const acs = useAcsAreasById(pairs.map((p) => p.acsId));
  const values = pairs.flatMap(({ area, acsId }) => {
    const value = newestSeries(findSeries(area, 'home_value_index'));
    const income = acs.find((a) => a.id === acsId);
    const incomeSeries = income && newestSeries(findSeries(income, 'median_household_income'));
    const v = value && latestPoint(value);
    const i = incomeSeries && latestPoint(incomeSeries);
    return v && i && i.value > 0 ? [{ area, value: v, income: i, ratio: v.value / i.value, incomeSource: incomeSeries!.source }] : [];
  });
  const best = values[0];
  const state = best && values.find((v) => v.area.level === (best.area.level === 'state' ? 'nation' : 'state'));
  return (
    <Tile label="Home value to household income" kind="calculated" value={best ? `${formatNumber(best.ratio, COUNTRY, 1)}×` : null}
      lines={best ? [
        `${formatRefDate(best.value.date)} value ÷ ${formatSurveyPeriod(best.income.date)} income · ${best.area.name} (${marketLevelLabel(best.area.level)})`,
        ...(state ? [<span key="c" className="text-ink-3">{state.area.name}: {formatNumber(state.ratio, COUNTRY, 1)}×</span>] : []),
      ] : ['Needs a home value and an ACS household income for the same area']}
      footnote={`Typical home value (Zillow) ÷ median household income (ACS 5-year estimate${best ? `, table ${best.incomeSource}` : ''}, in that period’s dollars)`} />
  );
}

/** Key figures: Redfin's market activity and competition. */
export function MarketActivity({ redfin, dateOf }: { redfin: MarketData; dateOf: DateOf }) {
  if (redfin.status !== 'pending' && !redfin.areas.length) return null;
  return (
    <Section id="market-activity" title="Market activity and competition"
      subtitle="Redfin Data Center, from MLS records, not seasonally adjusted: compare a month with the same month a year earlier. ZIP code and city figures cover rolling three-month periods.">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {ACTIVITY_HIGHLIGHTS.map((h) => <HighlightTile key={h.id} highlight={h} data={redfin} dateOf={dateOf} />)}
      </div>
    </Section>
  );
}

// ---------------------------------------------------------------- Listings vs benchmarks

export function ListingsVsBenchmarks({ location, radius, zillow, redfin, dateOf }: {
  location: SourceLocation; radius: SearchRadius | null; zillow: CensusArea[]; redfin: CensusArea[]; dateOf: DateOf;
}) {
  const feed = useSourceFeed(locationKeyFor(location.id, radius));
  const summary = useMemo(() => summarizeListings(feed.properties.filter((p) => kindOf(p.listing) === 'home').map((p) => p.listing)), [feed.properties]);
  const benchmarks: { label: string; kind: MetricKind; value: HighlightValue | null; mine: number | null; per?: boolean }[] = [
    { label: 'Median asking price of new listings', kind: 'asking_price', value: pickHighlight(PRICE_HIGHLIGHTS.find((h) => h.id === 'asking-price')!, redfin), mine: summary.medianPrice },
    { label: 'Median sale price', kind: 'sale_price', value: pickHighlight(PRICE_HIGHLIGHTS.find((h) => h.id === 'sale-price')!, redfin), mine: summary.medianPrice },
    { label: 'Typical home value (estimate)', kind: 'estimated_value', value: pickHighlight(PRICE_HIGHLIGHTS.find((h) => h.id === 'zhvi')!, zillow), mine: summary.medianPrice },
    { label: 'Median sale price per sq ft', kind: 'sale_price', value: pickHighlight(PRICE_HIGHLIGHTS.find((h) => h.id === 'sale-ppsf')!, redfin), mine: summary.medianPricePerSqft, per: true },
  ];
  const searched = feed.location?.lastSearchedAt;
  return (
    <Section id="market-listings" title="Your listings and area benchmarks"
      subtitle={`Median canonical asking price of the homes found by this location’s last search (each property once; lots and land left out), next to the area figures. Your search covers ${radius ? `a ${radius.value} ${radius.unit} square` : 'the ZIP code area'}; each benchmark covers the area named. Context only, not a valuation.`}>
      <div className="card overflow-x-auto">
        {summary.count === 0 ? (
          <p className="p-4 text-[12.5px] text-ink-3">
            {feed.hasSuccessfulSearch ? 'The last search found no homes with an asking price.' : 'Search this location (sidebar Search button) to compare its listings with these benchmarks.'}
          </p>
        ) : (
          <table className="w-full min-w-[620px] text-[12.5px]">
            <caption className="px-4 pt-3 text-left text-[12px] text-ink-2">
              {summary.count} homes with an asking price{summary.sizedCount !== summary.count ? ` (${summary.sizedCount} with a living area)` : ''}
              {searched ? `, searched ${formatDate(searched, COUNTRY, 'dateTime')}` : ''}: median {summary.medianPrice != null ? formatStatValue(summary.medianPrice, 'Dollars', COUNTRY) : '—'}
              {summary.medianPricePerSqft != null ? `, ${formatStatValue(summary.medianPricePerSqft, 'Dollars', COUNTRY)} per sq ft` : ''}
            </caption>
            <thead className="border-b border-line text-left text-[11.5px] text-ink-3">
              <tr><th className="px-4 py-2 font-medium">Benchmark</th><th className="px-2 py-2 font-medium">Area and period</th><th className="px-2 py-2 text-right font-medium">Benchmark</th><th className="px-4 py-2 text-right font-medium">Your listings’ median</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {benchmarks.map(({ label, kind, value, mine, per }) => {
                const difference = value && mine != null ? differenceFrom(mine, value.latest.value) : null;
                return (
                  <tr key={label}>
                    <td className="px-4 py-2"><span className="text-ink">{label}</span> <KindBadge kind={kind} /></td>
                    <td className="px-2 py-2 text-ink-2">{value ? `${value.area.name} (${marketLevelLabel(value.area.level)}), ${dateOf(value.series, value.latest.date)}` : 'Not published'}</td>
                    <td className="tabular px-2 py-2 text-right whitespace-nowrap text-ink">{value ? formatStatValue(value.latest.value, 'Dollars', COUNTRY) : '—'}</td>
                    <td className="tabular px-4 py-2 text-right whitespace-nowrap">
                      {mine != null ? <span className="text-ink">{formatStatValue(mine, 'Dollars', COUNTRY)}{per ? ' /sq ft' : ''}</span> : <span className="text-ink-3">—</span>}
                      {difference != null && <span className="block text-[11px] text-ink-2">{formatPercent(difference, COUNTRY, { signed: true })} vs benchmark</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </Section>
  );
}

// ---------------------------------------------------------------- Source tabs

/** One source's tab: what it publishes and how current it is, its charts, every series of the matched areas, its files. */
export function MarketSourcePanel({ data, dateOf, children }: { data: MarketData; dateOf: DateOf; children?: ReactNode }) {
  const { manifest } = data;
  const name = AGENCY_NAMES[data.dataset];
  return (
    <SourcePanel name={name} status={data.status} error={data.error} onRetry={data.refetch} hasAreas={data.areas.length > 0}
      emptyDescription={data.notes[0]} about={manifest ? <MarketAbout manifest={manifest} /> : <p>{name}</p>}
      tables={manifest?.datasets.map(tableRow) ?? []}>
      {children}
      {manifest && (
        <SeriesExplorer id={`${data.dataset}-all`} title="All series by area" areas={data.areas} published={manifest}
          subtitle={`Every series ${SOURCE_NAMES[data.dataset]} publishes for each matched area, with its latest value, the change from a year earlier, and its history.`}
          config={{
            country: COUNTRY, levelLabel: marketLevelLabel, topicOrder: manifest.topics ?? [], dateOf,
            metricBadge: (metric) => {
              const kind = manifest.metrics[metric]?.kind;
              return kind && kind !== 'activity' ? <KindBadge kind={kind} /> : null;
            },
          }} />
      )}
    </SourcePanel>
  );
}

function releasedAt(manifest: MarketManifest): string | null {
  const times = manifest.datasets.map((d) => (d.upstream?.lastModified ? new Date(d.upstream.lastModified).getTime() : NaN)).filter((t) => !Number.isNaN(t));
  return times.length ? new Date(Math.max(...times)).toISOString() : null;
}

function MarketAbout({ manifest }: { manifest: MarketManifest }) {
  const newest = newestObservedMonth(manifest.datasets);
  const released = releasedAt(manifest);
  return (
    <>
      <p className="font-medium text-ink">{manifest.title}</p>
      {manifest.notes?.map((note) => <p key={note}>{note}</p>)}
      <p className="text-[12px] text-ink-3">
        {manifest.datasets.length} files{newest ? `, newest month ${formatRefDate(newest)}` : ''}; released by {SOURCE_NAMES[manifest.dataset]} {released ? formatDate(released, COUNTRY) : 'on an unknown date'}, imported {formatDate(manifest.generated, COUNTRY)}.
        {' '}<a className="underline hover:text-ink" href={manifest.licence.url} target="_blank" rel="noreferrer">{manifest.licence.name}</a>.
      </p>
    </>
  );
}

const tableRow = (table: MarketTable): SourceTableRow => ({
  id: table.table,
  url: table.url,
  title: table.title,
  details: [
    marketLevelLabel(table.level),
    table.frequency,
    table.firstDate && table.lastDate ? `${formatRefDate(table.firstDate)} to ${formatRefDate(table.lastDate)}` : null,
    table.areas ? `${formatNumber(table.areas, COUNTRY, 0)} areas` : null,
    table.upstream?.lastModified ? `released ${formatDate(table.upstream.lastModified, COUNTRY)}` : null,
  ].filter((detail): detail is string => !!detail),
});

// ---------------------------------------------------------------- History

export type HistoryView = 'values' | 'rents' | 'ratio' | 'sales';
const HISTORY_VIEWS: { key: HistoryView; label: string }[] = [
  { key: 'values', label: 'Home values' },
  { key: 'rents', label: 'Rents' },
  { key: 'ratio', label: 'Price to rent' },
  { key: 'sales', label: 'Sale and asking prices' },
];

const NO_AREAS: CensusArea[] = [];

/** The most local area publishing `metric`, the state and the country: one line each, coloured by role. */
function areaLines(areas: CensusArea[], metric: string) {
  const withMetric = areas.filter((area) => findSeries(area, metric).length > 0);
  const local = withMetric.find((area) => area.level !== 'state' && area.level !== 'nation');
  const picks = [
    local && { area: local, color: ROLE_COLORS.local },
    ...withMetric.filter((area) => area.level === 'state').slice(0, 1).map((area) => ({ area, color: ROLE_COLORS.state })),
    ...withMetric.filter((area) => area.level === 'nation').slice(0, 1).map((area) => ({ area, color: ROLE_COLORS.nation })),
  ].filter((pick): pick is { area: CensusArea; color: string } => !!pick);
  return picks.map(({ area, color }) => ({ area, color, series: newestSeries(findSeries(area, metric))! }));
}

/** History chart of the given views: Zillow's values, rents and price to rent; Redfin's sale and asking prices. */
export function PriceHistory({ id, title, views, zillow = NO_AREAS, redfin = NO_AREAS, dateOf }: {
  id: string; title: string; views: HistoryView[]; zillow?: CensusArea[]; redfin?: CensusArea[]; dateOf: DateOf;
}) {
  const [view, setView] = useState<HistoryView>(views[0]);
  const [years, setYears] = useState<5 | 10 | null>(10);
  const { lines, unit, subtitle } = useMemo(() => {
    if (view === 'sales') {
      const area = redfin.find((a) => findSeries(a, 'median_sale_price').length && findSeries(a, 'median_new_listing_price').length);
      if (!area) return { lines: [], unit: 'Dollars', subtitle: '' };
      const sale = newestSeries(findSeries(area, 'median_sale_price'))!;
      const asking = newestSeries(findSeries(area, 'median_new_listing_price'))!;
      return {
        unit: 'Dollars',
        subtitle: `${area.name} (${marketLevelLabel(area.level)}): median price of homes sold, and median asking price of homes newly listed, in the same period${area.level === 'zip_code' || area.level === 'city' ? ' (each point covers the three months to that month)' : ''}. Redfin; not seasonally adjusted.`,
        lines: [
          { label: 'Median sale price', color: KIND_COLORS.sale_price, points: observedPoints(sale), series: sale },
          { label: 'Median asking price (new listings)', color: KIND_COLORS.asking_price, points: observedPoints(asking), series: asking },
        ],
      };
    }
    if (view === 'ratio') {
      const picks = areaLines(zillow, 'home_value_index').flatMap((pick) => {
        const rent = newestSeries(findSeries(pick.area, 'rent_index'));
        const points = rent ? priceToRentSeries(pick.series, rent) : [];
        return points.length ? [{ label: `${pick.area.name} (${marketLevelLabel(pick.area.level)})`, color: pick.color, points, series: pick.series }] : [];
      });
      return { lines: picks, unit: 'Number', subtitle: 'Typical home value ÷ 12 months of typical asking rent, for months with both (Zillow ZHVI and ZORI). Higher means homes cost more relative to rents.' };
    }
    const metric = view === 'values' ? 'home_value_index' : 'rent_index';
    return {
      unit: 'Dollars',
      subtitle: view === 'values'
        ? 'Zillow Home Value Index: estimated typical value of homes in the middle third of values, seasonally adjusted.'
        : 'Zillow Observed Rent Index: typical asking rent of listed rentals, all homes and apartments (from 2015).',
      lines: areaLines(zillow, metric).map(({ area, color, series }) => ({ label: `${area.name} (${marketLevelLabel(area.level)})`, color, points: observedPoints(series), series })),
    };
  }, [view, zillow, redfin]);

  const newest = Math.max(0, ...lines.flatMap((line) => line.points.slice(-1).map((p) => Number(p.date.slice(0, 4)))));
  const from = years ? `${newest - years}${lines[0]?.points.at(-1)?.date.slice(4) ?? ''}` : '';
  const shown = lines.map((line) => ({ ...line, points: line.points.filter((p) => p.date >= from) }));
  const format = (value: number) => (unit === 'Number' ? `${formatNumber(value, COUNTRY, 1)}×` : formatAxisValue(value, unit, COUNTRY));
  const options = HISTORY_VIEWS.filter((option) => views.includes(option.key));
  return (
    <Section id={id} title={title} subtitle={subtitle || 'Not published for this location’s areas.'}
      actions={
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {options.length > 1 && (
            <>
              <div className="flex flex-wrap gap-1" role="group" aria-label="Measure">
                {options.map((option) => (
                  <button key={option.key} type="button" className={`btn ${view === option.key ? 'border-accent text-accent-ink' : ''}`} aria-pressed={view === option.key} onClick={() => setView(option.key)}>{option.label}</button>
                ))}
              </div>
              <span className="hidden h-6 w-px bg-line sm:block" aria-hidden />
            </>
          )}
          <div className="flex gap-1" role="group" aria-label="Period">
            {([5, 10, null] as const).map((option) => (
              <button key={String(option)} type="button" className={`btn ${years === option ? 'border-accent text-accent-ink' : ''}`} aria-pressed={years === option} onClick={() => setYears(option)}>
                {option ? `${option} years` : 'All'}
              </button>
            ))}
          </div>
        </div>
      }>
      <div className="card p-4">
        {shown.some((line) => line.points.length > 1)
          ? <LineChart title={`${HISTORY_VIEWS.find((v) => v.key === view)!.label} by area`} lines={shown} format={format} formatDate={(date) => dateOf(lines[0].series, date)} />
          : <p className="text-[12.5px] text-ink-3">No history is published for this location’s areas.</p>}
      </div>
    </Section>
  );
}

/** Zillow's Home Value Index change over 1, 5 and 10 years, by area. */
export function ZillowAppreciation({ areas }: { areas: CensusArea[] }) {
  return (
    <AppreciationTable id="market-appreciation" title="Appreciation of the typical home value" areas={areas} metric="home_value_index"
      levelLabel={marketLevelLabel} country={COUNTRY} valueLabel="Typical value"
      subtitle="Change in Zillow’s Home Value Index from the same month 1, 5 and 10 years earlier, with the yearly rate. An area’s estimated typical value, not the price history of any home; not adjusted for inflation." />
  );
}

// ---------------------------------------------------------------- Forecast

export function Forecast({ areas }: { areas: CensusArea[] }) {
  const rows = (area: CensusArea) => FORECAST_HORIZONS.flatMap((horizon) => {
    const series = newestSeries(findSeries(area, 'home_value_forecast', { Horizon: horizon }));
    const point = series && latestPoint(series);
    return point ? [{ horizon, point }] : [];
  });
  // Zillow forecasts ZIP codes and metro areas (and the nation), not cities, counties or states.
  const columns = areas.map((area) => ({ area, lines: rows(area) })).filter((column) => column.lines.length > 0);
  if (!columns.length) return null;
  const [first] = columns;
  return (
    <Section id="market-forecast" title="Zillow’s home value forecast"
      subtitle="Zillow’s forecast of the change in its Home Value Index from the newest month, for the areas it forecasts (ZIP codes, metro areas and the country). A model’s projection, not an observed value; forecasts are revised every month.">
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[480px] text-[12.5px]">
          <thead className="border-b border-line bg-surface-2 text-left text-[11.5px] text-ink-3">
            <tr>
              <th className="px-4 py-2 font-medium">Horizon</th>
              {columns.map(({ area }) => <th key={area.id} className="w-44 px-4 py-2 text-right font-medium">{area.name} ({marketLevelLabel(area.level)})</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {first.lines.map(({ horizon, point }) => (
              <tr key={horizon}>
                <td className="px-4 py-2 text-ink-2">{horizon}, to {formatRefDate(point.date)}</td>
                {columns.map(({ area, lines }, i) => {
                  const cell = lines.find((line) => line.horizon === horizon && line.point.date === point.date);
                  return (
                    <td key={area.id} className={`tabular px-4 py-2 text-right ${i === 0 ? 'font-medium text-ink' : 'text-ink-2'}`}>
                      {cell ? formatPercent(cell.point.value, COUNTRY, { signed: true }) : <span className="text-ink-3" title="Not forecast for this month">—</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

// ---------------------------------------------------------------- Attribution and freshness

/** Attribution, licence and freshness of each loaded source, for the page footer. */
export function MarketAttribution({ sets }: { sets: MarketData[] }) {
  return sets.map((set) => set.manifest).filter((m): m is MarketManifest => !!m).map((manifest) => {
    const newest = newestObservedMonth(manifest.datasets);
    const released = releasedAt(manifest);
    return (
      <p key={manifest.dataset}>
        {manifest.attribution} Used under: <a className="underline hover:text-ink" href={manifest.licence.url} target="_blank" rel="noreferrer">{manifest.licence.name} <ExternalLink className="inline size-3" aria-hidden /></a>.
        {' '}{newest ? `Newest month ${formatRefDate(newest)}; ` : ''}files released by {SOURCE_NAMES[manifest.dataset]} {released ? formatDate(released, COUNTRY) : 'on an unknown date'}, imported {formatDate(manifest.generated, COUNTRY)}.
      </p>
    );
  });
}
