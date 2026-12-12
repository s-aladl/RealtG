/**
 * The Market tab's figure tiles. Every tile names its source(s) in a bar across its top (the same names as
 * the source tabs), so a figure is never read without knowing where it comes from; market figures also
 * carry their kind (estimated value, sale price, asking price, rent, calculated).
 */
import type { ReactNode } from 'react';
import { Database } from 'lucide-react';
import { Section, Skeleton } from '@/components/States';
import { KIND_LABELS } from '@/domain/markets/highlights';
import type { MetricKind } from '@/domain/markets/models';
import type { ObservedPoint } from '@/domain/statistics/series';
import { Sparkline } from './charts';

export const KIND_COLORS: Record<MetricKind, string> = {
  estimated_value: 'var(--series-estimate)', sale_price: 'var(--series-sold)', asking_price: 'var(--series-asking)',
  rent: 'var(--series-neutral)', forecast: 'var(--series-neutral)', activity: 'var(--series-neutral)',
};

export function KindBadge({ kind }: { kind: MetricKind | 'calculated' }) {
  const label = kind === 'calculated' ? 'Calculated' : KIND_LABELS[kind];
  return (
    <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border border-line bg-surface px-1.5 py-px text-[10.5px] font-medium text-ink-2">
      {kind !== 'calculated' && <span className="size-1.5 rounded-full" style={{ background: KIND_COLORS[kind] }} aria-hidden />}
      {label}
    </span>
  );
}

/** The source(s) of a figure, e.g. "Zillow Research" or "Zillow Research + U.S. Census Bureau ACS". */
export function SourceName({ sources }: { sources: string[] }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-[11.5px] font-semibold text-ink">
      <Database className="size-3.5 shrink-0 text-ink-3" aria-hidden />
      <span><span className="sr-only">Source: </span>{sources.join(' + ')}</span>
    </span>
  );
}

export function FigureTile({ sources, label, badge, value, points, lines, footnote }: {
  sources: string[];
  label: string;
  /** Shown at the right of the source bar (the figure's kind). */
  badge?: ReactNode;
  /** The formatted figure; null when it is not available. */
  value: ReactNode | null;
  /** The published values behind the trend line. */
  points?: ObservedPoint[];
  lines: ReactNode[];
  footnote: string;
}) {
  return (
    <div className="card flex flex-col overflow-hidden">
      <div className="flex items-center justify-between gap-2 border-b border-line bg-surface-2 px-4 py-1.5">
        <SourceName sources={sources} />
        {badge}
      </div>
      <div className="flex flex-1 flex-col gap-1 px-4 pt-3 pb-4">
        <p className="text-[12.5px] text-ink-2">{label}</p>
        <div className="flex items-end justify-between gap-3">
          <p className={`tabular text-[19px] font-semibold tracking-tight ${value != null ? 'text-ink' : 'text-ink-3'}`}>{value ?? '—'}</p>
          {points && <Sparkline points={points.slice(-60)} label={`${label} trend`} className="h-7 w-24" />}
        </div>
        {lines.map((line, i) => <p key={i} className="tabular text-[11.5px] text-ink-2">{line}</p>)}
        <p className="mt-auto pt-1 text-[11px] text-ink-3">{footnote}</p>
      </div>
    </div>
  );
}

/** The top of the Market tab: a few of the most important figures, from every source, above the source tabs. */
export function MarketOverview({ children }: { children: ReactNode }) {
  return (
    <Section id="market-overview" title="Market overview"
      subtitle="The most important figures for this location. The bar on each square names its source; the rest of that source’s figures are in its tab under Data by source. These describe areas, not any listed property.">
      <TileGrid>{children}</TileGrid>
    </Section>
  );
}

/** Columns follow the width of the Market tab's middle column (an `@container`), which the calculators panel narrows. */
export function TileGrid({ columns = 4, children }: { columns?: 3 | 4; children: ReactNode }) {
  return <div className={`grid grid-cols-1 gap-3 @xl:grid-cols-2 ${columns === 3 ? '@3xl:grid-cols-3' : '@4xl:grid-cols-4'}`}>{children}</div>;
}

export function TileSkeleton() {
  return <Skeleton className="h-40" />;
}
