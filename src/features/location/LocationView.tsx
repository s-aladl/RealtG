/** One open location: its header, the Listings / Market analytics tabs, and the selected view with its side panel. */
import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { Menu } from 'lucide-react';
import { LocationTypeIcon } from '@/components/LocationTypeIcon';
import { ErrorState, Skeleton, UnavailableState } from '@/components/States';
import { COUNTRIES, locationTypeLabel } from '@/config/countries';
import { effectiveSearchSize } from '@/domain/geo/geometry';
import { DataProviderError } from '@/domain/models/api';
import type { LocationId, SearchRadius, SourceLocation } from '@/domain/models/geo';
import { ListingsView, type SearchRequest } from '@/features/listings/ListingsView';
import { MarketView } from '@/features/market/MarketView';
import { PANELS } from './panels';
import type { DashboardView } from '@/hooks/useDashboardState';
import { useLocation } from '@/services/geography/queries';

interface Props {
  locationId: LocationId;
  radius: SearchRadius | null;
  view: DashboardView;
  onViewChange: (view: DashboardView) => void;
  propertyId: string | null;
  onOpenProperty: (id: string) => void;
  /** A pending Search-button search, if any. */
  searchRequest: SearchRequest | null;
  onSearchHandled: (token: number) => void;
  /** The view's side panel as a drawer (sources or calculators), on screens narrower than the three-panel layout. */
  panelOpen: boolean;
  onPanelOpenChange: (open: boolean) => void;
  onOpenNavigation: () => void;
}

const VIEWS: { key: DashboardView; label: string }[] = [
  { key: 'listings', label: 'Listings by source' },
  { key: 'market', label: 'Market analytics' },
];

export function LocationView(props: Props) {
  const location = useLocation(props.locationId);

  if (location.isPending) {
    return (
      <div className="space-y-4 p-4 sm:p-6" aria-busy aria-label="Loading location">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-4 w-40" />
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          {Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-24" />)}
        </div>
      </div>
    );
  }

  // A failed background refetch keeps showing the location already loaded.
  if (location.isError && !location.data) {
    const notFound = location.error instanceof DataProviderError && location.error.code === 'NOT_FOUND';
    return (
      <div className="p-4 sm:p-6">
        <button type="button" className="btn mb-4 lg:hidden" onClick={props.onOpenNavigation}>
          <Menu className="size-4" aria-hidden /> Search
        </button>
        <div className="card">
          {notFound ? (
            <UnavailableState title="This location could not be found" description="The link may be out of date. Search for a location to continue." />
          ) : (
            <ErrorState title="The location could not be loaded" error={location.error} onRetry={() => location.refetch()} />
          )}
        </div>
      </div>
    );
  }

  return <LoadedLocation {...props} location={location.data!.data} />;
}

function LoadedLocation({ location, view, ...props }: Props & { location: SourceLocation }) {
  const radius = effectiveSearchSize(location, props.radius);
  const panel = PANELS[view];
  // The side panels stay in view below the sticky header (`.side-panel` reads its height).
  const headerRef = useRef<HTMLElement>(null);
  const [headerHeight, setHeaderHeight] = useState(0);
  useLayoutEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    setHeaderHeight(header.offsetHeight);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setHeaderHeight(header.offsetHeight));
    observer.observe(header);
    return () => observer.disconnect();
  }, []);

  return (
    <div style={{ '--location-header-height': `${headerHeight}px` } as CSSProperties}>
      <LocationHeader headerRef={headerRef} location={location} radius={radius} onOpenNavigation={props.onOpenNavigation} />

      <div className="flex items-center justify-between gap-3 border-b border-line px-4 sm:px-6">
        <div role="tablist" aria-label="Dashboard view" className="flex gap-1">
          {VIEWS.map((v) => (
            <button
              key={v.key}
              type="button"
              role="tab"
              aria-selected={view === v.key}
              className={`-mb-px border-b-2 px-3 py-2.5 text-[13px] font-medium transition-colors ${view === v.key ? 'border-accent text-accent-ink' : 'border-transparent text-ink-2 hover:text-ink'}`}
              onClick={() => props.onViewChange(v.key)}
            >
              {v.label}
            </button>
          ))}
        </div>
        {/* The panel is a drawer between lg and xl; below lg the bottom navigation opens it. */}
        <button type="button" className="btn max-lg:hidden xl:hidden" aria-expanded={props.panelOpen} onClick={() => props.onPanelOpenChange(!props.panelOpen)}>
          <panel.icon className="size-3.5" aria-hidden /> {panel.label}
        </button>
      </div>

      {view === 'listings' ? (
        <ListingsView location={location} radius={radius} searchRequest={props.searchRequest} onSearchHandled={props.onSearchHandled}
          openPropertyId={props.propertyId} onOpenProperty={props.onOpenProperty} panelOpen={props.panelOpen} onPanelOpenChange={props.onPanelOpenChange} />
      ) : (
        <MarketView location={location} radius={radius} panelOpen={props.panelOpen} onPanelOpenChange={props.onPanelOpenChange} />
      )}
    </div>
  );
}

/** Name, type, currency and place, plus the area being searched. */
function LocationHeader({ headerRef, location, radius, onOpenNavigation }: {
  headerRef: RefObject<HTMLElement | null>; location: SourceLocation; radius: SearchRadius | null; onOpenNavigation: () => void;
}) {
  const country = COUNTRIES[location.countryCode];
  const region = [location.admin1?.name, country.name].filter((part) => part && part !== location.name).join(', ');
  const city = location.hierarchy.find((h) => h.type === 'city');

  return (
    <header ref={headerRef} className="top-0 z-20 border-b border-line bg-bg/90 backdrop-blur lg:sticky">
      <div className="flex items-center gap-4 px-4 py-3 sm:px-6">
        <button type="button" className="icon-btn lg:hidden" aria-label="Open navigation" onClick={onOpenNavigation}>
          <Menu className="size-5" aria-hidden />
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h1 className="truncate text-[20px] font-semibold tracking-tight text-ink sm:text-[22px]">{location.name}</h1>
            <span className="inline-flex items-center gap-1.5 rounded-md bg-surface-3 px-2 py-0.5 text-[11.5px] font-medium text-ink-2">
              <LocationTypeIcon type={location.type} className="size-3" />
              {locationTypeLabel(location.type, location.countryCode)}
            </span>
            <span className="rounded-md border border-line px-2 py-0.5 text-[11.5px] font-medium text-ink-2" title="Prices are shown in the local currency and are never converted">
              {country.currency}
            </span>
          </div>
          <p className="mt-0.5 truncate text-[13px] text-ink-2">{[city?.name, region].filter(Boolean).join(', ') || 'Country'}</p>
        </div>
      </div>

      <p className="border-t border-line px-4 py-1.5 text-[12px] text-ink-3 sm:px-6">
        <span className="font-medium text-ink-2">{radius ? `${radius.value} ${radius.unit} × ${radius.value} ${radius.unit} square` : 'Whole ZIP code area'}</span>
        {radius && location.center && ` centred on ${location.center.lat.toFixed(5)}, ${location.center.lng.toFixed(5)}`}
        {radius && !location.center && ' · the position of this location is unknown, so a square cannot be searched'}
      </p>
    </header>
  );
}
