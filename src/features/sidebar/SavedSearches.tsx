import { useState, type FormEvent } from 'react';
import { Bookmark, Check, Pencil, Trash2, X } from 'lucide-react';
import { CountryFlag } from '@/components/CountryFlag';
import { LocationTypeIcon } from '@/components/LocationTypeIcon';
import { locationTypeLabel } from '@/config/countries';
import type { LocationId, SearchRadius } from '@/domain/models/geo';
import type { SavedSearch } from '@/domain/models/savedSearch';
import { locationKeyFor, type LocationFeedState } from '@/domain/sources/models';
import { effectiveSearchSize } from '@/domain/geo/geometry';
import { useSavedSearches, type SavedSearchesApi } from '@/hooks/useSavedSearches';
import { useLocationSummaries, useSourceStore, type LocationFeedSummary } from '@/hooks/useSources';
import { formatDate, formatSearchSize } from '@/i18n/format';
import { useLocation } from '@/services/geography/queries';
import { collectionCoordinator, sourceManager } from '@/services/sources';

interface Props {
  selectedLocationId: LocationId | null;
  selectedRadius: SearchRadius | null;
  onOpen: (locationId: LocationId, radius: SearchRadius | null) => void;
  /** Closes the open location (after it was deleted). */
  onCloseLocation: () => void;
}

type RecentSearch = Pick<LocationFeedState, 'locationKey' | 'locationId' | 'radius' | 'countryCode' | 'label'>;

/** Saved searches, then recent ones (locations with stored results that are not saved). */
export function SavedSearches({ selectedLocationId, selectedRadius, onOpen, onCloseLocation }: Props) {
  const saved = useSavedSearches();
  const feedSummaries = useLocationSummaries();
  const recentLocations = useSourceStore().locations;
  const [editingId, setEditingId] = useState<string | null>(null);

  /**
   * Deleting a search forgets the location completely, so it cannot come back
   * as a recent search: its stored results for every size, any interrupted
   * collection, and the dashboard if it is open.
   */
  const forget = (locationId: LocationId) => {
    const ofLocation = (key: string) => key === locationId || key.startsWith(`${locationId}|`);
    for (const key of Object.keys(recentLocations)) if (ofLocation(key)) sourceManager.removeLocation(key);
    for (const entry of Object.values(collectionCoordinator.getSnapshot().interrupted)) {
      if (ofLocation(entry.locationKey)) void collectionCoordinator.discard(entry.id);
    }
    if (locationId === selectedLocationId) onCloseLocation();
  };
  const currentLocation = useLocation(selectedLocationId).data?.data;
  const savedIds = new Set(saved.searches.map((s) => s.locationId));
  const recent: RecentSearch[] = Object.values(recentLocations)
    .filter((l) => !savedIds.has(l.locationId))
    .sort((a, b) => (b.lastSearchedAt ?? '').localeCompare(a.lastSearchedAt ?? ''))
    .slice(0, 6);

  // Keep the current search saveable even when it has no source results yet.
  if (currentLocation && !savedIds.has(currentLocation.id)) {
    const radius = effectiveSearchSize(currentLocation, selectedRadius);
    const locationKey = locationKeyFor(currentLocation.id, radius);
    if (!recent.some((item) => item.locationKey === locationKey)) {
      recent.unshift({ locationKey, locationId: currentLocation.id, radius, countryCode: currentLocation.countryCode, label: currentLocation.name });
    }
  }

  return (
    <section aria-labelledby="saved-heading" className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="flex items-center justify-between px-4 pb-1.5">
        <h2 id="saved-heading" className="text-[11px] font-semibold tracking-wide text-ink-3 uppercase">
          Saved searches
        </h2>
        {saved.searches.length > 0 && <span className="tabular text-[11px] text-ink-3">{saved.searches.length}</span>}
      </div>

      {saved.searches.length === 0 ? (
        <p className="mx-4 rounded-lg border border-dashed border-line-strong px-3 py-4 text-center text-[12.5px] text-ink-3">
          Use the bookmark beside a search to save it.
        </p>
      ) : (
        <ul className="space-y-0.5 px-2 pb-2">
          {saved.searches.map((search) => (
            <li key={search.id}>
              {editingId === search.id ? (
                <RenameForm
                  search={search}
                  onCancel={() => setEditingId(null)}
                  onSubmit={(label) => {
                    saved.rename(search.id, label);
                    setEditingId(null);
                  }}
                />
              ) : (
                <SavedSearchRow
                  search={search}
                  summary={feedSummaries[search.locationId]}
                  selected={search.locationId === selectedLocationId}
                  onOpen={() => onOpen(search.locationId, search.radius)}
                  onRename={() => setEditingId(search.id)}
                  onRemove={() => { saved.remove(search.id); forget(search.locationId); }}
                />
              )}
            </li>
          ))}
        </ul>
      )}

      {recent.length > 0 && (
        <>
          <h2 className="px-4 pt-3 pb-1.5 text-[11px] font-semibold tracking-wide text-ink-3 uppercase">Recent searches</h2>
          <ul className="space-y-0.5 px-2 pb-2">
            {recent.map((location) => (
              <RecentSearchRow key={location.locationKey} location={location}
                summary={feedSummaries[location.locationId]}
                selected={location.locationId === selectedLocationId}
                saved={saved}
                onOpen={() => onOpen(location.locationId, location.radius)}
                onRemove={() => forget(location.locationId)}
              />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function RecentSearchRow({ location, summary, selected, saved, onOpen, onRemove }: {
  location: RecentSearch;
  summary: LocationFeedSummary | undefined;
  selected: boolean;
  saved: SavedSearchesApi;
  onOpen: () => void;
  onRemove: () => void;
}) {
  const details = useLocation(location.locationId);
  return (
    <li className={`group flex items-center rounded-lg ${selected ? 'bg-accent-soft' : 'hover:bg-surface-2'}`}>
      <button type="button" aria-current={selected ? 'true' : undefined} className="min-w-0 flex-1 rounded-lg px-2.5 py-1.5 text-left" onClick={onOpen}>
        <span className={`flex items-center gap-1.5 text-[13px] font-medium ${selected ? 'text-accent-ink' : 'text-ink'}`}>
          <CountryFlag country={location.countryCode} />
          <span className="truncate">{location.label}</span>
        </span>
        <span className="tabular block truncate text-[11.5px] text-ink-3">
          {feedLine(summary, location.countryCode)}
        </span>
      </button>
      <span className="flex shrink-0 pr-1 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 max-lg:opacity-100">
        <button type="button" className="icon-btn size-7 hover:text-accent-ink" aria-label={`Save ${location.label}`} title="Save search"
          disabled={!details.data}
          onClick={() => { if (details.data) saved.save(details.data.data, location.radius); }}>
          <Bookmark className="size-3.5" aria-hidden />
        </button>
        <button type="button" className="icon-btn size-7 hover:text-negative" aria-label={`Remove ${location.label} from recent searches`} title="Remove" onClick={onRemove}>
          <Trash2 className="size-3.5" aria-hidden />
        </button>
      </span>
    </li>
  );
}

function feedLine(summary: LocationFeedSummary | undefined, country: SavedSearch['countryCode']): string {
  if (!summary?.lastSearchedAt) return 'Not searched yet';
  return `${summary.recordCount} listing${summary.recordCount === 1 ? '' : 's'} · searched ${formatDate(summary.lastSearchedAt, country, 'dateTime')}`;
}

function SavedSearchRow({ search, summary, selected, onOpen, onRename, onRemove }: { search: SavedSearch; summary: LocationFeedSummary | undefined; selected: boolean; onOpen: () => void; onRename: () => void; onRemove: () => void }) {
  const title = search.customLabel ?? search.locationName;
  const detail = [
    search.customLabel ? search.locationName : null,
    locationTypeLabel(search.locationType, search.countryCode),
    search.hierarchyLabel.split(', ')[0] || null,
    search.radius ? formatSearchSize(search.radius) : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div
      className={`group relative flex items-center rounded-lg transition-colors ${selected ? 'bg-accent-soft' : 'hover:bg-surface-2'}`}
    >
      <button
        type="button"
        onClick={onOpen}
        aria-current={selected ? 'true' : undefined}
        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 py-2 text-left"
      >
        <span className={`flex size-7 shrink-0 items-center justify-center rounded-md ${selected ? 'bg-accent text-white dark:text-[#0d1017]' : 'bg-surface-2 text-ink-2'}`}>
          <LocationTypeIcon type={search.locationType} className="size-3.5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className={`flex items-center gap-1.5 text-[13.5px] font-medium ${selected ? 'text-accent-ink' : 'text-ink'}`}>
            <CountryFlag country={search.countryCode} />
            <span className="truncate">{title}</span>
          </span>
          <span className="block truncate text-[11.5px] text-ink-3">
            {detail}
          </span>
          <span className="tabular block truncate text-[11px] text-ink-3">{feedLine(summary, search.countryCode)}</span>
        </span>
      </button>
      <span className="flex shrink-0 pr-1 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 max-lg:opacity-100">
        <button type="button" className="icon-btn size-7" aria-label={`Rename ${title}`} title="Rename" onClick={onRename}>
          <Pencil className="size-3.5" aria-hidden />
        </button>
        <button type="button" className="icon-btn size-7 hover:text-negative" aria-label={`Remove ${title}`} title="Remove" onClick={onRemove}>
          <Trash2 className="size-3.5" aria-hidden />
        </button>
      </span>
    </div>
  );
}

function RenameForm({ search, onSubmit, onCancel }: { search: SavedSearch; onSubmit: (label: string) => void; onCancel: () => void }) {
  const [label, setLabel] = useState(search.customLabel ?? search.locationName);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    // An empty or unchanged label resets to the location's own name.
    onSubmit(label.trim() === search.locationName ? '' : label);
  };
  return (
    <form onSubmit={submit} className="flex items-center gap-1 rounded-lg bg-surface-2 p-1.5">
      <input
        autoFocus
        aria-label={`Custom label for ${search.locationName}`}
        className="field h-7"
        maxLength={60}
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && onCancel()}
        onFocus={(e) => e.target.select()}
      />
      <button type="submit" className="icon-btn size-7" aria-label="Save label">
        <Check className="size-3.5" aria-hidden />
      </button>
      <button type="button" className="icon-btn size-7" aria-label="Cancel renaming" onClick={onCancel}>
        <X className="size-3.5" aria-hidden />
      </button>
    </form>
  );
}
