/**
 * The listings map above the feed: OpenFreeMap tiles rendered by MapLibre, one price marker per
 * listing the feed shows (same list, same filters), clusters when zoomed out, and the layers menu.
 * Selecting a marker selects the listing in the list and the other way round. Loaded lazily, so
 * MapLibre is only downloaded when a map is shown.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Crosshair, ExternalLink, House, Layers, LocateFixed, X } from 'lucide-react';
import type { GeoJSONSource, Map as MapLibreMap, MapGeoJSONFeature } from 'maplibre-gl';
import { MAP_STYLES } from '@/config/map';
import { COUNTRIES } from '@/config/countries';
import { sourceById } from '@/config/sources';
import { boundsPolygon, differenceFromAveragePrice, FAR_FROM_AVERAGE_PCT, listingFeatures, mapExtent, NEAR_AVERAGE_PCT, PRICE_BANDS, searchAreaBounds, type PriceBand } from '@/domain/map/listingMap';
import type { BoundingBox, CountryCode } from '@/domain/models/geo';
import type { AggregatedProperty, FeedStatistics, SourceQuery } from '@/domain/sources/models';
import { useListingPositions } from '@/hooks/useListingPositions';
import { useTheme } from '@/hooks/useTheme';
import { usePreference } from '@/hooks/useWorkspace';
import { GEOCODER_ATTRIBUTION } from '@/integrations/geocoding/nominatim';
import { formatBathrooms, formatCurrency, formatNumber, formatPercent, formatPriceShort, formatStreetAddress } from '@/i18n/format';
import { AMENITIES, BAND_COLORS, DEFAULT_MAP_LAYERS, installBaseLayers, installPillImages, installSources, MAP_LAYERS, setLayerVisible, setSelectedListing, SOURCES, type MapLayerId, type MapTheme } from './layers';
import { Map, NavigationControl, Popup } from './maplibre';

/** Who selected a listing: the map (no camera move) or the list (the map pans to it). */
export interface MapSelection {
  key: string;
  origin: 'map' | 'list';
}

interface Props {
  query: SourceQuery;
  /** The feed's visible properties: filtered and sorted, every page. */
  properties: AggregatedProperty[];
  /** The feed's statistics for the selected kind (the cards' "area average"). */
  statistics: FeedStatistics;
  selection: MapSelection | null;
  onSelect: (selection: MapSelection | null) => void;
  onOpenDetails: (listingId: string) => void;
  /** Shows the selected listing's card in the list. */
  onShowInList: (key: string) => void;
}

const INTERACTIVE = ['listings-pills', 'listing-selected', 'listings-clusters'];
const KNOWN_LAYERS = new Set<string>(MAP_LAYERS.map((layer) => layer.id));
const FIT_PADDING = 48;

const BAND_LABELS: Record<PriceBand, string> = {
  'far-below': `${FAR_FROM_AVERAGE_PCT}%+ below`,
  below: `${NEAR_AVERAGE_PCT}–${FAR_FROM_AVERAGE_PCT}% below`,
  near: `Within ${NEAR_AVERAGE_PCT}%`,
  above: `${NEAR_AVERAGE_PCT}–${FAR_FROM_AVERAGE_PCT}% above`,
  'far-above': `${FAR_FROM_AVERAGE_PCT}%+ above`,
  unknown: 'No price',
};

const toLngLatBounds = (box: BoundingBox): [[number, number], [number, number]] => [[box.west, box.south], [box.east, box.north]];

export default function ListingsMap({ query, properties, statistics, selection, onSelect, onOpenDetails, onShowInList }: Props) {
  const country = query.countryCode;
  const { theme } = useTheme();
  const positions = useListingPositions();
  const [storedLayers, setStoredLayers] = usePreference('mapLayers', DEFAULT_MAP_LAYERS);
  const enabled = useMemo(() => new Set(storedLayers.filter((id) => KNOWN_LAYERS.has(id)) as MapLayerId[]), [storedLayers]);
  const [layersOpen, setLayersOpen] = useState(false);
  const [webgl] = useState(supportsWebGL);
  const [mapError, setMapError] = useState<string | null>(webgl ? null : 'this browser has WebGL turned off');

  const { version } = positions.progress;
  const features = useMemo(
    () => listingFeatures(properties, { positionOf: positions.positionOf, statistics, formatPrice: (price) => formatPriceShort(price, country) }),
    // `version` changes when a geocoded position is added.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [properties, statistics, country, positions.positionOf, version],
  );
  const area = useMemo(() => searchAreaBounds(query), [query]);
  const areaData = useMemo(() => ({ type: 'FeatureCollection' as const, features: area ? [boundsPolygon(area)] : [] }), [area]);
  const extent = useMemo(
    () => mapExtent(area, features.collection.features.map((f) => ({ lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] }))) ?? (query.center ? mapExtent(null, [query.center], 4) : null),
    [area, features, query.center],
  );
  const { locatable: findLocatable, cancel } = positions;
  const locatable = useMemo(() => findLocatable(features.unplaced), [findLocatable, features.unplaced]);

  const container = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  // The latest values, for MapLibre's callbacks (set in effects, read by handlers).
  const latest = useRef({ features: features.collection, areaData, enabled, theme: theme as MapTheme, selectedKey: selection?.key ?? null, extent, onSelect });
  const userMoved = useRef(false);
  // Listing tooltips read the current properties.
  const propertiesRef = useRef(new globalThis.Map<string, AggregatedProperty>());
  useEffect(() => {
    propertiesRef.current = new globalThis.Map(properties.map((p) => [p.key, p]));
  }, [properties]);
  useEffect(() => {
    latest.current = { features: features.collection, areaData, enabled, theme, selectedKey: selection?.key ?? null, extent, onSelect };
  });

  const fit = useCallback((animate: boolean) => {
    const map = mapRef.current, box = latest.current.extent;
    if (!map || !box) return;
    map.fitBounds(toLngLatBounds(box), { padding: FIT_PADDING, maxZoom: 16, duration: animate ? 500 : 0 });
  }, []);

  // Create the map once; the style follows the theme.
  useEffect(() => {
    if (!container.current || !webgl) return;
    const start = latest.current.extent;
    const map: MapLibreMap = new Map({
      container: container.current,
      style: MAP_STYLES[latest.current.theme],
      ...(start ? { bounds: toLngLatBounds(start), fitBoundsOptions: { padding: FIT_PADDING, maxZoom: 16 } } : { center: [-96, 45], zoom: 3 }),
      attributionControl: { compact: true },
      cooperativeGestures: true,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
    });
    mapRef.current = map;
    map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
    map.touchZoomRotate.disableRotation();

    const install = () => {
      const { features: data, areaData: area, theme: mapTheme, enabled: layers, selectedKey } = latest.current;
      installSources(map, { listings: data, area });
      installPillImages(map, mapTheme);
      installBaseLayers(map, mapTheme);
      for (const layer of MAP_LAYERS) setLayerVisible(map, layer, layers.has(layer.id), mapTheme);
      setSelectedListing(map, selectedKey);
    };
    map.on('style.load', install);
    // OpenFreeMap's styles name a few pattern images (e.g. "wood-pattern") that their sprite lacks;
    // a transparent stand-in leaves those areas unpatterned instead of warning on every tile.
    map.on('styleimagemissing', ({ id }) => {
      if (!map.hasImage(id)) map.addImage(id, { width: 1, height: 1, data: new Uint8Array(4) });
    });
    map.on('error', (event) => {
      // Tiles that fail to load are retried by MapLibre; a style that never loads is shown.
      if (!map.isStyleLoaded()) setMapError(event.error?.message ?? 'The base map could not be loaded.');
    });
    map.on('movestart', (event) => {
      if ((event as { originalEvent?: unknown }).originalEvent) userMoved.current = true;
    });

    const hover = new Popup({ closeButton: false, closeOnClick: false, offset: 14, className: 'map-hover' });
    const keyOf = (feature: MapGeoJSONFeature | undefined) => (feature?.properties?.key as string | undefined) ?? null;
    map.on('click', async (event) => {
      const [feature] = map.queryRenderedFeatures(event.point, { layers: INTERACTIVE.filter((id) => map.getLayer(id)) });
      if (!feature) { latest.current.onSelect(null); return; }
      if (feature.layer.id === 'listings-clusters') {
        const source = map.getSource<GeoJSONSource>(SOURCES.listings);
        const zoom = await source?.getClusterExpansionZoom(feature.properties.cluster_id as number).catch(() => null);
        if (zoom != null && feature.geometry.type === 'Point') map.easeTo({ center: feature.geometry.coordinates as [number, number], zoom: zoom + 0.5 });
        return;
      }
      const key = keyOf(feature);
      if (key) latest.current.onSelect({ key, origin: 'map' });
    });
    for (const id of INTERACTIVE) {
      map.on('mouseenter', id, () => { map.getCanvas().style.cursor = 'pointer'; });
      map.on('mouseleave', id, () => { map.getCanvas().style.cursor = ''; hover.remove(); });
    }
    map.on('mousemove', 'listings-pills', (event) => {
      const feature = event.features?.[0];
      const key = keyOf(feature);
      const property = key ? propertiesRef.current.get(key) : undefined;
      if (!property || feature?.geometry.type !== 'Point') return;
      const { listing } = property;
      hover.setLngLat(feature.geometry.coordinates as [number, number])
        .setText([formatStreetAddress(listing.address), listing.bedrooms == null ? null : `${listing.bedrooms} bd`, listing.bathrooms == null ? null : `${formatBathrooms(listing.bathrooms)} ba`].filter(Boolean).join(' · '))
        .addTo(map);
    });

    return () => {
      hover.remove();
      map.remove();
      mapRef.current = null;
    };
  }, [webgl]);

  // A theme change swaps the base style; `style.load` installs everything again.
  const styleTheme = useRef(theme);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || styleTheme.current === theme) return;
    styleTheme.current = theme;
    map.setStyle(MAP_STYLES[theme], { diff: false });
  }, [theme]);

  // New listings, filters or positions: update both views of the one FeatureCollection.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    for (const id of [SOURCES.listings, SOURCES.points]) map.getSource<GeoJSONSource>(id)?.setData(features.collection);
  }, [features]);

  // Frame the search and its listings until the person moves the map themselves.
  useEffect(() => {
    if (!userMoved.current) fit(true);
  }, [extent, fit]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;
    for (const layer of MAP_LAYERS) setLayerVisible(map, layer, enabled.has(layer.id), theme);
  }, [enabled, theme]);

  // Selection: highlight the marker; a selection from the list brings the map and the marker into view.
  const selected = selection ? properties.find((p) => p.key === selection.key) ?? null : null;
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (map.isStyleLoaded()) setSelectedListing(map, selection?.key ?? null);
    if (selection?.origin !== 'list') return;
    const feature = features.collection.features.find((f) => f.properties.key === selection.key);
    card.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    if (feature) {
      userMoved.current = true;
      map.easeTo({ center: feature.geometry.coordinates as [number, number], zoom: Math.max(map.getZoom(), 15), duration: 600 });
    }
  }, [selection, features]);

  // Leaving the location stops a running lookup.
  useEffect(() => cancel, [cancel]);

  const toggleLayer = (id: MapLayerId) => {
    const next = new Set(enabled);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setStoredLayers([...next]);
  };

  const mapped = features.collection.features.length;
  const { progress } = positions;
  const selectedOnMap = selected ? features.collection.features.some((f) => f.properties.key === selected.key) : false;

  return (
    // scroll-mt clears the sticky location header when a card's "Show on map" scrolls up to the map.
    <div ref={card} className="card scroll-mt-32 overflow-hidden">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-3 py-2">
        <p className="tabular text-[12.5px] text-ink-2" aria-live="polite">
          {formatNumber(mapped, country)} of {formatNumber(properties.length, country)} listings on the map
          {features.unplaced.length > 0 && <span className="text-ink-3"> · {formatNumber(features.unplaced.length, country)} without a position</span>}
        </p>
        {progress.running ? (
          <span className="flex items-center gap-2 text-[12px] text-ink-3">
            Locating {formatNumber(progress.done + 1, country)} of {formatNumber(progress.total, country)}…
            <button type="button" className="btn h-7 px-2 text-[12px]" onClick={positions.cancel}>Stop</button>
          </span>
        ) : locatable.length > 0 ? (
          <button type="button" className="btn h-7 px-2 text-[12px]" title={`Looks up the addresses with OpenStreetMap Nominatim, one per second. Positions are remembered.`}
            onClick={() => void positions.locate(features.unplaced, { near: query.center })}>
            <LocateFixed className="size-3.5" aria-hidden /> Locate {formatNumber(locatable.length, country)} by address
          </button>
        ) : null}
        {!progress.running && progress.total > 0 && (
          <span className="text-[12px] text-ink-3">
            {progress.error ?? `${formatNumber(progress.located, country)} located${progress.notFound ? `, ${formatNumber(progress.notFound, country)} not found` : ''}`}
          </span>
        )}
        <div className="ml-auto flex items-center gap-1.5">
          <button type="button" className="btn h-7 px-2 text-[12px]" onClick={() => { userMoved.current = false; fit(true); }} disabled={!extent}>
            <Crosshair className="size-3.5" aria-hidden /> Fit to results
          </button>
          <div className="relative">
            <button type="button" className="btn h-7 px-2 text-[12px]" aria-expanded={layersOpen} aria-controls="map-layers" onClick={() => setLayersOpen((open) => !open)}>
              <Layers className="size-3.5" aria-hidden /> Layers
            </button>
            {layersOpen && <LayersMenu enabled={enabled} onToggle={toggleLayer} onClose={() => setLayersOpen(false)} />}
          </div>
        </div>
      </div>

      <div className="relative h-[300px] sm:h-[380px]">
        {/* Sized with h-full/w-full: MapLibre's stylesheet sets position: relative on the map element. */}
        <div ref={container} className="h-full w-full" role="region" aria-label={`Map of the listings in ${query.label}`} />
        {mapError && (
          <div className="absolute inset-0 flex items-center justify-center bg-surface-2 p-6 text-center text-[13px] text-ink-2">
            The map could not be shown: {mapError}. The listings below are unaffected.
          </div>
        )}
        {selected && <SelectedListing property={selected} country={country} statistics={statistics} onMap={selectedOnMap} onClose={() => onSelect(null)} onOpenDetails={onOpenDetails} onShowInList={onShowInList} />}
      </div>

      <MapLegend theme={theme} enabled={enabled} country={country} statistics={statistics} geocoded={progress.located > 0} />
    </div>
  );
}

function supportsWebGL(): boolean {
  try {
    return Boolean(document.createElement('canvas').getContext('webgl2') ?? document.createElement('canvas').getContext('webgl'));
  } catch {
    return false;
  }
}

function LayersMenu({ enabled, onToggle, onClose }: { enabled: Set<MapLayerId>; onToggle: (id: MapLayerId) => void; onClose: () => void }) {
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    const onPointer = (event: PointerEvent) => !menu.current?.parentElement?.contains(event.target as Node) && onClose();
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onPointer); };
  }, [onClose]);
  return (
    <div ref={menu} id="map-layers" className="absolute top-full right-0 z-20 mt-1 w-[320px] max-w-[calc(100vw-2rem)] rounded-lg border border-line bg-surface p-2 shadow-lg">
      <fieldset>
        <legend className="label px-2 pt-1">Map layers</legend>
        {MAP_LAYERS.map((layer) => {
          const available = layer.availability.available;
          return (
            <label key={layer.id} className={`flex gap-2.5 rounded-md px-2 py-2 ${available ? 'cursor-pointer hover:bg-surface-2' : 'opacity-70'}`}>
              <input type="checkbox" className="mt-0.5 accent-(--accent)" checked={available && enabled.has(layer.id)} disabled={!available} onChange={() => onToggle(layer.id)} />
              <span className="min-w-0">
                <span className="flex flex-wrap items-center gap-x-1.5 text-[13px] font-medium text-ink">
                  {layer.label}
                  {!available && <span className="rounded bg-surface-3 px-1.5 py-px text-[10.5px] font-semibold whitespace-nowrap text-ink-3">Not available</span>}
                </span>
                <span className="block text-[12px] leading-snug text-ink-3">{layer.availability.available ? `${layer.description} ${layer.availability.note}` : layer.availability.reason}</span>
              </span>
            </label>
          );
        })}
      </fieldset>
    </div>
  );
}

function MapLegend({ theme, enabled, country, statistics, geocoded }: { theme: MapTheme; enabled: Set<MapLayerId>; country: CountryCode; statistics: FeedStatistics; geocoded: boolean }) {
  const swatch = 'inline-block size-2.5 shrink-0 rounded-full ring-1 ring-line-strong';
  return (
    <div className="space-y-1.5 border-t border-line px-3 py-2 text-[11.5px] text-ink-3">
      {enabled.has('listings') && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-medium text-ink-2">
            Asking price vs. area average{statistics.averagePrice != null && ` (${formatCurrency(statistics.averagePrice, country)})`}
          </span>
          {PRICE_BANDS.map((band) => (
            <span key={band} className="flex items-center gap-1.5">
              <span className={swatch} style={{ background: BAND_COLORS[theme][band].fill }} aria-hidden />
              {BAND_LABELS[band]}
            </span>
          ))}
        </div>
      )}
      {enabled.has('amenities') && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-medium text-ink-2">Amenities (zoom in)</span>
          {AMENITIES.map((amenity) => (
            <span key={amenity.id} className="flex items-center gap-1.5">
              <span className={swatch} style={{ background: amenity.color[theme] }} aria-hidden />
              {amenity.label}
            </span>
          ))}
        </div>
      )}
      <p>The area average is context, not a valuation. {geocoded && GEOCODER_ATTRIBUTION}</p>
    </div>
  );
}

interface SelectedProps {
  property: AggregatedProperty;
  country: CountryCode;
  statistics: FeedStatistics;
  onMap: boolean;
  onClose: () => void;
  onOpenDetails: (listingId: string) => void;
  onShowInList: (key: string) => void;
}

/** The selected listing's summary and original listing links, over the map. */
function SelectedListing({ property, country, statistics, onMap, onClose, onOpenDetails, onShowInList }: SelectedProps) {
  const { listing, sources } = property;
  const difference = differenceFromAveragePrice(listing.askingPrice, statistics);
  const facts = [
    listing.bedrooms == null ? null : `${listing.bedrooms} bd`,
    listing.bathrooms == null ? null : `${formatBathrooms(listing.bathrooms)} ba`,
    listing.interiorAreaSqft == null ? null : `${formatNumber(listing.interiorAreaSqft, country)} sq ft`,
    listing.propertyType == null ? null : COUNTRIES[country].propertyTypeLabels[listing.propertyType],
  ].filter(Boolean);
  return (
    <section aria-label="Selected listing" className="absolute bottom-2 left-2 z-10 flex w-[min(380px,calc(100%-1rem))] gap-3 rounded-lg border border-line bg-surface p-2.5 shadow-lg">
      <div className="flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-md bg-surface-2 text-ink-3">
        {listing.photos?.[0] ? <img src={listing.photos[0]} alt="" className="h-full w-full object-cover" /> : <House className="size-6" aria-hidden />}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-2">
          <p className="tabular min-w-0 flex-1 text-[15px] leading-tight font-semibold text-ink">
            {listing.askingPrice == null ? 'Price unavailable' : formatCurrency(listing.askingPrice, country)} <span className="text-[11px] font-medium text-ink-3">{listing.currency}</span>
          </p>
          <button type="button" className="icon-btn -mt-1 -mr-1 size-7" aria-label="Close selected listing" onClick={onClose}><X className="size-4" aria-hidden /></button>
        </div>
        <p className="truncate text-[12.5px] font-medium text-ink-2">{formatStreetAddress(listing.address)}</p>
        <p className="tabular truncate text-[11.5px] text-ink-3">{facts.join(' · ') || 'Details not published in the search results'}</p>
        {difference != null && (
          <p className="tabular text-[11.5px] text-ink-3">
            {formatPercent(Math.abs(difference), country, { fractionDigits: 0 })} {difference < 0 ? 'below' : 'above'} the area’s average asking price
          </p>
        )}
        {!onMap && <p className="text-[11.5px] text-ink-3">This listing has no position, so it is not on the map.</p>}
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px]">
          {sources.map((s) => (
            <a key={s.sourceId} className="inline-flex items-center gap-1 font-medium text-accent hover:underline" href={s.listingUrl} target="_blank" rel="noreferrer noopener">
              {sourceById(s.sourceId)?.name ?? s.sourceId} <ExternalLink className="size-3" aria-hidden />
            </a>
          ))}
          <button type="button" className="font-medium text-ink-2 hover:text-ink hover:underline" onClick={() => onOpenDetails(listing.id)}>Details</button>
          <button type="button" className="font-medium text-ink-2 hover:text-ink hover:underline" onClick={() => onShowInList(property.key)}>Show in list</button>
        </div>
      </div>
    </section>
  );
}
