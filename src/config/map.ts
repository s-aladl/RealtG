/**
 * The base map: OpenFreeMap's hosted vector tiles (OpenStreetMap data in the OpenMapTiles schema),
 * free and without an API key, covering Canada and the United States. Styles load over HTTPS like
 * any other web resource; the extension needs no host permission for them. The tiles' own layers
 * (`BASEMAP_SOURCE`) also supply the amenities drawn on top.
 */
export const MAP_STYLES = {
  light: 'https://tiles.openfreemap.org/styles/positron',
  dark: 'https://tiles.openfreemap.org/styles/dark',
} as const;

/** The vector source both OpenFreeMap styles name. */
export const BASEMAP_SOURCE = 'openmaptiles';

