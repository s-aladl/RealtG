/**
 * MapLibre GL JS, set up for an extension page. MapLibre finds its worker next to its own module
 * only on http(s) pages, so the worker is shipped as a file of the extension and named here. It
 * loads from the extension's own origin, which the Manifest V3 policy (`script-src 'self'`) allows;
 * no blob: or eval is needed. Only the lazily loaded map imports this module.
 */
import { setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';

setWorkerUrl(new URL(workerUrl, window.location.href).href);

export { GeoJSONSource, Map, NavigationControl, Popup } from 'maplibre-gl';
