import { useEffect, useMemo } from 'react';
import { sourcesFor } from '@/config/sources';
import type { SourceLocation, SearchRadius } from '@/domain/models/geo';
import { locationKeyFor, type SourceQuery } from '@/domain/sources/models';
import { SourcesPanel } from './SourcesPanel';
import { useSourceFeed } from '@/hooks/useSources';
import { sourceManager } from '@/services/sources';
import { ListingsFeed } from './ListingsFeed';

/** A search asked for with the Search button, for the location with this key. */
export interface SearchRequest {
  token: number;
  locationKey: string;
}

interface Props {
  location: SourceLocation;
  radius: SearchRadius | null;
  searchRequest: SearchRequest | null;
  onSearchHandled: (token: number) => void;
  openPropertyId: string | null;
  onOpenProperty: (id: string) => void;
  /** Whether the sources drawer is open (screens narrower than the three-panel layout). */
  sourcesOpen: boolean;
  onSourcesOpenChange: (open: boolean) => void;
}

/** The listings tab: the unified feed for one location, plus the sources panel on the right. */
export function ListingsView({ location, radius, searchRequest, onSearchHandled, openPropertyId, onOpenProperty, sourcesOpen, onSourcesOpenChange }: Props) {
  const query: SourceQuery = useMemo(
    () => ({
      locationKey: locationKeyFor(location.id, radius), locationId: location.id, radius, countryCode: location.countryCode, admin1Code: location.admin1?.code ?? null,
      label: radius ? `${location.name} · ${radius.value} ${radius.unit}` : location.name, center: location.center, postalCode: location.postalCode ?? null,
      city: location.hierarchy.find((ref) => ref.type === 'city')?.name ?? null,
    }),
    [location.id, location.countryCode, location.admin1?.code, location.name, location.center, location.postalCode, location.hierarchy, radius],
  );
  const feed = useSourceFeed(query.locationKey);

  // Searches start only from the Search button (or the sources panel); opening a location shows stored results.
  useEffect(() => {
    if (!searchRequest || searchRequest.locationKey !== query.locationKey) return;
    onSearchHandled(searchRequest.token);
    if (sourcesFor(query).length > 0) void sourceManager.refreshAll(query);
  }, [searchRequest, query, onSearchHandled]);

  useEffect(() => {
    if (!sourcesOpen) return;
    const onKeyDown = (event: KeyboardEvent) => event.key === 'Escape' && onSourcesOpenChange(false);
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [sourcesOpen, onSourcesOpenChange]);

  return (
    <div className="flex items-start">
      <div className="min-w-0 flex-1 space-y-8 p-4 sm:p-6">
        {/* Remount per location so filters and paging start fresh. */}
        <ListingsFeed
          key={query.locationKey}
          query={query}
          properties={feed.properties}
          isSearching={feed.isSearching}
          hasSearched={feed.hasSearched}
          hasSuccessfulSearch={feed.hasSuccessfulSearch}
          openPropertyId={openPropertyId}
          onOpenProperty={onOpenProperty}
        />
      </div>

      {sourcesOpen && <div className="fixed inset-0 z-30 bg-black/40 xl:hidden" onClick={() => onSourcesOpenChange(false)} aria-hidden />}
      <aside
        aria-label="Housing data sources"
        className={`fixed inset-y-0 right-0 z-40 w-[340px] max-w-[90vw] overflow-y-auto border-l border-line bg-surface transition-transform duration-200 xl:sticky xl:top-0 xl:z-auto xl:h-[calc(100dvh-2rem)] xl:w-[320px] xl:shrink-0 xl:translate-x-0 ${
          sourcesOpen ? 'translate-x-0 shadow-2xl' : 'translate-x-full max-xl:invisible'
        }`}
      >
        <SourcesPanel query={query} location={feed.location} disabled={feed.disabled} onClose={sourcesOpen ? () => onSourcesOpenChange(false) : undefined} />
      </aside>
    </div>
  );
}
