/**
 * Key figures from census-style statistics (Statistics Canada and CMHC; U.S. Census Bureau ACS): each from
 * the most local matched area that publishes it, compared with the province or state, and named with the
 * source of the tables it uses. Values use the location's currency; ACS estimates include margins of error.
 */
import { Section, Skeleton } from '@/components/States';
import type { CountryCode } from '@/domain/models/geo';
import type { CensusArea, StatSeries } from '@/domain/statistics/models';
import { highlightFor, observedPoints, pickHighlight, type Highlight, type HighlightValue } from '@/domain/statistics/series';
import { formatChange, formatMargin, formatStatValue } from './format';
import { FigureTile, TileGrid, TileSkeleton } from './Tiles';

export type DateFormatter = (series: StatSeries, date: string) => string;

export interface KeyFiguresConfig<H extends Highlight = Highlight> {
  country: CountryCode;
  levelLabel: (level: string) => string;
  /** The larger area a figure is compared with (province or state), or null. */
  compareWith: (area: CensusArea, areas: CensusArea[]) => CensusArea | null;
  dateOf: DateFormatter;
  /** Status symbols and their meaning, from the manifest. */
  statuses: Record<string, string>;
  /** The source names of a figure: from the tables it uses, or the highlight's own when it is not published. */
  sourceOf: (highlight: H, value: HighlightValue | null) => string[];
}

export function KeyFigures<H extends Highlight>({ id, title, subtitle, highlights, areas, config }: {
  id: string; title: string; subtitle: string; highlights: H[]; areas: CensusArea[]; config: KeyFiguresConfig<H>;
}) {
  return (
    <Section id={id} title={title} subtitle={subtitle}>
      <TileGrid>
        {highlights.map((highlight) => <CensusTile key={highlight.id} highlight={highlight} areas={areas} config={config} />)}
      </TileGrid>
    </Section>
  );
}

export function CensusTile<H extends Highlight>({ highlight, areas, config }: { highlight: H; areas: CensusArea[]; config: KeyFiguresConfig<H> }) {
  const { country, dateOf, levelLabel } = config;
  const value = pickHighlight(highlight, areas);
  if (!value) {
    return <FigureTile sources={config.sourceOf(highlight, null)} label={highlight.label} value={null} lines={['Not published for this location’s areas']} footnote={highlight.note ?? ''} />;
  }
  const compareWith = config.compareWith(value.area, areas);
  const context = compareWith ? highlightFor(highlight, compareWith) : null;
  const { area, series, latest, previous, kind } = value;
  const unit = kind === 'share' ? 'Percent' : series.unit;
  const change = previous && kind !== 'ratio' ? formatChange(previous.value, latest.value, unit, country) : null;
  const when = (date: string) => (kind === 'sum12' ? `12 months to ${dateOf(series, date)}` : dateOf(series, date));
  const tables = [...new Set([...value.sources, ...(context?.sources ?? [])])];
  return (
    <FigureTile
      sources={config.sourceOf(highlight, value)}
      label={highlight.label}
      value={
        <>
          {formatHighlight(value, country)}
          {latest.status && <StatusMark status={latest.status} statuses={config.statuses} />}
          {kind === 'value' && latest.moe != null && <span className="ml-1.5 inline-block text-[11.5px] font-normal whitespace-nowrap text-ink-3" title="Margin of error (90% confidence)">{formatMargin(latest.moe, unit, country)}</span>}
        </>
      }
      points={observedPoints(series).slice(kind === 'sum12' ? -36 : -40)}
      lines={[
        `${kind === 'ratio' && value.divisorDate ? `${dateOf(series, latest.date)} value ÷ ${dateOf(series, value.divisorDate)} income` : when(latest.date)} · ${area.name} (${levelLabel(area.level)})`,
        ...(change && previous ? [`${change} vs ${when(previous.date)}`] : []),
        ...(value.alongside ? [`${value.alongside.label}: ${formatStatValue(value.alongside.point.value, value.alongside.unit, country)} (${dateOf(value.alongside.series, value.alongside.point.date)})`] : []),
        ...(context ? [<span key="c" className="text-ink-3">{context.area.name}: {formatHighlight(context, country)} ({kind === 'sum12' ? when(context.latest.date) : dateOf(context.series, context.latest.date)})</span>] : []),
      ]}
      footnote={`${highlight.note ? `${highlight.note} · ` : ''}${tables.length > 1 ? 'Tables' : 'Table'} ${tables.join(', ')}`}
    />
  );
}

/** Placeholder tiles while the figures load. */
export function TilesLoading({ count = 8, label }: { count?: number; label: string }) {
  return (
    <div aria-busy aria-label={label}>
      <TileGrid>{Array.from({ length: count }, (_, i) => <TileSkeleton key={i} />)}</TileGrid>
    </div>
  );
}

/** Placeholder for a whole statistics page while its manifest and area files load. */
export function StatisticsLoading({ label }: { label: string }) {
  return (
    <div className="space-y-4 p-4 sm:p-6" aria-busy aria-label={label}>
      <Skeleton className="h-8 w-56" />
      <TilesLoading label={label} />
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
