/**
 * The app shell: the sidebar (search, saved and recent searches), the open location (or the welcome
 * page), the bottom navigation on small screens, and the property details drawer.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ChartLine, LayoutList, MapPin } from 'lucide-react';
import type { LocationId, SearchRadius } from '@/domain/models/geo';
import { locationKeyFor } from '@/domain/sources/models';
import type { SearchRequest } from '@/features/listings/ListingsView';
import { PropertyDrawer } from '@/features/listings/PropertyDrawer';
import { LocationView } from '@/features/location/LocationView';
import { PANELS } from '@/features/location/panels';
import { Welcome } from '@/features/location/Welcome';
import { Sidebar } from '@/features/sidebar/Sidebar';
import { useDashboardState, type DashboardView } from '@/hooks/useDashboardState';

export default function App() {
  const state = useDashboardState();
  const { selectLocation, openProperty, setView } = state;
  const [navigationOpen, setNavigationOpen] = useState(false);
  /** The open view's side panel (sources or calculators) as a drawer, below the three-panel layout. */
  const [panelOpen, setPanelOpen] = useState(false);
  const mainRef = useRef<HTMLElement>(null);

  const openLocation = useCallback((locationId: LocationId | null, radius: SearchRadius | null = null) => {
    selectLocation(locationId, radius);
    setNavigationOpen(false);
    setPanelOpen(false);
  }, [selectLocation]);
  const closeProperty = useCallback(() => openProperty(null), [openProperty]);

  // The Search button opens the location and asks its listings to search the sources once.
  // Nothing else starts a search.
  const [searchRequest, setSearchRequest] = useState<SearchRequest | null>(null);
  const search = useCallback((locationId: LocationId, radius: SearchRadius | null) => {
    openLocation(locationId, radius);
    setSearchRequest((current) => ({ token: (current?.token ?? 0) + 1, locationKey: locationKeyFor(locationId, radius) }));
  }, [openLocation]);
  const searchHandled = useCallback((token: number) => setSearchRequest((current) => (current?.token === token ? null : current)), []);

  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
  }, [state.locationId]);

  // Escape closes the navigation drawer on small screens.
  useEffect(() => {
    if (!navigationOpen) return;
    const onKeyDown = (event: KeyboardEvent) => event.key === 'Escape' && setNavigationOpen(false);
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [navigationOpen]);

  const openNavigation = () => setNavigationOpen(true);
  // The side panel belongs to the view: switching views closes the drawer.
  const changeView = useCallback((view: DashboardView) => {
    setPanelOpen(false);
    setView(view);
  }, [setView]);
  const market = state.view === 'market';
  const panel = PANELS[state.view];
  const mobileTabs = [
    { label: 'Locations', icon: MapPin, active: navigationOpen, onClick: () => { setPanelOpen(false); setNavigationOpen(true); } },
    { label: market ? 'Market' : 'Listings', icon: market ? ChartLine : LayoutList, active: !navigationOpen && !panelOpen, onClick: () => { setNavigationOpen(false); setPanelOpen(false); } },
    { label: panel.label, icon: panel.icon, active: panelOpen, onClick: () => { setNavigationOpen(false); setPanelOpen(true); } },
  ];

  return (
    // Only the middle column scrolls. `relative` on the shell and on <main> keeps absolutely positioned
    // descendants (screen-reader-only captions and headers deep in long pages) inside them; without it
    // they extend the document, the window scrolls too and carries the sidebar away.
    <div className="relative flex h-dvh overflow-hidden">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-surface focus:px-3 focus:py-2">
        Skip to dashboard
      </a>

      {navigationOpen && <div className="fixed inset-0 z-30 bg-black/40 lg:hidden" onClick={() => setNavigationOpen(false)} aria-hidden />}
      <aside
        aria-label="Location search and saved searches"
        className={`fixed inset-y-0 left-0 z-40 w-[320px] max-w-[88vw] border-r border-line transition-transform duration-200 lg:static lg:z-auto lg:w-[300px] lg:shrink-0 lg:translate-x-0 xl:w-[320px] ${
          navigationOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full max-lg:invisible'
        }`}
      >
        <Sidebar
          selectedLocationId={state.locationId}
          selectedRadius={state.radius}
          onOpen={openLocation}
          onSearch={search}
          onGoHome={() => openLocation(null)}
          onClose={navigationOpen ? () => setNavigationOpen(false) : undefined}
        />
      </aside>

      <main id="main" ref={mainRef} className={`relative min-w-0 flex-1 overflow-y-auto overscroll-contain ${state.locationId ? 'max-lg:pb-14' : ''}`}>
        {state.locationId ? (
          <LocationView
            locationId={state.locationId}
            radius={state.radius}
            view={state.view}
            onViewChange={changeView}
            propertyId={state.propertyId}
            onOpenProperty={openProperty}
            searchRequest={searchRequest}
            onSearchHandled={searchHandled}
            panelOpen={panelOpen}
            onPanelOpenChange={setPanelOpen}
            onOpenNavigation={openNavigation}
          />
        ) : (
          <Welcome onOpen={openLocation} onOpenNavigation={openNavigation} />
        )}
      </main>

      {state.locationId && (
        <nav aria-label="Sections" className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-3 border-t border-line bg-surface lg:hidden">
          {mobileTabs.map(({ label, icon: Icon, active, onClick }) => (
            <button key={label} type="button" aria-current={active ? 'page' : undefined} className={`flex h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${active ? 'text-accent-ink' : 'text-ink-3'}`} onClick={onClick}>
              <Icon className="size-5" aria-hidden />
              {label}
            </button>
          ))}
        </nav>
      )}

      {state.propertyId && <PropertyDrawer key={state.propertyId} propertyId={state.propertyId} onClose={closeProperty} />}
    </div>
  );
}
