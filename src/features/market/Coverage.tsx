/** The areas each source publishes figures for at this location, with the notes on how they were matched. */
import { Info, MapPin, RotateCcw } from 'lucide-react';
import { Skeleton } from '@/components/States';
import type { CensusArea } from '@/domain/statistics/models';

export interface CoverageRow {
  key: string;
  label: string;
  status: 'pending' | 'error' | 'success';
  error?: unknown;
  onRetry?: () => void;
  /** Matched areas with published figures, most local first. */
  areas: CensusArea[];
  /** Area files still loading. */
  loadingAreas: number;
  levelLabel: (level: string) => string;
}

export function CoverageCard({ rows, notes }: { rows: CoverageRow[]; notes: string[] }) {
  const shown = [...new Set(notes)];
  return (
    <div className="card space-y-3 p-4">
      <div className="flex items-start gap-2.5">
        <MapPin className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden />
        <div className="min-w-0 flex-1 space-y-2">
          <p className="text-[13px] font-medium text-ink">Areas with published figures for this location</p>
          {rows.map((row) => (
            <div key={row.key} className="flex flex-col gap-1 sm:flex-row sm:items-start sm:gap-3">
              <span className="text-[12px] font-medium text-ink-2 sm:w-40 sm:shrink-0 sm:pt-0.5">{row.label}</span>
              {row.status === 'error' ? (
                <span className="inline-flex flex-wrap items-center gap-2 text-[12px] text-ink-3">
                  {row.error instanceof Error ? row.error.message : 'The figures could not be loaded.'}
                  {row.onRetry && <button type="button" className="btn" onClick={row.onRetry}><RotateCcw className="size-3" aria-hidden /> Try again</button>}
                </span>
              ) : row.status === 'pending' ? <Skeleton className="h-6 w-40" /> : row.areas.length === 0 ? (
                <span className="text-[12px] text-ink-3 sm:pt-0.5">No published figures for this location’s areas</span>
              ) : (
                <ul className="flex flex-wrap gap-1.5" aria-label={`${row.label} areas`}>
                  {row.areas.map((area) => (
                    <li key={area.id} className="rounded-md border border-line bg-surface-2 px-2 py-0.5 text-[12px] text-ink-2">
                      <span className="font-medium text-ink">{area.name}</span> · {row.levelLabel(area.level)}
                    </li>
                  ))}
                  {row.loadingAreas > 0 && <li><Skeleton className="h-6 w-28" /></li>}
                </ul>
              )}
            </div>
          ))}
        </div>
      </div>
      {shown.length > 0 && (
        <ul className="space-y-1 border-t border-line pt-3 text-[12px] text-ink-3">
          {shown.map((note) => <li key={note} className="flex gap-1.5"><Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />{note}</li>)}
        </ul>
      )}
    </div>
  );
}
