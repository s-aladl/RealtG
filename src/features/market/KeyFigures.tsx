/**
 * Key figures from census-style statistics (Statistics Canada and CMHC; U.S. Census Bureau ACS): each from
 * the most local matched area that publishes it, compared with the province or state. Values use the
 * location's currency; ACS estimates include margins of error.
 */
import { Section, Skeleton } from '@/components/States';
import type { CountryCode } from '@/domain/models/geo';
import type { CensusArea, StatSeries } from '@/domain/statistics/models';
import { highlightFor, observedPoints, pickHighlight, type Highlight, type HighlightValue } from '@/domain/statistics/series';
import { Sparkline } from './charts';
import { formatChange, formatMargin, formatStatValue } from './format';

export type DateFormatter = (series: StatSeries, date: string) => string;

export interface KeyFiguresConfig {
  country: CountryCode;
  highlights: Highlight[];
  levelLabel: (level: string) => string;
  /** The larger area a figure is compared with (province or state), or null. */
  compareWith: (area: CensusArea, areas: CensusArea[]) => CensusArea | null;
  dateOf: DateFormatter;
  /** Status symbols and their meaning, from the manifest. */
  statuses: Record<string, string>;
}

export function KeyFigures({ id, title, subtitle, areas, config }: { id: string; title: string; subtitle: string; areas: CensusArea[]; config: KeyFiguresConfig }) {
  const tiles = config.highlights.map((highlight) => {
    const value = pickHighlight(highlight, areas);
    const compareWith = value ? config.compareWith(value.area, areas) : null;
    return { highlight, value, context: compareWith ? highlightFor(highlight, compareWith) : null };
  });
  return (
    <Section id={id} title={title} subtitle={subtitle}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {tiles.map(({ highlight, value, context }) => (
          <HighlightTile key={highlight.id} label={highlight.label} note={highlight.note} value={value} context={context} config={config} />
        ))}
      </div>
    </Section>
  );
}

/** Placeholder tiles while the figures load. */
export function TilesLoading({ count = 8, label }: { count?: number; label: string }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-busy aria-label={label}>
      {Array.from({ length: count }, (_, i) => <Skeleton key={i} className="h-28" />)}
    </div>
  );
}

/** Placeholder for a whole statistics page while its manifest and area files load. */
export function StatisticsLoading({ label }: { label: string }) {
  return (
    <div className="space-y-4 p-4 sm:p-6" aria-busy aria-label={label}>
      <Skeleton className="h-16 w-full" />
      <TilesLoading label={label} />
    </div>
  );
}

function HighlightTile({ label, note, value, context, config }: {
  label: string; note?: string; value: HighlightValue | null; context: HighlightValue | null; config: KeyFiguresConfig;
}) {
  const { country, dateOf, levelLabel } = config;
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
          {latest.status && <StatusMark status={latest.status} statuses={config.statuses} />}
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

/** A status symbol published with a value (E: use with caution, +: open-ended median…), explained on hover. */
export function StatusMark({ status, statuses }: { status: string; statuses: Record<string, string> }) {
  return (
    <sup className="ml-1 rounded bg-warn-soft px-1 text-[10px] font-semibold text-warn-ink" title={statuses[status] ?? status}>
      {status}
    </sup>
  );
}
