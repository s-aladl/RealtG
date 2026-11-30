/**
 * The map's layers. Each entry in `MAP_LAYERS` is one toggle in the layers menu; it says whether
 * the data behind it exists, and installs its MapLibre sources and layers the first time it is
 * turned on (and again after a theme change replaces the style). Nothing is drawn from invented data.
 *
 * Data comes from three places only: the unified listing feed (`listings`, `listing-points`, one
 * FeatureCollection), the searched square (`search-area`), and the base map's own OpenStreetMap
 * tiles (`BASEMAP_SOURCE`: amenities).
 */
import type { ExpressionSpecification, GeoJSONSourceSpecification, Map as MapLibreMap } from 'maplibre-gl';
import { BASEMAP_SOURCE } from '@/config/map';
import { PRICE_BANDS, type PriceBand } from '@/domain/map/listingMap';

export type MapTheme = 'light' | 'dark';
export type MapLayerId = 'listings' | 'amenities';

export const SOURCES = { listings: 'listings', points: 'listing-points', area: 'search-area' } as const;

/** Diverging blue (below average) ↔ red (above), grey near the average; validated for both map styles. */
export const BAND_COLORS: Record<MapTheme, Record<PriceBand, { fill: string; text: string }>> = {
  light: {
    'far-below': { fill: '#1757ac', text: '#ffffff' },
    below: { fill: '#6aabf1', text: '#10141c' },
    near: { fill: '#6b7280', text: '#ffffff' },
    above: { fill: '#f0898a', text: '#10141c' },
    'far-above': { fill: '#c42b2c', text: '#ffffff' },
    unknown: { fill: '#ffffff', text: '#4a5263' },
  },
  dark: {
    'far-below': { fill: '#257de0', text: '#0d1017' },
    below: { fill: '#9dc8f7', text: '#0d1017' },
    near: { fill: '#8891a3', text: '#0d1017' },
    above: { fill: '#f6a5a5', text: '#0d1017' },
    'far-above': { fill: '#e0393a', text: '#0d1017' },
    unknown: { fill: '#151922', text: '#b4bbc9' },
  },
};

const THEME = {
  light: { ring: '#ffffff', ink: '#10141c', inkSoft: '#4a5263', accent: '#2456c9', accentText: '#ffffff', halo: '#ffffff', areaLine: '#2456c9' },
  dark: { ring: '#0d1017', ink: '#eef0f4', inkSoft: '#b4bbc9', accent: '#6d9bf5', accentText: '#0d1017', halo: '#0d1017', areaLine: '#6d9bf5' },
} as const;

/** School, grocery and hospital colours (categorical, validated for both map styles). */
export const AMENITIES = [
  { id: 'school', label: 'Schools', filter: ['in', ['get', 'class'], ['literal', ['school', 'college']]], color: { light: '#f47230', dark: '#e76624' } },
  { id: 'grocery', label: 'Grocery stores', filter: ['all', ['==', ['get', 'class'], 'grocery'], ['in', ['get', 'subclass'], ['literal', ['supermarket', 'grocery', 'greengrocer', 'marketplace']]]], color: { light: '#00b894', dark: '#00a888' } },
  { id: 'hospital', label: 'Hospitals and clinics', filter: ['==', ['get', 'class'], 'hospital'], color: { light: '#6a4ce2', dark: '#9887ef' } },
] as const;

const FONT_BOLD = ['Noto Sans Bold'];
const FONT = ['Noto Sans Regular'];

export const pillImageId = (band: PriceBand | 'selected') => `listing-pill-${band}`;

/** Bottom to top. A layer is inserted below the first layer after it in this order that exists. */
const DRAW_ORDER = [
  'search-area-fill', 'search-area-line',
  'amenities-circles', 'amenities-names',
  'listings-clusters', 'listings-cluster-count', 'listings-pills',
  'listing-selected',
] as const;

type Availability = { available: true; note: string } | { available: false; reason: string };

export interface MapLayerDefinition {
  id: MapLayerId;
  label: string;
  description: string;
  availability: Availability;
  /** The MapLibre layers this toggle shows and hides. */
  layerIds: readonly (typeof DRAW_ORDER)[number][];
  install?: (map: MapLibreMap, theme: MapTheme) => void;
}

function addLayerInOrder(map: MapLibreMap, layer: Parameters<MapLibreMap['addLayer']>[0] & { id: (typeof DRAW_ORDER)[number] }) {
  if (map.getLayer(layer.id)) return;
  const after = DRAW_ORDER.slice(DRAW_ORDER.indexOf(layer.id) + 1).find((id) => map.getLayer(id));
  map.addLayer(layer, after);
}

const bandMatch = (theme: MapTheme, part: 'fill' | 'text'): ExpressionSpecification =>
  ['match', ['get', 'band'], ...PRICE_BANDS.flatMap((band) => [band, BAND_COLORS[theme][band][part]]), BAND_COLORS[theme].unknown[part]] as unknown as ExpressionSpecification;

export const MAP_LAYERS: readonly MapLayerDefinition[] = [
  {
    id: 'listings',
    label: 'Property listings',
    description: 'Asking prices, coloured against the area’s average asking price. Nearby listings group into clusters when zoomed out.',
    availability: { available: true, note: 'The listings below, with the same filters.' },
    layerIds: ['listings-clusters', 'listings-cluster-count', 'listings-pills'],
    install(map, theme) {
      const t = THEME[theme];
      addLayerInOrder(map, {
        id: 'listings-clusters', type: 'circle', source: SOURCES.listings, filter: ['has', 'point_count'],
        paint: {
          'circle-color': t.ink, 'circle-opacity': 0.88, 'circle-stroke-color': t.ring, 'circle-stroke-width': 2,
          'circle-radius': ['step', ['get', 'point_count'], 15, 10, 19, 50, 24],
        },
      });
      addLayerInOrder(map, {
        id: 'listings-cluster-count', type: 'symbol', source: SOURCES.listings, filter: ['has', 'point_count'],
        layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-font': FONT_BOLD, 'text-size': 12, 'text-allow-overlap': true },
        paint: { 'text-color': t.ring },
      });
      addLayerInOrder(map, {
        id: 'listings-pills', type: 'symbol', source: SOURCES.listings, filter: ['!', ['has', 'point_count']],
        layout: {
          'icon-image': ['concat', 'listing-pill-', ['get', 'band']], 'icon-text-fit': 'both', 'icon-text-fit-padding': [3, 7, 3, 7],
          'text-field': ['case', ['==', ['get', 'label'], ''], '—', ['get', 'label']], 'text-font': FONT_BOLD, 'text-size': 11.5,
          'icon-allow-overlap': true, 'text-allow-overlap': true, 'symbol-sort-key': ['-', 0, ['get', 'weight']],
        },
        paint: { 'text-color': bandMatch(theme, 'text') },
      });
    },
  },
  {
    id: 'amenities',
    label: 'Nearby amenities',
    description: 'Schools, grocery stores, and hospitals and clinics from OpenStreetMap; may be incomplete.',
    availability: { available: true, note: 'Shown at every zoom level the base map’s tiles include them.' },
    layerIds: ['amenities-circles', 'amenities-names'],
    install(map, theme) {
      const t = THEME[theme];
      const color = ['case', ...AMENITIES.flatMap((a) => [a.filter, a.color[theme]]), t.inkSoft] as unknown as ExpressionSpecification;
      const filter = ['any', ...AMENITIES.map((a) => a.filter)] as unknown as ExpressionSpecification;
      addLayerInOrder(map, {
        id: 'amenities-circles', type: 'circle', source: BASEMAP_SOURCE, 'source-layer': 'poi', filter,
        paint: { 'circle-color': color, 'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 3.5, 16, 7], 'circle-stroke-color': t.ring, 'circle-stroke-width': 1.5 },
      });
      addLayerInOrder(map, {
        id: 'amenities-names', type: 'symbol', source: BASEMAP_SOURCE, 'source-layer': 'poi', filter,
        layout: { 'text-field': ['coalesce', ['get', 'name:latin'], ['get', 'name']], 'text-font': FONT, 'text-size': 11, 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-max-width': 9, 'text-optional': true, 'text-allow-overlap': false },
        paint: { 'text-color': t.ink, 'text-halo-color': t.halo, 'text-halo-width': 1.5 },
      });
    },
  },
];

export const DEFAULT_MAP_LAYERS: MapLayerId[] = ['listings'];

/** The searched square and the selected listing: always drawn, not toggles. */
export function installBaseLayers(map: MapLibreMap, theme: MapTheme) {
  const t = THEME[theme];
  addLayerInOrder(map, { id: 'search-area-fill', type: 'fill', source: SOURCES.area, paint: { 'fill-color': t.areaLine, 'fill-opacity': 0.05 } });
  addLayerInOrder(map, { id: 'search-area-line', type: 'line', source: SOURCES.area, paint: { 'line-color': t.areaLine, 'line-width': 1.5, 'line-dasharray': [3, 2], 'line-opacity': 0.8 } });
  addLayerInOrder(map, {
    id: 'listing-selected', type: 'symbol', source: SOURCES.points, filter: ['==', ['get', 'key'], ''],
    layout: {
      'icon-image': pillImageId('selected'), 'icon-text-fit': 'both', 'icon-text-fit-padding': [4, 9, 4, 9],
      'text-field': ['case', ['==', ['get', 'label'], ''], '—', ['get', 'label']], 'text-font': FONT_BOLD, 'text-size': 13,
      'icon-allow-overlap': true, 'text-allow-overlap': true,
    },
    paint: { 'text-color': t.accentText },
  });
}

/** Sources for the listings (one FeatureCollection, clustered and not) and the searched square. */
export function installSources(map: MapLibreMap, data: { listings: GeoJSONSourceSpecification['data']; area: GeoJSONSourceSpecification['data'] }) {
  if (!map.getSource(SOURCES.listings)) map.addSource(SOURCES.listings, { type: 'geojson', data: data.listings, cluster: true, clusterRadius: 40, clusterMaxZoom: 14 });
  if (!map.getSource(SOURCES.points)) map.addSource(SOURCES.points, { type: 'geojson', data: data.listings });
  if (!map.getSource(SOURCES.area)) map.addSource(SOURCES.area, { type: 'geojson', data: data.area });
}

/** Rounded "pill" backgrounds for price labels, one per price band plus the selected listing. */
export function installPillImages(map: MapLibreMap, theme: MapTheme) {
  const t = THEME[theme];
  const pills: [string, string, string, number][] = [
    ...PRICE_BANDS.map((band): [string, string, string, number] => [pillImageId(band), BAND_COLORS[theme][band].fill, band === 'unknown' ? t.inkSoft : t.ring, 2]),
    [pillImageId('selected'), t.accent, t.ring, 3],
  ];
  for (const [id, fill, ring, ringWidth] of pills) {
    if (map.hasImage(id)) map.removeImage(id);
    map.addImage(id, pillImage(fill, ring, ringWidth), { pixelRatio: 2, stretchX: [[22, 26]], stretchY: [[20, 24]], content: [14, 10, 34, 34] });
  }
}

function pillImage(fill: string, ring: string, ringWidth: number): ImageData {
  const width = 48, height = 44, scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d')!;
  const inset = (ringWidth * scale) / 2;
  context.beginPath();
  context.roundRect(inset, inset, width - inset * 2, height - inset * 2, (height - inset * 2) / 2);
  context.fillStyle = fill;
  context.fill();
  context.lineWidth = ringWidth * scale;
  context.strokeStyle = ring;
  context.stroke();
  return context.getImageData(0, 0, width, height);
}

/** Shows or hides a toggle's layers, installing them the first time. */
export function setLayerVisible(map: MapLibreMap, layer: MapLayerDefinition, visible: boolean, theme: MapTheme) {
  if (!layer.availability.available) return;
  if (visible) layer.install?.(map, theme);
  for (const id of layer.layerIds) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
}

/** Highlights one listing (or none) above every other mark. */
export function setSelectedListing(map: MapLibreMap, key: string | null) {
  if (map.getLayer('listing-selected')) map.setFilter('listing-selected', ['==', ['get', 'key'], key ?? '']);
}
