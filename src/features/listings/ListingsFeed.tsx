import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { LayoutGrid, List, Map as MapIcon, RefreshCw } from 'lucide-react';
import { EmptyState, Section, Skeleton } from '@/components/States';
import { sourcesFor } from '@/config/sources';
import { applyListingFilters, EMPTY_FILTERS, sortListings, type ListingFilters, type ListingSort } from '@/domain/listings/filters';
import type { CountryCode } from '@/domain/models/geo';
import type { AggregatedProperty, FeedStatistics, SourceQuery } from '@/domain/sources/models';
import { ListingFiltersBar } from './ListingFiltersBar';
import { formatCurrency, formatNumber } from '@/i18n/format';
import { sourceManager } from '@/services/sources';
import { computeFeedStatistics, differenceFromAreaAverage } from '@/domain/sources/merge';
import { kindOf, type ListingKind } from '@/domain/sources/listingKind';
import { PropertyCard } from './PropertyCard';
import { usePreference, useSavedProperties } from '@/hooks/useWorkspace';
import { useListingPositions } from '@/hooks/useListingPositions';
import type { MapSelection } from '@/features/map/ListingsMap';

// MapLibre is large: it is downloaded only when a map is shown.
const ListingsMap = lazy(() => import('@/features/map/ListingsMap'));

const PAGE = 48;

/** Scrolls to the card that "Show in list" asked for, once it is rendered. */
function scrollToPendingCard(pending: { current: string | null }) {
  const key = pending.current;
  const card = key ? document.querySelector(`[data-property-key="${CSS.escape(key)}"]`) : null;
  if (!card) return;
  card.scrollIntoView({ block: 'center', behavior: 'smooth' });
  pending.current = null;
}

type KindFilter = 'all' | ListingKind;
const KINDS: { key: KindFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'home', label: 'Homes' },
  { key: 'land', label: 'Lots & land' },
];

const SORTS: { label: string; sort: ListingSort }[] = [
  { label: 'Price: low to high', sort: { key: 'askingPrice', direction: 'asc' } },
  { label: 'Price: high to low', sort: { key: 'askingPrice', direction: 'desc' } },
  { label: 'Price per sq ft: low to high', sort: { key: 'pricePerSqft', direction: 'asc' } },
  { label: 'Newest listings', sort: { key: 'daysOnMarket', direction: 'asc' } },
  { label: 'Largest homes', sort: { key: 'interiorAreaSqft', direction: 'desc' } },
];

interface Props {
  query: SourceQuery;
  properties: AggregatedProperty[];
  isSearching: boolean;
  hasSearched: boolean;
  hasSuccessfulSearch: boolean;
  openPropertyId: string | null;
  onOpenProperty: (id: string) => void;
}

/** Centre panel: the unified, de-duplicated feed for one location. */
export function ListingsFeed({ query, properties, isSearching, hasSearched, hasSuccessfulSearch, openPropertyId, onOpenProperty }: Props) {
  const country = query.countryCode;
  const [filters, setFilters] = useState<ListingFilters>(EMPTY_FILTERS);
  const [sortIndex, setSortIndex] = useState(0);
  const [hiddenSources, setHiddenSources] = useState<string[]>([]);
  const [view, setView] = usePreference('feedView', 'grid');
  const [savedOnly, setSavedOnly] = useState(false);
  const savedProperties = useSavedProperties();
  const [limit, setLimit] = useState(PAGE);
  const [kind, setKind] = useState<KindFilter>('all');
  const [showMap, setShowMap] = usePreference('showMap', true);
  const [selection, setSelection] = useState<MapSelection | null>(null);
  const pendingScroll = useRef<string | null>(null);
  const scrollToPending = () => scrollToPendingCard(pendingScroll);
  const { positionOf } = useListingPositions();

  const counts = useMemo(() => ({ all: properties.length, home: properties.filter((p) => kindOf(p.listing) === 'home').length, land: properties.filter((p) => kindOf(p.listing) === 'land').length }), [properties]);
  // Statistics describe the selected kind, so lot prices never skew home averages.
  const scoped = useMemo(() => (kind === 'all' ? properties : properties.filter((p) => kindOf(p.listing) === kind)), [properties, kind]);
  const statistics = useMemo(() => computeFeedStatistics(scoped, scoped.reduce((sum, p) => sum + p.sources.length, 0)), [scoped]);

  const sourcesWithResults = sourcesFor(query).filter((s) => properties.some((p) => p.sources.some((r) => r.sourceId === s.id)));

  const savedKeyList = savedProperties.saved.map((p) => p.key).join('\n');
  const visible = useMemo(() => {
    const savedKeys = new Set(savedKeyList.split('\n'));
    const byListing = new Map(scoped.map((p) => [p.listing, p]));
    const candidates = scoped
      .filter((p) => !savedOnly || savedKeys.has(p.key))
      .filter((p) => hiddenSources.length === 0 || p.sources.some((s) => !hiddenSources.includes(s.sourceId)))
      .map((p) => p.listing);
    return sortListings(applyListingFilters(candidates, filters), SORTS[sortIndex].sort).map((l) => byListing.get(l)!);
  }, [scoped, filters, sortIndex, savedOnly, savedKeyList, hiddenSources]);

  // One selection for the map and the list. A listing hidden by the filters is not selected; the
  // property open in the details drawer counts as selected.
  const selectedKey = (selection && visible.some((p) => p.key === selection.key) ? selection.key : null)
    ?? (openPropertyId ? visible.find((p) => p.listing.id === openPropertyId)?.key ?? null : null);
  const mapSelection = selectedKey ? (selection?.key === selectedKey ? selection : { key: selectedKey, origin: 'map' as const }) : null;
  const openDetails = (listingId: string) => {
    const property = visible.find((p) => p.listing.id === listingId);
    if (property) setSelection({ key: property.key, origin: 'map' });
    onOpenProperty(listingId);
  };
  /** Shows a card in the list, loading more pages when it is further down. */
  const showInList = (key: string) => {
    const index = visible.findIndex((p) => p.key === key);
    if (index === -1) return;
    pendingScroll.current = key;
    if (index >= limit) setLimit(Math.ceil((index + 1) / PAGE) * PAGE);
    else scrollToPending();
  };
  // After "Show in list" loaded more pages, scroll once the card is rendered.
  useEffect(scrollToPending);

  const resetPaging = () => setLimit(PAGE);
  const toggleSource = (id: string) => {
    setHiddenSources((current) => (current.includes(id) ? current.filter((s) => s !== id) : [...current, id]));
    resetPaging();
  };
  const clearAll = () => {
    setFilters(EMPTY_FILTERS);
    setSavedOnly(false);
    setHiddenSources([]);
    setKind('all');
    resetPaging();
  };

  const searchable = sourcesFor(query).length > 0;

  return (
    <Section
      id="feed"
      title="Unified property listings"
      subtitle="Retrieved source listings, with each property counted once."
    >
      {counts.land > 0 && (
        <div role="radiogroup" aria-label="Property kind" className="flex w-fit rounded-lg border border-line bg-surface p-0.5">
          {KINDS.map((option) => (
            <button
              key={option.key}
              type="button"
              role="radio"
              aria-checked={kind === option.key}
              className={`rounded-md px-3 py-1 text-[12.5px] font-medium transition-colors ${kind === option.key ? 'bg-accent text-white dark:text-[#0d1017]' : 'text-ink-2 hover:bg-surface-2'}`}
              onClick={() => { setKind(option.key); resetPaging(); }}
            >
              {option.label} <span className="tabular opacity-75">{formatNumber(counts[option.key], country)}</span>
            </button>
          ))}
        </div>
      )}

      <FeedStats statistics={statistics} country={country} pending={isSearching && properties.length === 0} available={hasSuccessfulSearch} scope={counts.land > 0 ? KINDS.find((k) => k.key === kind)!.label : null} />

      <ListingFiltersBar filters={filters} onChange={(next) => { setFilters(next); resetPaging(); }} country={country} />

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <label className="flex items-center gap-2 text-[13px] font-medium text-ink-2">
          <input type="checkbox" className="accent-(--accent)" checked={savedOnly} onChange={(e) => { setSavedOnly(e.target.checked); resetPaging(); }} />
          Saved only
        </label>
        {sourcesWithResults.length > 0 && (
          <fieldset className="flex flex-wrap items-center gap-1.5">
            <legend className="sr-only">Filter by source</legend>
            {sourcesWithResults.map((s) => {
              const on = !hiddenSources.includes(s.id);
              return (
                <button key={s.id} type="button" aria-pressed={on} onClick={() => toggleSource(s.id)} className={`rounded-full border px-2.5 py-1 text-[12px] font-medium transition-colors ${on ? 'border-accent bg-accent-soft text-accent-ink' : 'border-line text-ink-3 line-through hover:bg-surface-2'}`}>
                  {s.name}
                </button>
              );
            })}
          </fieldset>
        )}
        <div className="ml-auto flex items-center gap-2">
          <label className="sr-only" htmlFor="feed-sort">Sort listings</label>
          <select id="feed-sort" className="field w-auto" value={sortIndex} onChange={(e) => { setSortIndex(Number(e.target.value)); resetPaging(); }}>
            {SORTS.map((s, i) => (
              <option key={s.label} value={i}>{s.label}</option>
            ))}
          </select>
          {properties.length > 0 && (
            <button type="button" className={`btn ${showMap ? 'border-accent bg-accent-soft text-accent-ink hover:bg-accent-soft' : ''}`} aria-pressed={showMap} onClick={() => setShowMap(!showMap)}>
              <MapIcon className="size-3.5" aria-hidden /> Map
            </button>
          )}
          <div role="radiogroup" aria-label="Layout" className="flex rounded-md border border-line bg-surface p-0.5">
            {(['grid', 'list'] as const).map((option) => {
              const Icon = option === 'grid' ? LayoutGrid : List;
              return (
                <button key={option} type="button" role="radio" aria-checked={view === option} aria-label={`${option === 'grid' ? 'Grid' : 'List'} view`} className={`rounded p-1.5 transition-colors ${view === option ? 'bg-surface-3 text-ink' : 'text-ink-3 hover:text-ink'}`} onClick={() => setView(option)}>
                  <Icon className="size-4" aria-hidden />
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {showMap && properties.length > 0 && (
        <Suspense fallback={<Skeleton className="h-[372px] sm:h-[452px]" />}>
          <ListingsMap query={query} properties={visible} statistics={statistics} selection={mapSelection} onSelect={setSelection} onOpenDetails={openDetails} onShowInList={showInList} />
        </Suspense>
      )}

      {properties.length === 0 ? (
        isSearching ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-3" aria-busy aria-label="Searching sources">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-56" />
            ))}
          </div>
        ) : (
          <div className="card">
            <EmptyState
              title={!searchable ? 'No sources cover this location' : hasSearched ? 'No listings were returned' : 'No sources searched yet'}
              description={
                hasSearched
                  ? 'The search returned no listings, or did not finish. Check the sources panel for details, then try again.'
                  : 'Search the connected sources to retrieve listings for this area.'
              }
              action={
                searchable && (
                  <button type="button" className="btn btn-primary" onClick={() => void sourceManager.refreshAll(query)}>
                    <RefreshCw className="size-3.5" aria-hidden /> Search all sources
                  </button>
                )
              }
            />
          </div>
        )
      ) : visible.length === 0 ? (
        <div className="card">
          <EmptyState title="No listings match these filters" description={`All ${scoped.length} properties are hidden by the current filters.`} action={<button type="button" className="btn" onClick={clearAll}>Clear filters</button>} />
        </div>
      ) : (
        <>
          <p className="tabular text-[12.5px] text-ink-3" aria-live="polite">
            Showing {formatNumber(Math.min(limit, visible.length), country)} of {formatNumber(visible.length, country)} properties
            {isSearching && ' · updating as sources respond…'}
          </p>
          <div className={view === 'grid' ? 'grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-3' : 'space-y-2'}>
            {visible.slice(0, limit).map((property) => (
              <PropertyCard key={property.key} property={property} layout={view} selected={property.key === selectedKey} onOpenAnalysis={openDetails} areaDifferencePct={differenceFromAreaAverage(property, statistics)} saved={savedProperties.isSaved(property.key)} onToggleSave={() => savedProperties.toggle(property, query.locationKey)}
                onShowOnMap={showMap && positionOf(property) ? () => setSelection({ key: property.key, origin: 'list' }) : undefined} />
            ))}
          </div>
          {visible.length > limit && (
            <div className="flex justify-center">
              <button type="button" className="btn" onClick={() => setLimit(limit + PAGE)}>
                Show {Math.min(PAGE, visible.length - limit)} more
              </button>
            </div>
          )}
        </>
      )}

    </Section>
  );
}

function FeedStats({ statistics, country, pending, available, scope }: { statistics: FeedStatistics; country: CountryCode; pending: boolean; available: boolean; scope: string | null }) {
  const money = (value: number | null) => (value == null ? '—' : formatCurrency(value, country));
  const items = [
    { label: 'Unique properties', value: formatNumber(statistics.uniqueProperties, country) },
    { label: 'Source records', value: formatNumber(statistics.totalRecords, country) },
    { label: 'Average asking', value: money(statistics.averagePrice) },
    { label: 'Median asking', value: money(statistics.medianPrice) },
    { label: 'Average / sq ft', value: money(statistics.averagePricePerSqft) },
  ];
  return (
    <dl className="card grid grid-cols-2 divide-line sm:grid-cols-3 xl:grid-cols-5" title={`${scope ? `Statistics for: ${scope}. ` : ''}Prices are counted once per unique property, using the most recently checked source price.`}>
      {items.map((item) => (
        <div key={item.label} className="px-4 py-3">
          <dt className="text-[11.5px] text-ink-3">{item.label}</dt>
          <dd className="tabular text-[17px] font-semibold tracking-tight text-ink">{pending ? <Skeleton className="mt-1 h-5 w-16" /> : available ? item.value : '—'}</dd>
        </div>
      ))}
    </dl>
  );
}
