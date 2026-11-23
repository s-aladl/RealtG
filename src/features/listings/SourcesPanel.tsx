import { ExternalLink, Pause, Play, RefreshCw, ShieldAlert, Square, X } from 'lucide-react';
import { checkpointId, type CollectionProgress } from '@/collectors/core/types';
import { sourcesFor, sourceById } from '@/config/sources';
import { postalCodeFromLocationId } from '@/domain/geo/postal';
import { EMPTY_SOURCE_STATE, type HousingDataSource, type LocationFeedState, type SourceQuery } from '@/domain/sources/models';
import type { InterruptedCollection } from '@/services/collection/coordinator';
import { collectionCoordinator, sourceManager } from '@/services/sources';
import { formatCurrency, formatDate, formatNumber } from '@/i18n/format';
import { SourceBadge } from './SourceBadge';
import { useCollections } from '@/hooks/useSources';
import { useNeighbourhoodStats } from '@/hooks/useWorkspace';

interface Props { query: SourceQuery; location: LocationFeedState | undefined; disabled: Readonly<Record<string, boolean>>; onClose?: () => void }

const ofPages = (progress: CollectionProgress) => (progress.lastPage ? ` of ${progress.lastPage}` : '');

/** What the collection is doing, in words. */
function describeProgress(progress: CollectionProgress): string {
  const homes = progress.homesFound ? ` · ${progress.homesFound} homes so far` : '';
  switch (progress.phase) {
    case 'queued': return progress.pauseRequested ? 'Paused before starting' : 'Waiting for the browser…';
    case 'opening': return `${progress.pauseRequested ? 'Pausing after this page · ' : ''}Opening page ${progress.page}${ofPages(progress)}…${homes}`;
    case 'reading': return `${progress.pauseRequested ? 'Pausing after this page · ' : ''}Reading page ${progress.page}${ofPages(progress)}…${homes}`;
    case 'countdown': return progress.retrying
      ? `Page ${progress.page} did not load · trying again in ${progress.secondsUntilNextPage ?? 0}s${homes}`
      : `Page ${progress.pagesRead}${ofPages(progress)} read · next page in ${progress.secondsUntilNextPage ?? 0}s${homes}`;
    case 'paused': return `Paused after page ${progress.pagesRead}${ofPages(progress)}${homes}`;
    case 'verification': return `Verification needed on page ${progress.page}${homes}`;
    case 'completed': return `Finished · ${progress.homesFound} homes`;
    case 'failed': return progress.error ?? 'Collection failed';
    case 'cancelled': return 'Stopped';
  }
}

export function SourcesPanel({ query, location, disabled, onClose }: Props) {
  const sources = sourcesFor(query);
  const collections = useCollections();
  const loading = Object.values(location?.sources ?? {}).some((state) => state.status === 'loading');
  const included = sources.filter((source) => !disabled[source.id]);
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between px-4 pt-4">
        <h2 className="text-[15px] font-semibold">Housing data sources</h2>
        {onClose && <button className="icon-btn" aria-label="Close sources" onClick={onClose}><X className="size-4" aria-hidden /></button>}
      </div>
      <div className="px-4 py-3">
        <button className="btn btn-primary h-9 w-full" disabled={loading || !included.length} onClick={() => void sourceManager.refreshAll(query)}>
          <RefreshCw className={`size-4 ${loading ? 'animate-spin' : ''}`} aria-hidden />{loading ? 'Searching…' : 'Refresh all sources'}
        </button>
      </div>
      <ul className="space-y-2 px-4 pb-4">
        {sources.map((source) => {
          const id = checkpointId(query.locationKey, source.id);
          return <SourceCard key={source.id} source={source} query={query} location={location} disabled={!!disabled[source.id]}
            progress={collections.active[id]} interrupted={collections.interrupted[id]} />;
        })}
      </ul>
      <NeighbourhoodHistory query={query} />
      <section className="mt-auto border-t border-line p-4"><h3 className="label">Recent activity</h3>
        {(location?.activity ?? []).slice(0, 6).map((entry) => <p key={entry.id} className="mt-2 text-xs text-ink-3">{sourceById(entry.sourceId)?.name}: {entry.status === 'success' ? `${entry.recordCount} listings retrieved` : entry.error || 'Search failed'}</p>)}
      </section>
    </div>
  );
}

function SourceCard({ source, query, location, disabled, progress, interrupted }: {
  source: HousingDataSource; query: SourceQuery; location: LocationFeedState | undefined; disabled: boolean;
  progress: CollectionProgress | undefined; interrupted: InterruptedCollection | undefined;
}) {
  const state = location?.sources[source.id] ?? EMPTY_SOURCE_STATE;
  const id = checkpointId(query.locationKey, source.id);
  const searching = state.status === 'loading';
  const zip = postalCodeFromLocationId(query.locationId);
  const resultsUrl = zip?.countryCode === 'US' ? source.zipUrl?.(zip.normalized) : source.countryWebsites?.[query.countryCode];

  return <li className="card overflow-hidden">
    <div className="flex items-center gap-2.5 p-3"><SourceBadge sourceId={source.id} />
      <div className="min-w-0 flex-1"><h3 className="text-sm font-semibold">{source.name}</h3>
        <p className={`mt-1 text-xs ${state.status === 'error' && !searching ? 'text-negative' : 'text-ink-3'}`} role="status">
          {searching && progress ? describeProgress(progress)
            : searching ? 'Starting…'
            : state.status === 'success' ? `${state.records.length} listings · Retrieved ${new Date(state.lastSuccessAt!).toLocaleString()}`
            : state.status === 'error' ? 'Search failed' : 'Ready to search'}
        </p>
      </div>
    </div>
    {searching && progress?.lastPage != null && progress.lastPage > 0 && (
        <div className="mx-3 mb-3 h-1.5 overflow-hidden rounded-full bg-surface-3" role="progressbar" aria-label={`${source.name} pages read`}
          aria-valuemin={0} aria-valuemax={progress.lastPage} aria-valuenow={progress.pagesRead}>
          <div className="h-full bg-accent transition-[width]" style={{ width: `${Math.min(100, (progress.pagesRead / progress.lastPage) * 100)}%` }} />
        </div>
      )}
      {searching && progress?.phase === 'verification' && (
        <div role="alert" className="mx-3 mb-3 rounded-md bg-warn-soft p-2.5 text-xs text-warn-ink">
          <p className="flex items-center gap-1.5 font-medium"><ShieldAlert className="size-4" aria-hidden /> {source.name} is asking you to verify</p>
          <p className="mt-1">Complete the check in the {source.name} tab, then come back here and continue. Pages already read are kept.</p>
          <button className="btn mt-2 h-8" onClick={() => collectionCoordinator.confirmVerification(id)}>I’ve completed it — continue</button>
        </div>
      )}
      {!searching && state.error && <p role="alert" className="mx-3 mb-3 rounded-md bg-warn-soft p-2 text-xs text-warn-ink">{state.error}{state.records.length > 0 && ' Previous results are still shown.'}</p>}
      {!searching && interrupted && (
        <div className="mx-3 mb-3 rounded-md border border-line p-2.5 text-xs text-ink-2">
          <p>{interrupted.squareKm ? `${interrupted.squareKm} km square search stopped` : 'Collection stopped'} after page {interrupted.pagesRead}{interrupted.lastPage ? ` of ${interrupted.lastPage}` : ''} · {interrupted.homesFound} homes collected. Results are added once every page is read.</p>
          <div className="mt-2 flex gap-2">
            <button className="btn h-8 flex-1" disabled={disabled} onClick={() => void sourceManager.refreshSource(query, source.id, { resume: true })}>
              <Play className="size-3.5" aria-hidden /> Resume from page {interrupted.nextPage}
            </button>
            <button className="btn h-8" onClick={() => void collectionCoordinator.discard(id)}>Discard</button>
          </div>
        </div>
      )}
      <div className="flex items-center gap-2 border-t border-line p-2">
        {searching ? <>
          {progress?.pauseRequested
            ? <button className="btn flex-1" onClick={() => collectionCoordinator.resume(id)}><Play className="size-3.5" aria-hidden /> Resume</button>
            : <button className="btn flex-1" disabled={!progress || progress.phase === 'verification'} onClick={() => collectionCoordinator.pause(id)}><Pause className="size-3.5" aria-hidden /> Pause</button>}
          <button className="btn" onClick={() => sourceManager.cancelSource(query.locationKey, source.id)} aria-label={`Stop the ${source.name} search`}><Square className="size-3.5" aria-hidden /> Stop</button>
        </> : (
          <button className="btn flex-1" disabled={disabled} onClick={() => void sourceManager.refreshSource(query, source.id)}>
            <RefreshCw className="size-3.5" aria-hidden />{interrupted ? 'Start over' : `Search ${source.name}`}
          </button>
        )}
        <a className="icon-btn" href={resultsUrl ?? source.websiteUrl} target="_blank" rel="noreferrer" aria-label={`Open this area on ${source.name}`}><ExternalLink className="size-4" aria-hidden /></a>
      </div>
      <label className="flex items-center gap-2 px-3 pb-3 text-xs text-ink-3"><input type="checkbox" checked={!disabled} onChange={(event) => sourceManager.setEnabled(source.id, event.target.checked)} /> Include in searches</label>
  </li>;
}

/** Observed asking prices stored after each successful retrieval. Not sold prices. */
function NeighbourhoodHistory({ query }: { query: SourceQuery }) {
  const stats = useNeighbourhoodStats(query.locationKey);
  if (!stats?.snapshots.length) return null;
  const country = query.countryCode;
  return (
    <section className="border-t border-line p-4" aria-labelledby="neighbourhood-history">
      <h3 id="neighbourhood-history" className="label">Asking prices over time</h3>
      <p className="mt-1 text-[11.5px] text-ink-3">Median asking price of homes at each retrieval. Asking prices, not sales.</p>
      <ul className="mt-2 space-y-1.5 text-xs">
        {stats.snapshots.slice(0, 6).map((snapshot) => (
          <li key={snapshot.observedAt} className="flex justify-between gap-3">
            <span className="text-ink-3">{formatDate(snapshot.observedAt, country, 'medium')}</span>
            <span className="tabular text-ink-2">
              {snapshot.homes.medianPrice == null ? '—' : formatCurrency(snapshot.homes.medianPrice, country)} · {formatNumber(snapshot.homes.uniqueProperties, country)} homes
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
