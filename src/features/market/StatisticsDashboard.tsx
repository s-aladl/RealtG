/**
 * The market analytics dashboard shared by Canada (Statistics Canada) and the U.S. (Census Bureau
 * ACS): matched areas, key figures compared with a larger area, an optional chart, and every
 * series by area. Area statistics, not listing prices: nothing here feeds the listing feed or
 * its statistics. Values are shown in the location's own currency and never converted.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { ExternalLink, Info, MapPin } from 'lucide-react';
import { Section, Skeleton } from '@/components/States';
import type { CountryCode } from '@/domain/models/geo';
import type { CensusArea, StatSeries, StatisticsManifest } from '@/domain/statistics/models';
import {
  comparisonPoint, dimensionsLabel, groupAreaSeries, highlightFor, latestPoint, latestStatus, observedPoints, pickHighlight,
  type Highlight, type HighlightValue, type MetricGroup, type TopicOrder,
} from '@/domain/statistics/series';
import { Sparkline } from './charts';
import { formatChange, formatMargin, formatStatValue } from './format';

const COLLAPSE_AFTER = 8;

export type DateFormatter = (series: StatSeries, date: string) => string;

export interface DashboardConfig {
  country: CountryCode;
  highlights: Highlight[];
  levelLabel: (level: string) => string;
  /** "Statistics Canada areas for this location". */
  areasTitle: string;
  highlightsSubtitle: string;
  explorerSubtitle: string;
  topicOrder: TopicOrder;
  /** The larger area a figure is compared with (province or state), or null. */
  compareWith: (area: CensusArea, areas: CensusArea[]) => CensusArea | null;
  dateOf: DateFormatter;
  /** Shown after the key figures. */
  chart?: ReactNode;
  /** Footer lines after the attribution. */
  footer: ReactNode;
}

export function StatisticsDashboard({ manifest, areas, notes, loadingAreas, config }: {
  manifest: StatisticsManifest; areas: CensusArea[]; notes: string[]; loadingAreas: number; config: DashboardConfig;
}) {
  const tables = useMemo(() => new Map(manifest.datasets.map((d) => [d.table, d])), [manifest]);
  const { dateOf, country } = config;
  const highlights = config.highlights.map((highlight) => {
    const value = pickHighlight(highlight, areas);
    const compareWith = value ? config.compareWith(value.area, areas) : null;
    return { highlight, value, context: compareWith ? highlightFor(highlight, compareWith) : null };
  });

  return (
    <div className="space-y-8 p-4 sm:p-6">
      <AreasSummary title={config.areasTitle} areas={areas} notes={notes} loading={loadingAreas > 0} levelLabel={config.levelLabel} />

      <Section id="statcan-highlights" title="Key figures" subtitle={config.highlightsSubtitle}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {highlights.map(({ highlight, value, context }) => (
            <HighlightTile key={highlight.id} label={highlight.label} note={highlight.note} value={value} context={context} dateOf={dateOf}
              statuses={manifest.statuses} levelLabel={config.levelLabel} country={country} />
          ))}
        </div>
      </Section>

      {config.chart}

      <AreaExplorer areas={areas} manifest={manifest} dateOf={dateOf} tables={tables} config={config} />

      <footer className="space-y-1 border-t border-line pt-4 text-[12px] text-ink-3">
        <p>{manifest.attribution} Used under the <a className="underline hover:text-ink" href={manifest.licence.url} target="_blank" rel="noreferrer">{manifest.licence.name}</a>.</p>
        {config.footer}
      </footer>
    </div>
  );
}

/** Placeholder while the manifest and area files load. */
export function StatisticsLoading({ label }: { label: string }) {
  return (
    <div className="space-y-4 p-4 sm:p-6" aria-busy aria-label={label}>
      <Skeleton className="h-16 w-full" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-28" />)}</div>
    </div>
  );
}

function AreasSummary({ title, areas, notes, loading, levelLabel }: { title: string; areas: CensusArea[]; notes: string[]; loading: boolean; levelLabel: (level: string) => string }) {
  return (
    <div className="card space-y-3 p-4">
      <div className="flex items-start gap-2.5">
        <MapPin className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden />
        <div className="min-w-0 space-y-2">
          <p className="text-[13px] font-medium text-ink">{title}</p>
          <ul className="flex flex-wrap gap-1.5" aria-label="Matched census areas">
            {areas.map((area) => (
              <li key={area.id} className="rounded-md border border-line bg-surface-2 px-2 py-0.5 text-[12px] text-ink-2">
                <span className="font-medium text-ink">{area.name}</span> · {levelLabel(area.level)}
              </li>
            ))}
            {loading && <li><Skeleton className="h-6 w-28" /></li>}
          </ul>
        </div>
      </div>
      {notes.length > 0 && (
        <ul className="space-y-1 border-t border-line pt-3 text-[12px] text-ink-3">
          {notes.map((note) => <li key={note} className="flex gap-1.5"><Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />{note}</li>)}
        </ul>
      )}
    </div>
  );
}

function HighlightTile({ label, note, value, context, dateOf, statuses, levelLabel, country }: {
  label: string; note?: string; value: HighlightValue | null; context: HighlightValue | null; dateOf: DateFormatter; statuses: Record<string, string>;
  levelLabel: (level: string) => string; country: CountryCode;
}) {
  if (!value) {
    return (
      <div className="card flex flex-col gap-1 p-4">
        <p className="text-[12px] text-ink-3">{label}</p>
        <p className="text-[19px] font-semibold text-ink-3">—</p>
        <p className="text-[11.5px] text-ink-3">Not published for this location’s areas</p>
      </div>
    );
  }
  const { area, series, latest, previous, kind } = value;
  const unit = kind === 'share' ? 'Percent' : series.unit;
  const change = previous && kind !== 'ratio' ? formatChange(previous.value, latest.value, unit, country) : null;
  const when = (date: string) => (kind === 'sum12' ? `12 months to ${dateOf(series, date)}` : dateOf(series, date));
  return (
    <div className="card flex flex-col gap-1 p-4">
      <p className="text-[12px] text-ink-3">{label}</p>
      <div className="flex items-end justify-between gap-3">
        <p className="tabular text-[19px] font-semibold tracking-tight text-ink">
          {formatHighlight(value, country)}
          {latest.status && <StatusMark status={latest.status} statuses={statuses} />}
          {kind === 'value' && latest.moe != null && <span className="ml-1.5 inline-block text-[11.5px] font-normal whitespace-nowrap text-ink-3" title="Margin of error (90% confidence)">{formatMargin(latest.moe, unit, country)}</span>}
        </p>
        <Sparkline points={observedPoints(series).slice(kind === 'sum12' ? -36 : -40)} label={`${label} trend`} className="h-7 w-24" />
      </div>
      <p className="text-[11.5px] text-ink-2">
        {kind === 'ratio' && value.divisorDate ? `${dateOf(series, latest.date)} value ÷ ${dateOf(series, value.divisorDate)} income` : when(latest.date)} · {area.name} ({levelLabel(area.level)})
      </p>
      {change && previous && <p className="tabular text-[11.5px] text-ink-2">{change} vs {when(previous.date)}</p>}
      {value.alongside && (
        <p className="tabular text-[11.5px] text-ink-2">
          {value.alongside.label}: {formatStatValue(value.alongside.point.value, value.alongside.unit, country)} ({dateOf(value.alongside.series, value.alongside.point.date)})
        </p>
      )}
      {context && <p className="tabular text-[11.5px] text-ink-3">{context.area.name}: {formatHighlight(context, country)} ({kind === 'sum12' ? when(context.latest.date) : dateOf(context.series, context.latest.date)})</p>}
      <p className="mt-auto pt-1 text-[11px] text-ink-3">
        {note} · {value.sources.length > 1 ? 'Tables' : 'Table'} {[...new Set([...value.sources, ...(context?.sources ?? [])])].join(', ')}
      </p>
    </div>
  );
}

function formatHighlight({ kind, latest, series }: HighlightValue, country: CountryCode): string {
  if (kind === 'share') return formatStatValue(latest.value, 'Percent', country);
  if (kind === 'ratio') return `${formatStatValue(Math.round(latest.value * 10) / 10, 'Number', country)}×`;
  return formatStatValue(latest.value, series.unit, country);
}

function StatusMark({ status, statuses }: { status: string; statuses: Record<string, string> }) {
  return (
    <sup className="ml-1 rounded bg-warn-soft px-1 text-[10px] font-semibold text-warn-ink" title={statuses[status] ?? status}>
      {status}
    </sup>
  );
}

function AreaExplorer({ areas, manifest, dateOf, tables, config }: {
  areas: CensusArea[]; manifest: StatisticsManifest; dateOf: DateFormatter; tables: Map<string, StatisticsManifest['datasets'][number]>; config: DashboardConfig;
}) {
  const [selected, setSelected] = useState(areas[0].id);
  const area = areas.find((a) => a.id === selected) ?? areas[0];
  const topics = useMemo(() => groupAreaSeries(area, manifest, config.topicOrder), [area, manifest, config.topicOrder]);
  return (
    <Section id="statcan-all" title="All statistics by area" subtitle={config.explorerSubtitle}>
      <div role="tablist" aria-label="Census area" className="flex flex-wrap gap-1.5">
        {areas.map((a) => (
          <button key={a.id} type="button" role="tab" aria-selected={a.id === area.id} onClick={() => setSelected(a.id)}
            className={`rounded-md border px-2.5 py-1 text-[12.5px] transition-colors ${a.id === area.id ? 'border-accent bg-accent-soft text-accent-ink' : 'border-line bg-surface text-ink-2 hover:bg-surface-2'}`}>
            <span className="font-medium">{a.name}</span> <span className="opacity-75">· {config.levelLabel(a.level)} · {a.series.length}</span>
          </button>
        ))}
      </div>
      <div className="space-y-4" role="tabpanel" aria-label={`${area.name} statistics`}>
        {topics.map(({ topic, label, groups }) => (
          <div key={topic} className="card overflow-hidden">
            <h3 className="border-b border-line bg-surface-2 px-4 py-2 text-[13.5px] font-semibold text-ink">{label}</h3>
            <div className="divide-y divide-line">
              {groups.map((group) => (
                <MetricTable key={`${group.metric}|${group.source}`} group={group} manifest={manifest} dateOf={dateOf} table={tables.get(group.source)} country={config.country} />
              ))}
            </div>
          </div>
        ))}
      </div>
    </Section>
  );
}

function MetricTable({ group, manifest, dateOf, table, country }: {
  group: MetricGroup; manifest: StatisticsManifest; dateOf: DateFormatter; table?: StatisticsManifest['datasets'][number]; country: CountryCode;
}) {
  const label = manifest.metrics[group.metric]?.label ?? group.metric;
  const visible = group.series.slice(0, COLLAPSE_AFTER);
  const hidden = group.series.slice(COLLAPSE_AFTER);
  const hasBreakdown = group.series.some((series) => Object.keys(series.dimensions).length > 0);
  const head = (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-4 pt-3">
      <p className="text-[13px] font-medium text-ink">{label}</p>
      <a className="inline-flex items-center gap-1 text-[11.5px] text-ink-3 hover:text-ink" href={table?.url} target="_blank" rel="noreferrer" title={table?.title ?? undefined}>
        Table {group.source}{table?.frequency ? ` · ${table.frequency}` : ''} <ExternalLink className="size-3" aria-hidden />
      </a>
    </div>
  );
  const rows = (list: StatSeries[]) => list.map((series) => (
    <SeriesRow key={JSON.stringify(series.dimensions)} series={series} manifest={manifest} dateOf={dateOf} breakdown={hasBreakdown} country={country} />
  ));
  return (
    <div className="pb-2">
      {head}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[600px] table-fixed text-[12.5px]">
          <Columns />
          <thead className="sr-only">
            <tr><th>{hasBreakdown ? 'Breakdown' : 'Series'}</th><th>Latest</th><th>Reference period</th><th>Change</th><th>Trend</th></tr>
          </thead>
          <tbody>{rows(visible)}</tbody>
        </table>
      </div>
      {hidden.length > 0 && (
        <details className="group">
          <summary className="px-4 py-1.5 text-[12px] font-medium text-accent-ink">Show {hidden.length} more</summary>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] table-fixed text-[12.5px]"><Columns /><tbody>{rows(hidden)}</tbody></table>
          </div>
        </details>
      )}
    </div>
  );
}

/** Same column widths in every table, so values line up down the page. */
function Columns() {
  return (
    <colgroup>
      <col className="w-[40%]" /><col className="w-[16%]" /><col className="w-[11%]" /><col className="w-[19%]" /><col className="w-[14%]" />
    </colgroup>
  );
}

function SeriesRow({ series, manifest, dateOf, breakdown, country }: {
  series: StatSeries; manifest: StatisticsManifest; dateOf: DateFormatter; breakdown: boolean; country: CountryCode;
}) {
  const latest = latestPoint(series);
  const previous = latest && comparisonPoint(series, latest);
  const change = latest && previous ? formatChange(previous.value, latest.value, series.unit, country) : null;
  const status = latest ? latest.status : latestStatus(series);
  const points = observedPoints(series);
  return (
    <tr className="align-middle">
      <td className="px-4 py-1.5 text-ink-2">{breakdown ? dimensionsLabel(series.dimensions) : series.unit}</td>
      <td className="tabular px-2 py-1.5 font-semibold whitespace-nowrap text-ink">
        {latest ? formatStatValue(latest.value, series.unit, country) : <span className="font-normal text-ink-3" title={status ? manifest.statuses[status] : undefined}>Not available{status ? ` (${status})` : ''}</span>}
        {latest?.status && <StatusMark status={latest.status} statuses={manifest.statuses} />}
        {latest?.moe != null && <span className="block text-[11px] font-normal text-ink-3" title="Margin of error (90% confidence)">{formatMargin(latest.moe, series.unit, country)}</span>}
      </td>
      <td className="tabular px-2 py-1.5 whitespace-nowrap text-ink-3">{latest ? dateOf(series, latest.date) : series.points.at(-1)?.[0] ?? ''}</td>
      <td className="tabular px-2 py-1.5 whitespace-nowrap text-ink-3">{change && previous ? `${change} vs ${dateOf(series, previous.date)}` : ''}</td>
      <td className="px-4 py-1.5 text-right"><Sparkline points={points.slice(-60)} label={`${manifest.metrics[series.metric]?.label ?? series.metric} trend`} className="ml-auto h-6 w-24" /></td>
    </tr>
  );
}
