import { useEffect, useRef } from 'react';
import { useMap } from 'react-leaflet';
import type { Map as GlMap, StyleSpecification } from 'maplibre-gl';
import type { Layer } from 'leaflet';
// MapLibre finds its worker next to its own file, which bundling moves: Vite builds the worker and says where.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';

/**
 * Amazon Location Service's vector map, drawn by MapLibre inside the Leaflet
 * map, so every layer on top (fog, wind, pins) stays as it is.
 *
 * VITE_MAP_KEY is an Amazon Location API key limited to map tiles and to this
 * app's own addresses. Without one, MapView falls back to raster tiles.
 */
export const MAP_KEY: string | undefined = import.meta.env.VITE_MAP_KEY || undefined;
const REGION = 'us-east-1';

const ATTRIBUTION =
  '&copy; <a href="https://docs.aws.amazon.com/location/latest/developerguide/data-attribution.html">AWS</a>, <a href="https://legal.here.com/en-gb/terms/general-content-supplier-terms-and-notices">HERE</a>';

export type AwsStyle = 'Monochrome' | 'Standard';

const styleUrl = (style: AwsStyle, dark: boolean) =>
  `https://maps.geo.${REGION}.amazonaws.com/v2/styles/${style}/descriptor?key=${MAP_KEY}&color-scheme=${dark ? 'Dark' : 'Light'}`;

// Style descriptors, fetched once each. Light and dark share their layers, so
// switching between them is a change of colours that MapLibre can fade.
const styles = new Map<string, Promise<StyleSpecification>>();
function loadStyle(style: AwsStyle, dark: boolean) {
  const url = styleUrl(style, dark);
  if (!styles.has(url)) {
    styles.set(
      url,
      fetch(url).then((r) => {
        if (!r.ok) throw new Error(`map style ${r.status}`);
        return r.json() as Promise<StyleSpecification>;
      }),
    );
  }
  return styles.get(url)!.then((s) => ({ ...boostLabels(s, LABELS_EARLIER), transition: { duration: 900, delay: 0 } }));
}

/**
 * How many zoom levels earlier names show than the style's own choice. Out of
 * the box, neighbourhoods, landmarks and road names only appear from zoom 12 to
 * 13, closer in than our city maps open; MapLibre still keeps labels from
 * overlapping, so the map gets fuller, not cluttered.
 */
const LABELS_EARLIER = 1.5;

type Expr = unknown;
/** Moves every zoom step in a filter (["step", ["zoom"], a, z1, b, z2, c…]) earlier by `by`. */
function earlierSteps(e: Expr, by: number): Expr {
  if (!Array.isArray(e)) return e;
  const isZoomStep = e[0] === 'step' && Array.isArray(e[1]) && e[1][0] === 'zoom';
  return e.map((x, i) => (isZoomStep && i >= 3 && i % 2 === 1 && typeof x === 'number' ? Math.max(0, x - by) : earlierSteps(x, by)));
}

function boostLabels(style: StyleSpecification, by: number): StyleSpecification {
  return {
    ...style,
    layers: style.layers.map((l) => {
      if (l.type !== 'symbol') return l;
      const out = { ...l, filter: l.filter && (earlierSteps(l.filter, by) as typeof l.filter) };
      // Only the start moves: names stay as far in as before (a brief overlap where one hands over to another is hidden by collision).
      if (l.minzoom !== undefined) out.minzoom = Math.max(0, l.minzoom - by);
      return out;
    }),
  };
}

/** A place drawn on top by Leaflet that the map should keep its own names off, and may name itself. */
export interface Mark {
  lat: number;
  lon: number;
  /** Radius of the dot drawn over it, px. */
  r: number;
  /** Printed beside the dot by the map, in its own type and with its own collision rules. */
  name?: string;
}

const CLEAR = 'sb-clear';
const MARKS = 'sb-marks';

/** Our places as a layer of the map itself: a clear patch the map's labels avoid, and a name beside it. */
function paintMarks(gl: GlMap, marks: Mark[], dark: boolean) {
  if (!gl.isStyleLoaded()) return;
  if (!gl.hasImage(CLEAR)) gl.addImage(CLEAR, { width: 32, height: 32, data: new Uint8Array(32 * 32 * 4) });
  const data = {
    type: 'FeatureCollection' as const,
    features: marks.map((m) => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [m.lon, m.lat] },
      properties: { name: m.name ?? '', size: (m.r * 2 + 8) / 32, offset: (m.r + 6) / 13 },
    })),
  };
  const src = gl.getSource(MARKS) as { setData?: (d: unknown) => void } | undefined;
  if (src?.setData) src.setData(data);
  else gl.addSource(MARKS, { type: 'geojson', data });
  if (!gl.getLayer(MARKS)) {
    gl.addLayer({
      id: MARKS,
      type: 'symbol',
      source: MARKS,
      layout: {
        'icon-image': CLEAR,
        'icon-size': ['get', 'size'],
        // Always placed, and the map's own labels give way to it.
        'icon-allow-overlap': true,
        'icon-ignore-placement': false,
        'text-field': ['get', 'name'],
        'text-font': ['Amazon Ember Bold,Noto Sans Bold'],
        'text-size': 13,
        'text-anchor': 'left',
        'text-offset': ['interpolate', ['linear'], ['get', 'offset'], 0, ['literal', [0, 0]], 4, ['literal', [4, 0]]],
        'text-optional': true,
        'text-allow-overlap': false,
        'symbol-sort-key': 0,
      },
      paint: {
        'text-color': dark ? '#e6eef8' : '#0f2140',
        'text-halo-color': dark ? 'rgba(20,26,38,0.92)' : 'rgba(255,255,255,0.95)',
        'text-halo-width': 1.6,
      },
    });
  }
}

export function AwsBaseMap({ style, dark = false, onFail, marks = [] }: { style: AwsStyle; dark?: boolean; onFail: () => void; marks?: Mark[] }) {
  const map = useMap();
  const gl = useRef<GlMap | null>(null);
  const marksRef = useRef(marks);
  marksRef.current = marks;
  const darkRef = useRef(dark);
  darkRef.current = dark;
  const shown = useRef<string | null>(null);
  const want = `${style}/${dark}`;
  const wantRef = useRef(want);
  wantRef.current = want;

  useEffect(() => {
    let layer: Layer | null = null;
    let live = true;
    (async () => {
      try {
        const [L, maplibre, , first] = await Promise.all([import('leaflet'), import('maplibre-gl'), import('@maplibre/maplibre-gl-leaflet'), loadStyle(style, dark), import('maplibre-gl/dist/maplibre-gl.css')]);
        maplibre.setWorkerUrl(workerUrl);
        if (!live) return;
        const make = (L.default ?? L) as unknown as { maplibreGL: (o: object) => Layer & { getMaplibreMap: () => GlMap } };
        // The plugin hands Leaflet's corner this credit line, and draws no control of its own.
        const gLayer = make.maplibreGL({ style: first, interactive: false, attributionControl: { customAttribution: ATTRIBUTION }, pane: 'tilePane' });
        gLayer.addTo(map);
        layer = gLayer;
        gl.current = gLayer.getMaplibreMap();
        shown.current = `${style}/${dark}`;
        // A new style (light to dark) drops layers it doesn't know: put ours back each time.
        const g = gl.current;
        g.on('styledata', () => {
          if (!g.getLayer(MARKS)) paintMarks(g, marksRef.current, darkRef.current);
        });
        g.on('load', () => paintMarks(g, marksRef.current, darkRef.current));
        gl.current.on('error', (e) => {
          // A tile refused (say, the key's address list doesn't cover this site): use the raster map instead.
          const status = (e.error as { status?: number } | undefined)?.status;
          if (status === 401 || status === 403) onFail();
        });
      } catch {
        if (live) onFail();
      }
    })();
    return () => {
      live = false;
      if (layer) map.removeLayer(layer);
      gl.current = null;
      shown.current = null;
    };
    // The layer is made once; colour changes go through setStyle below.
  }, [map]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!gl.current || shown.current === want) return;
    loadStyle(style, dark).then((s) => {
      // Only the latest request wins, however the fetches finish.
      if (!gl.current || wantRef.current !== `${style}/${dark}`) return;
      gl.current.setStyle(s, { diff: true });
      shown.current = `${style}/${dark}`;
    }, onFail);
  }, [want]); // eslint-disable-line react-hooks/exhaustive-deps

  const marksKey = JSON.stringify(marks);
  useEffect(() => {
    if (gl.current) paintMarks(gl.current, marks, dark);
  }, [marksKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const g = gl.current;
    if (!g?.getLayer(MARKS)) return;
    g.setPaintProperty(MARKS, 'text-color', dark ? '#e6eef8' : '#0f2140');
    g.setPaintProperty(MARKS, 'text-halo-color', dark ? 'rgba(20,26,38,0.92)' : 'rgba(255,255,255,0.95)');
  }, [dark]);

  return null;
}
