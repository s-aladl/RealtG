/**
 * The Market tab below the key figures: one tab per statistics source, each with everything that source
 * publishes for the location's areas (its charts, every series of every matched area, and the tables imported).
 */
import { useId, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ExternalLink } from 'lucide-react';
import { ErrorState, NestedSections, Skeleton, UnavailableState } from '@/components/States';
import { SourceAreas, type SourceCoverage } from './Coverage';

export interface SourceTab {
  key: string;
  label: string;
  /** Series published for this location's areas; null while they load or when they could not be loaded. */
  count: number | null;
  /** What the count counts, when not series (e.g. "63 municipalities in Ontario"). */
  countTitle?: string;
  content: ReactNode;
}

export function SourceTabs({ tabs }: { tabs: SourceTab[] }) {
  const id = useId();
  const [selected, setSelected] = useState(tabs[0]?.key);
  const active = tabs.find((tab) => tab.key === selected) ?? tabs[0];
  if (!active) return null;
  const tabId = (key: string) => `${id}-tab-${key}`;

  // Arrow keys, Home and End move between the tabs.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = tabs.indexOf(active);
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const tab = tabs[(next + tabs.length) % tabs.length];
    setSelected(tab.key);
    document.getElementById(tabId(tab.key))?.focus();
  };

  return (
    <section aria-labelledby={`${id}-heading`} className="space-y-4">
      <div>
        <h2 id={`${id}-heading`} className="text-[17px] font-semibold tracking-tight text-ink">Data by source</h2>
        <p className="mt-0.5 text-[12.5px] text-ink-3">
          Everything each source publishes for this location’s areas: the areas it covers, its key figures and charts, every series of every matched area (select a series to list all its values), and the tables imported.
        </p>
      </div>
      <div role="tablist" aria-label="Source" className="flex flex-wrap gap-x-1 border-b border-line" onKeyDown={onKeyDown}>
        {tabs.map((tab) => (
          <button key={tab.key} id={tabId(tab.key)} type="button" role="tab" aria-selected={tab === active} aria-controls={`${id}-panel`}
            tabIndex={tab === active ? 0 : -1} onClick={() => setSelected(tab.key)}
            className={`-mb-px inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-[13px] font-medium transition-colors ${tab === active ? 'border-accent text-accent-ink' : 'border-transparent text-ink-2 hover:text-ink'}`}>
            {tab.label}
            {tab.count != null && <span className="tabular rounded bg-surface-2 px-1.5 text-[11px] font-normal text-ink-3" title={tab.countTitle ?? `${tab.count} series for this location’s areas`}>{tab.count}</span>}
          </button>
        ))}
      </div>
      <div key={active.key} id={`${id}-panel`} role="tabpanel" aria-labelledby={tabId(active.key)} className="space-y-8">
        <NestedSections>{active.content}</NestedSections>
      </div>
    </section>
  );
}

/** Series of the areas, for a tab's count. */
export const seriesCount = (areas: { series: unknown[] }[]) => areas.reduce((total, area) => total + area.series.length, 0);

export interface SourceTableRow {
  id: string;
  url: string;
  title: string | null;
  /** e.g. frequency, period covered, release date. */
  details: string[];
}

/**
 * One source's panel: what it is and how current it is, the areas it covers here, then its figures for
 * the location (or why there are none), then the tables imported from it.
 */
export function SourcePanel({ name, about, status, error, onRetry, coverage, tables, children }: {
  name: string;
  /** Description, freshness and licence lines. */
  about: ReactNode;
  status: 'pending' | 'error' | 'success';
  error?: unknown;
  onRetry?: () => void;
  coverage: SourceCoverage;
  tables: SourceTableRow[];
  children: ReactNode;
}) {
  return (
    <>
      <div className="space-y-1 text-[12.5px] text-ink-2">{about}</div>
      {status === 'error' ? (
        <div className="card"><ErrorState title={`${name} figures could not be loaded`} error={error} onRetry={onRetry} /></div>
      ) : status === 'pending' ? (
        <div className="space-y-3" aria-busy aria-label={`Loading ${name} figures`}>
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : !coverage.areas.length ? (
        <div className="card"><UnavailableState title={`${name} publishes no figures for this location’s areas`} description={coverage.notes[0]} /></div>
      ) : (
        <>
          <SourceAreas source={name} coverage={coverage} />
          {children}
        </>
      )}
      {tables.length > 0 && <SourceTables name={name} rows={tables} />}
    </>
  );
}

function SourceTables({ name, rows }: { name: string; rows: SourceTableRow[] }) {
  return (
    <details className="card group">
      <summary className="cursor-pointer px-4 py-3 text-[13px] font-medium text-ink">
        {rows.length} {rows.length === 1 ? 'table' : 'tables'} imported from {name}
      </summary>
      <ul className="divide-y divide-line border-t border-line">
        {rows.map((row) => (
          <li key={row.id} className="space-y-0.5 px-4 py-2 text-[12.5px]">
            <p className="flex flex-wrap items-baseline gap-x-2">
              <a className="inline-flex items-center gap-1 font-medium text-ink hover:underline" href={row.url} target="_blank" rel="noreferrer">
                {row.id} <ExternalLink className="size-3 text-ink-3" aria-hidden />
              </a>
              {row.title && <span className="text-ink-2">{row.title}</span>}
            </p>
            {row.details.length > 0 && <p className="text-[11.5px] text-ink-3">{row.details.join(' · ')}</p>}
          </li>
        ))}
      </ul>
    </details>
  );
}
