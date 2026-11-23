/**
 * What the dashboard shows, mirrored in the URL (`?loc=…&r=5km&view=market&property=…`) so a view
 * can be refreshed, bookmarked, and navigated with back/forward.
 */
import { useCallback, useEffect, useState } from 'react';
import type { LocationId, SearchRadius } from '@/domain/models/geo';

/** `listings` = the multi-source feed (default); `market` = area statistics. */
export type DashboardView = 'listings' | 'market';

interface DashboardState {
  view: DashboardView;
  locationId: LocationId | null;
  radius: SearchRadius | null;
  propertyId: string | null;
}

function readUrl(): DashboardState {
  const params = new URLSearchParams(window.location.search);
  const radius = params.get('r')?.match(/^(\d+(?:\.\d+)?)(km|mi)$/);
  return {
    view: params.get('view') === 'market' ? 'market' : 'listings',
    locationId: params.get('loc'),
    radius: radius ? { value: Number(radius[1]), unit: radius[2] as SearchRadius['unit'] } : null,
    propertyId: params.get('property'),
  };
}

function writeUrl(state: DashboardState, mode: 'push' | 'replace') {
  const params = new URLSearchParams();
  if (state.locationId) params.set('loc', state.locationId);
  if (state.radius) params.set('r', `${state.radius.value}${state.radius.unit}`);
  if (state.view === 'market') params.set('view', 'market');
  if (state.propertyId) params.set('property', state.propertyId);
  const query = params.toString();
  const url = `${window.location.pathname}${query ? `?${query}` : ''}`;
  if (url === `${window.location.pathname}${window.location.search}`) return;
  window.history[mode === 'push' ? 'pushState' : 'replaceState'](null, '', url);
}

export function useDashboardState() {
  const [state, setState] = useState<DashboardState>(readUrl);

  useEffect(() => {
    const onPopState = () => setState(readUrl());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const update = useCallback((next: DashboardState, mode: 'push' | 'replace') => {
    writeUrl(next, mode);
    setState(next);
  }, []);

  /** Opening another location is a new history entry; the rest replace the current one. */
  const selectLocation = useCallback(
    (locationId: LocationId | null, radius: SearchRadius | null = null) => update({ view: state.view, locationId, radius, propertyId: null }, 'push'),
    [state.view, update],
  );
  const openProperty = useCallback((propertyId: string | null) => update({ ...state, propertyId }, 'replace'), [state, update]);
  const setView = useCallback((view: DashboardView) => update({ ...state, view }, 'replace'), [state, update]);

  return { ...state, selectLocation, openProperty, setView };
}
