/**
 * Every series one source publishes for the location's matched areas: an area picker, the area's series
 * grouped by topic, then by measure and table, each with its latest value, change, trend and, on request,
 * every value published for it (newest first, with statuses and margins of error).
 */
import { useMemo, useState, type ReactNode } from 'react';
import { ChevronRight, ExternalLink } from 'lucide-react';
import { Section, useHeadingLevel } from '@/components/States';
import type { CountryCode } from '@/domain/models/geo';
import type { CensusArea, StatSeries, StatisticsManifest } from '@/domain/statistics/models';
import {
  comparisonPoint, dimensionsLabel, groupAreaSeries, latestPoint, latestStatus, observedPoints, publishedEntries,
  type MetricGroup, type TopicOrder,
} from '@/domain/statistics/series';
import { Sparkline } from './charts';
import { formatChange, formatMargin, formatStatValue } from './format';
import { StatusMark, type DateFormatter } from './KeyFigures';

const COLLAPSE_AFTER = 8;

type Published = Pick<StatisticsManifest, 'datasets' | 'metrics' | 'statuses'>;
type Dataset = Published['datasets'][number];

export interface ExplorerConfig {
  country: CountryCode;
  levelLabel: (level: string) => string;
  topicOrder: TopicOrder;
  dateOf: DateFormatter;
  /** Shown next to a measure's name, e.g. Zillow's and Redfin's kind of figure. */
  metricBadge?: (metric: string) => ReactNode;
}

export function SeriesExplorer({ id, title, subtitle, areas, published, config }: {
  id: string; title: string; subtitle: string; areas: CensusArea[]; published: Published; config: ExplorerConfig;
}) {
  const [selected, setSelected] = useState(areas[0]?.id);
  const area = areas.find((a) => a.id === selected) ?? areas[0];
  const tables = useMemo(() => new Map(published.datasets.map((d) => [d.table, d])), [published]);
  const topics = useMemo(() => (area ? groupAreaSeries(area, published, config.topicOrder) : []), [area, published, config.topicOrder]);
  const TopicHeading = useHeadingLevel() === 3 ? 'h4' : 'h3';
  if (!area) return null;
  return (
    <Section id={id} title={title} subtitle={subtitle}>
      <div role="tablist" aria-label="Area" className="flex flex-wrap gap-1.5">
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
            <TopicHeading className="border-b border-line bg-surface-2 px-4 py-2 text-[13.5px] font-semibold text-ink">{label}</TopicHeading>
            <div className="divide-y divide-line">
              {groups.map((group) => (
                <MetricTable key={`${group.metric}|${group.source}`} group={group} published={published} table={tables.get(group.source)} config={config} />
              ))}
            </div>
          </div>
        ))}
      </div>
    </Section>
  );
}

function MetricTable({ group, published, table, config }: { group: MetricGroup; published: Published; table?: Dataset; config: ExplorerConfig }) {
  const label = published.metrics[group.metric]?.label ?? group.metric;
  const visible = group.series.slice(0, COLLAPSE_AFTER);
  const hidden = group.series.slice(COLLAPSE_AFTER);
  const hasBreakdown = group.series.some((series) => Object.keys(series.dimensions).length > 0);
  const rows = (list: StatSeries[]) => list.map((series) => (
    <SeriesRows key={JSON.stringify(series.dimensions)} series={series} published={published} breakdown={hasBreakdown} config={config} />
  ));
  return (
    <div className="pb-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-4 pt-3">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] font-medium text-ink">{label}{config.metricBadge?.(group.metric)}</p>
        <a className="inline-flex items-center gap-1 text-[11.5px] text-ink-3 hover:text-ink" href={table?.url} target="_blank" rel="noreferrer" title={table?.title ?? undefined}>
          Table {group.source}{table?.frequency ? ` · ${table.frequency}` : ''} <ExternalLink className="size-3" aria-hidden />
        </a>
      </div>
      <SeriesTable caption={label} breakdown={hasBreakdown}>{rows(visible)}</SeriesTable>
      {hidden.length > 0 && (
        <details className="group">
          <summary className="px-4 py-1.5 text-[12px] font-medium text-accent-ink">Show {hidden.length} more</summary>
          <SeriesTable caption={`${label}, continued`} breakdown={hasBreakdown}>{rows(hidden)}</SeriesTable>
        </details>
      )}
    </div>
  );
}

/** Same column widths in every table, so values line up down the page. */
function SeriesTable({ caption, breakdown, children }: { caption: string; breakdown: boolean; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[600px] table-fixed text-[12.5px]">
        <caption className="sr-only">{caption}</caption>
        <colgroup>
          <col className="w-[33%]" /><col className="w-[15%]" /><col className="w-[17%]" /><col className="w-[22%]" /><col className="w-[13%]" />
        </colgroup>
        <thead className="sr-only">
          <tr><th>{breakdown ? 'Breakdown' : 'Series'}</th><th>Latest</th><th>Reference period</th><th>Change</th><th>Trend</th></tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function SeriesRows({ series, published, breakdown, config }: { series: StatSeries; published: Published; breakdown: boolean; config: ExplorerConfig }) {
  const [open, setOpen] = useState(false);
  const { country, dateOf } = config;
  const latest = latestPoint(series);
  const previous = latest && comparisonPoint(series, latest);
  const change = latest && previous ? formatChange(previous.value, latest.value, series.unit, country) : null;
  const status = latest ? latest.status : latestStatus(series);
  const entries = series.points.filter(([, value, pointStatus]) => value != null || pointStatus != null).length;
  const name = breakdown ? dimensionsLabel(series.dimensions) : series.unit;
  return (
    <>
      <tr className="align-middle">
        <td className="px-4 py-1.5 text-ink-2">
          {entries > 1 ? (
            <button type="button" className="group/row -ml-1 flex items-start gap-0.5 rounded text-left hover:text-ink" aria-expanded={open}
              title={`${open ? 'Hide' : 'Show'} all ${entries} published values`} onClick={() => setOpen(!open)}>
              <ChevronRight className={`mt-0.5 size-3.5 shrink-0 text-ink-3 transition-transform group-hover/row:text-ink ${open ? 'rotate-90' : ''}`} aria-hidden />
              <span>{name}<span className="sr-only">: {open ? 'hide' : 'show'} all {entries} values</span></span>
            </button>
          ) : name}
        </td>
        <td className="tabular px-2 py-1.5 font-semibold whitespace-nowrap text-ink">
          {latest ? formatStatValue(latest.value, series.unit, country) : <span className="font-normal text-ink-3" title={status ? published.statuses[status] : undefined}>Not available{status ? ` (${status})` : ''}</span>}
          {latest?.status && <StatusMark status={latest.status} statuses={published.statuses} />}
          {latest?.moe != null && <span className="block text-[11px] font-normal text-ink-3" title="Margin of error (90% confidence)">{formatMargin(latest.moe, series.unit, country)}</span>}
        </td>
        <td className="tabular px-2 py-1.5 text-ink-3">{latest ? dateOf(series, latest.date) : series.points.at(-1)?.[0] ?? ''}</td>
        <td className="tabular px-2 py-1.5 text-ink-3">{change && previous ? `${change} vs ${dateOf(series, previous.date)}` : ''}</td>
        <td className="px-4 py-1.5 text-right"><Sparkline points={observedPoints(series).slice(-60)} label={`${published.metrics[series.metric]?.label ?? series.metric} trend`} className="ml-auto h-6 w-24" /></td>
      </tr>
      {open && (
        <tr>
          <td colSpan={5} className="px-4 pt-1 pb-3">
            <AllValues series={series} published={published} config={config} />
          </td>
        </tr>
      )}
    </>
  );
}

/** Every value published for the series, newest first; unpublished dates appear only when the agency gave them a status. */
function AllValues({ series, published, config }: { series: StatSeries; published: Published; config: ExplorerConfig }) {
  const entries = publishedEntries(series);
  const { country, dateOf } = config;
  const margins = entries.some((entry) => entry.moe != null);
  return (
    <div className="rounded-md border border-line bg-surface-2 p-3">
      <p className="mb-2 text-[11.5px] text-ink-3">
        {entries.length} published values, newest first{margins ? ', with margins of error (90% confidence)' : ''}.
      </p>
      <ol className="grid max-h-72 grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-x-6 gap-y-1 overflow-y-auto pr-1 text-[12px]">
        {entries.map((entry) => (
          <li key={entry.date} className="tabular flex items-baseline justify-between gap-3 border-b border-line/60 py-0.5">
            <span className="text-ink-3">{dateOf(series, entry.date)}</span>
            <span className="text-right whitespace-nowrap text-ink">
              {entry.value != null ? formatStatValue(entry.value, series.unit, country) : <span className="text-ink-3" title={entry.status ? published.statuses[entry.status] : undefined}>Not available</span>}
              {entry.status && <StatusMark status={entry.status} statuses={published.statuses} />}
              {entry.moe != null && <span className="ml-1.5 text-[11px] text-ink-3">{formatMargin(entry.moe, series.unit, country)}</span>}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
