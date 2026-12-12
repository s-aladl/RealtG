/** The areas one source publishes figures for at this location, with the notes on how they were matched. */
import { Info, MapPin } from 'lucide-react';
import { Skeleton } from '@/components/States';
import type { CensusArea } from '@/domain/statistics/models';

export interface SourceCoverage {
  /** Matched areas with published figures, most local first. */
  areas: CensusArea[];
  /** Area files still loading. */
  loadingAreas: number;
  levelLabel: (level: string) => string;
  notes: string[];
}

export function SourceAreas({ source, coverage }: { source: string; coverage: SourceCoverage }) {
  const notes = [...new Set(coverage.notes)];
  return (
    <div className="card space-y-3 p-4">
      <div className="flex items-start gap-2.5">
        <MapPin className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden />
        <div className="min-w-0 space-y-2">
          <p className="text-[13px] font-medium text-ink">Areas with {source} figures for this location</p>
          <ul className="flex flex-wrap gap-1.5" aria-label={`${source} areas`}>
            {coverage.areas.map((area) => (
              <li key={area.id} className="rounded-md border border-line bg-surface-2 px-2 py-0.5 text-[12px] text-ink-2">
                <span className="font-medium text-ink">{area.name}</span> · {coverage.levelLabel(area.level)}
              </li>
            ))}
            {coverage.loadingAreas > 0 && <li><Skeleton className="h-6 w-28" /></li>}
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
