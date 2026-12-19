import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Circle, CircleMarker, MapContainer, Marker, Pane, Polyline, Popup, TileLayer, Tooltip, ZoomControl, useMap, useMapEvents } from 'react-leaflet';
import { divIcon, latLngBounds, type DivIcon, type Map as LeafletMap } from 'leaflet';
import { WindLayer, type WindLayerProps } from './WindLayer';
import { FogLayer, type FogLayerProps } from './FogLayer';
import { FieldLayer, type FieldLayerProps } from './FieldLayer';
import { AwsBaseMap, MAP_KEY } from './AwsBaseMap';
import { SmoothZoom } from './SmoothZoom';
import { cx } from './ui';

export interface Pin {
  id: string;
  lat: number;
  lon: number;
  label: string;
  color: string;
  radius?: number;
  /** A soft halo, for things that need attention. */
  glow?: boolean;
  popup?: ReactNode;
  onClick?: () => void;
  /** Ringed, for the one that's chosen. */
  selected?: boolean;
  /** A name the map prints beside the pin; its own place names keep clear of the pin. */
  name?: string;
  /** May merge with its neighbours into a count bubble when zoomed out (unless glowing or chosen). */
  group?: boolean;
  /** Lower is better: a bubble takes the colour of its best member. */
  rank?: number;
}

export interface Ring {
  id: string;
  lat: number;
  lon: number;
  km: number;
  color: string;
  /** Written on the ring's top edge. */
  label?: string;
}

/** A dashed circle with its label sitting on the top of the line. */
function RingMark({ ring }: { ring: Ring }) {
  const icon = useMemo(
    () =>
      divIcon({
        className: 'ring-label',
        html: `<span style="color:${ring.color}">${ring.label ?? ''}</span>`,
        iconSize: [0, 0],
      }),
    [ring.color, ring.label],
  );
  return (
    <>
      <Circle
        center={[ring.lat, ring.lon]}
        radius={ring.km * 1000}
        interactive={false}
        pathOptions={{ color: ring.color, weight: 2, dashArray: '6 6', fillColor: ring.color, fillOpacity: 0.04, opacity: 0.85 }}
      />
      {ring.label && <Marker position={[ring.lat + ring.km / 111, ring.lon]} icon={icon} interactive={false} keyboard={false} />}
    </>
  );
}

export interface Line {
  id: string;
  points: [number, number][];
  color: string;
  weight?: number;
  dashed?: boolean;
  label?: string;
  /** Animated dashes running along the line, to show which way things move. */
  flow?: boolean;
}

/** Something that moves, like a train: a labelled tag that glides as its position changes. */
export interface Mover {
  id: string;
  lat: number;
  lon: number;
  label: string;
  color: string;
  /** Dimmed while waiting rather than moving. */
  idle?: boolean;
  title?: string;
  /**
   * Set on trains: the tag steps aside from stations and other trains when
   * they crowd it, placed in this order (lowest first, drawn on top). Without
   * it the tag sits right on its spot, as the air badges do on their ground.
   */
  rank?: number;
}

const icons = new Map<string, DivIcon>();
function moverIcon(m: Mover, [dx, dy]: Offset = [0, 0]) {
  const key = `${m.label}|${m.color}|${m.idle ? 1 : 0}|${dx}|${dy}`;
  let icon = icons.get(key);
  if (!icon) {
    const moved = dx || dy;
    icon = divIcon({
      className: '',
      iconSize: [0, 0],
      html:
        (moved ? leader(m.label, dx, dy) + `<span class="mover-at" style="--c:${m.color}"></span>` : '') +
        `<div class="mover${m.idle ? ' mover-idle' : ''}" style="--c:${m.color}${moved ? `;--dx:${dx}px;--dy:${dy}px` : ''}"><span class="mover-dot"></span>${m.label}</div>`,
    });
    icons.set(key, icon);
  }
  return icon;
}

/** A short line from a nudged tag back to its train's spot. */
function leader(label: string, dx: number, dy: number) {
  const { w, h } = tagSize(label);
  const x = Math.min(Math.max(0, dx - w / 2), dx + w / 2);
  const y = Math.min(Math.max(0, dy - h / 2), dy + h / 2);
  return `<span class="mover-leader" style="width:${Math.hypot(x, y).toFixed(1)}px;transform:rotate(${Math.atan2(y, x).toFixed(3)}rad)"></span>`;
}

type Offset = [number, number];
type Box = { x0: number; y0: number; x1: number; y1: number };
const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
/** A train tag's size in pixels, near enough: lamp, padding and tabular digits. */
const tagSize = (label: string) => ({ w: 26 + label.length * 7.4, h: 20 });

/**
 * Where each ranked tag goes, as an offset from its train: on the spot if
 * that's clear, else beside, above or below, whichever covers the least of
 * the stations and the tags already placed. A tag that's clear keeps its
 * side, so a gliding train doesn't flicker between spots.
 */
function placeTags(map: LeafletMap, movers: Mover[], pins: Pin[], last: Map<string, Offset>) {
  const z = map.getZoom();
  const boxes: Box[] = pins
    .filter((p) => !groupable(p))
    .map((p) => {
      const c = map.project([p.lat, p.lon], z);
      const r = (p.radius ?? 6) + 3;
      return { x0: c.x - r, y0: c.y - r, x1: c.x + r, y1: c.y + r };
    });
  const out = new Map<string, Offset>();
  for (const m of movers.filter((x) => x.rank !== undefined).sort((a, b) => a.rank! - b.rank!)) {
    const c = map.project([m.lat, m.lon], z);
    const { w, h } = tagSize(m.label);
    const gx = Math.round(w / 2 + 8);
    const gy = Math.round(h / 2 + 8);
    const box = ([dx, dy]: Offset): Box => ({ x0: c.x + dx - w / 2, y0: c.y + dy - h / 2, x1: c.x + dx + w / 2, y1: c.y + dy + h / 2 });
    const cost = (o: Offset) => boxes.reduce((n, b) => n + overlap(box(o), b), 0);
    const spots: Offset[] = [[0, 0], [gx, 0], [-gx, 0], [0, -gy], [0, gy], [gx, -gy], [-gx, -gy], [gx, gy], [-gx, gy]];
    const kept = last.get(m.id);
    let best: Offset = kept && cost(kept) === 0 ? kept : spots[0];
    if (cost(best) > 0) {
      let least = Infinity;
      for (const o of spots) {
        const n = cost(o);
        if (n < least) [best, least] = [o, n];
        if (n === 0) break;
      }
    }
    out.set(m.id, best);
    boxes.push(box(best));
  }
  return out;
}

/** Something drawn in a corner of the map, such as a colour key, riding above the phone sheet with the map's own credit. */
function Corner({ children }: { children: ReactNode }) {
  const map = useMap();
  const [box] = useState(() => {
    const el = document.createElement('div');
    el.className = 'leaflet-control';
    return el;
  });
  useEffect(() => {
    const corner = (map as unknown as { _controlCorners: Record<string, HTMLElement> })._controlCorners.bottomleft;
    corner.appendChild(box);
    return () => box.remove();
  }, [map, box]);
  return createPortal(children, box);
}

/** Train tags and air badges, re-placed when the zoom changes. */
function Movers({ movers, pins }: { movers: Mover[]; pins: Pin[] }) {
  const map = useMap();
  const [, setZoom] = useState(map.getZoom());
  useMapEvents({ zoomend: () => setZoom(map.getZoom()) });
  const last = useRef(new Map<string, Offset>());
  const placed = placeTags(map, movers, pins, last.current);
  last.current = placed;
  return (
    <>
      {movers.map((m) => (
        <Marker key={m.id} position={[m.lat, m.lon]} icon={moverIcon(m, placed.get(m.id))} zIndexOffset={1000 + (m.rank !== undefined ? 100 - m.rank : 0)} keyboard={false}>
          {m.title && (
            <Tooltip direction="top" offset={[0, -14]}>
              {m.title}
            </Tooltip>
          )}
        </Marker>
      ))}
    </>
  );
}

/**
 * The place being chosen: a pin you can drag, or move by tapping elsewhere.
 * It lifts while dragged and settles with a small bounce.
 */
// One icon for the life of the pin: swapping it mid-drag would drop the grab.
const pickIcon = divIcon({
  className: 'pick-pin-host',
  iconSize: [34, 44],
  iconAnchor: [17, 44],
  html: `<div class="pick-pin">
    <span class="pick-pin-shadow"></span>
    <svg class="pick-pin-body" width="34" height="44" viewBox="0 0 34 44" aria-hidden="true">
      <defs><linearGradient id="pp-g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4a8deb"/><stop offset="1" stop-color="#1b4fa3"/></linearGradient></defs>
      <path d="M17 43 C 17 43 3 26.5 3 16.5 A 14 14 0 0 1 31 16.5 C 31 26.5 17 43 17 43 Z" fill="url(#pp-g)" stroke="#ffffff" stroke-width="2.5"/>
      <circle cx="17" cy="16.5" r="5.5" fill="#ffffff"/>
    </svg>
  </div>`,
});

function PickPin({ at, onMove }: { at: { lat: number; lon: number }; onMove: (p: { lat: number; lon: number }) => void }) {
  const map = useMap();
  const first = useRef(true);
  // Keep a newly placed pin in view, gliding rather than jumping.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (!map.getBounds().pad(-0.15).contains([at.lat, at.lon])) map.panTo([at.lat, at.lon], { animate: true, duration: 0.4 });
  }, [at.lat, at.lon, map]);
  const pin = (e: { target: unknown }) => (e.target as { getElement: () => HTMLElement | undefined }).getElement()?.querySelector('.pick-pin');
  return (
    <Marker
      position={[at.lat, at.lon]}
      icon={pickIcon}
      draggable
      autoPan
      zIndexOffset={2000}
      keyboard
      title="Drag to adjust"
      eventHandlers={{
        dragstart: (e) => pin(e)?.classList.add('is-lifted'),
        dragend: (e) => {
          const el = pin(e);
          if (el) {
            el.classList.remove('is-lifted');
            // Replay the little landing bounce.
            el.classList.remove('is-dropped');
            void (el as HTMLElement).offsetWidth;
            el.classList.add('is-dropped');
          }
          const ll = (e.target as { getLatLng: () => { lat: number; lng: number } }).getLatLng();
          onMove({ lat: ll.lat, lon: ll.lng });
        },
      }}
    />
  );
}

function ClickCatcher({ onPick }: { onPick: (p: { lat: number; lon: number }) => void }) {
  useMapEvents({
    click: (e) => onPick({ lat: e.latlng.lat, lon: e.latlng.lng }),
  });
  return null;
}

/** Leaflet must be told when its box changes size (sheet drags, layout shifts). */
function AutoResize() {
  const map = useMap();
  useEffect(() => {
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(map.getContainer());
    return () => ro.disconnect();
  }, [map]);
  return null;
}

/** Zoom to show everything, again whenever the set of things changes. */
function FitTo({ points, padBottom, padTop }: { points: [number, number][]; padBottom: number; padTop: number }) {
  const map = useMap();
  const key = points.map((p) => p.join(',')).join('|');
  useEffect(() => {
    if (points.length === 0) return;
    if (points.length === 1) {
      map.setView(points[0], 12, { animate: false });
      return;
    }
    // On a short map, shrink the overlay padding rather than leave no room to fit into.
    const h = map.getSize().y;
    const squeeze = Math.min(1, Math.max(0, h - 120) / Math.max(1, padTop + padBottom));
    map.fitBounds(latLngBounds(points), {
      paddingTopLeft: [40, padTop * squeeze],
      paddingBottomRight: [40, padBottom * squeeze],
      maxZoom: 13,
      animate: false,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, map, padBottom, padTop]);
  return null;
}

/** Glide to a chosen place, keeping it clear of the panel that covers the bottom on phones. */
function FlyTo({ to, padBottom }: { to: [number, number]; padBottom: number }) {
  const map = useMap();
  useEffect(() => {
    const zoom = Math.max(map.getZoom(), 14);
    // Aim a little below the target so it sits in the visible part of the map.
    const target = map.unproject(map.project(to, zoom).add([0, padBottom / 2]), zoom);
    map.flyTo(target, zoom, { duration: 0.6 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [to[0], to[1], map]);
  return null;
}

/** Pins and lines, redrawn only when they change (movers update every frame). */
const groupable = (p: Pin) => !!p.group && !p.glow && !p.selected;

/** One pin: its halo or ring, then the dot itself. */
function PinMarker({ p }: { p: Pin }) {
  return (
    <>
      {p.glow && <CircleMarker center={[p.lat, p.lon]} radius={(p.radius ?? 8) * 2.4} interactive={false} pathOptions={{ stroke: false, fillColor: p.color, fillOpacity: 0.2 }} />}
      {p.selected && (
        <CircleMarker
          center={[p.lat, p.lon]}
          radius={(p.radius ?? 8) + 7}
          interactive={false}
          pathOptions={{
            color: '#1b4fa3',
            weight: 3,
            fill: false,
            className: 'pin-ring',
          }}
        />
      )}
      <CircleMarker
        center={[p.lat, p.lon]}
        radius={p.radius ?? 8}
        eventHandlers={p.onClick ? { click: p.onClick } : undefined}
        pathOptions={{
          color: '#fffdf8',
          weight: 2,
          fillColor: p.color,
          fillOpacity: 0.95,
        }}
      >
        {p.popup ? <Popup>{p.popup}</Popup> : <Tooltip>{p.label}</Tooltip>}
      </CircleMarker>
    </>
  );
}

const REACH = 56; // px: pins this close to a bubble's centre join it
const TOUCH = 50; // px: bubbles closer than this would overlap, so they merge
const UNGROUP_ZOOM = 15;

const bubbleIcons = new Map<string, DivIcon>();
function bubbleIcon(n: number, color: string) {
  const size = n < 10 ? 30 : n < 50 ? 36 : 42;
  const key = `${n}|${color}`;
  let icon = bubbleIcons.get(key);
  if (!icon) {
    icon = divIcon({
      className: '',
      iconSize: [size, size],
      iconAnchor: [size / 2, size / 2],
      html: `<div class="pin-bubble" style="--c:${color};width:${size}px;height:${size}px">${n}</div>`,
    });
    bubbleIcons.set(key, icon);
  }
  return icon;
}

/**
 * Groupable pins, merged into count bubbles where they'd pile up at this zoom.
 * A bubble opens by zooming in to its members.
 */
function GroupedPins({ pins }: { pins: Pin[] }) {
  const map = useMap();
  const [zoom, setZoom] = useState(() => map.getZoom());
  useMapEvents({ zoomend: () => setZoom(map.getZoom()) });
  const groups = useMemo(() => {
    const list = pins.filter(groupable);
    if (zoom >= UNGROUP_ZOOM) return list.map((p) => [p]);
    // Greedy: each pin joins the first group whose centre is near enough, else starts one.
    const groups: { x: number; y: number; members: Pin[] }[] = [];
    for (const p of list) {
      const pt = map.project([p.lat, p.lon], zoom);
      const g = groups.find((q) => Math.hypot(q.x - pt.x, q.y - pt.y) < REACH);
      if (g) {
        g.members.push(p);
        g.x += (pt.x - g.x) / g.members.length;
        g.y += (pt.y - g.y) / g.members.length;
      } else groups.push({ x: pt.x, y: pt.y, members: [p] });
    }
    // Centres drift as members join: fold together any bubbles that now touch.
    for (let merged = true; merged;) {
      merged = false;
      for (let i = 0; i < groups.length; i++) {
        for (let j = groups.length - 1; j > i; j--) {
          const a = groups[i];
          const b = groups[j];
          if (Math.hypot(a.x - b.x, a.y - b.y) < TOUCH) {
            const n = a.members.length + b.members.length;
            a.x = (a.x * a.members.length + b.x * b.members.length) / n;
            a.y = (a.y * a.members.length + b.y * b.members.length) / n;
            a.members.push(...b.members);
            groups.splice(j, 1);
            merged = true;
          }
        }
      }
    }
    return groups.map((g) => g.members);
  }, [pins, zoom, map]);

  return (
    <>
      {groups.map((g) => {
        if (g.length === 1) return <PinMarker key={g[0].id} p={g[0]} />;
        const lat = g.reduce((a, p) => a + p.lat, 0) / g.length;
        const lon = g.reduce((a, p) => a + p.lon, 0) / g.length;
        const best = g.reduce((a, p) => ((p.rank ?? 0) < (a.rank ?? 0) ? p : a));
        return (
          <Marker
            key={`g-${g[0].id}-${g.length}`}
            position={[lat, lon]}
            icon={bubbleIcon(g.length, best.color)}
            pane="bubbles"
            title={`${g.length} places here; zoom in`}
            eventHandlers={{
              click: () => {
                const b = latLngBounds(g.map((p) => [p.lat, p.lon] as [number, number]));
                // Members on one spot can't be fitted apart: step in instead.
                if (b.getNorthEast().equals(b.getSouthWest())) map.setView(b.getCenter(), Math.min(UNGROUP_ZOOM, map.getZoom() + 2));
                else
                  map.fitBounds(b, {
                    padding: [50, 50],
                    maxZoom: UNGROUP_ZOOM,
                  });
              },
            }}
          />
        );
      })}
    </>
  );
}

const StaticLayers = memo(function StaticLayers({ pins, lines }: { pins: Pin[]; lines: Line[] }) {
  return (
    <>
      {lines.flatMap((l) => [
        <Polyline
          key={l.id}
          positions={l.points}
          pathOptions={{
            color: l.color,
            weight: l.weight ?? 3,
            opacity: 0.85,
            dashArray: l.dashed ? '2 8' : undefined,
            lineCap: 'round',
            lineJoin: 'round',
          }}
        >
          {l.label && <Tooltip sticky>{l.label}</Tooltip>}
        </Polyline>,
        l.flow && (
          <Polyline
            key={`${l.id}-flow`}
            positions={l.points}
            interactive={false}
            pathOptions={{
              color: '#fffdf8',
              weight: Math.max(1.5, (l.weight ?? 3) - 1.5),
              opacity: 0.9,
              dashArray: '1 14',
              lineCap: 'round',
              className: 'line-flow',
            }}
          />
        ),
      ])}
      {pins
        .filter((p) => !groupable(p))
        .map((p) => (
          <PinMarker key={p.id} p={p} />
        ))}
    </>
  );
});

const NIGHT_INK: Record<string, string> = { '#0f2140': '#d4e2f4', '#5b6b7d': '#a9b8ca' };
const nightInk = (c: string) => NIGHT_INK[c.toLowerCase()] ?? c;

/** English labels everywhere (OpenStreetMap's own tiles label places in local scripts). */
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors; tiles &copy; Esri, HERE, Garmin, USGS';
/** A quiet light-grey map, for when the map is a backdrop to the data on it. */
const QUIET = {
  base: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}',
  labels: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
  attribution: 'Tiles &copy; Esri, HERE, Garmin, &copy; OpenStreetMap contributors',
};

export function MapView({
  pins,
  lines = [],
  picked,
  onPick,
  height = 320,
  fill,
  fit,
  padBottom = 40,
  padTop = 80,
  center = [28.6139, 77.209],
  zoom = 11,
  movers = [],
  wind,
  fog,
  focus,
  legend,
  tiles = 'street',
  wheel,
  dark = false,
  field,
  rings = [],
}: {
  /** A colour wash or glows under the pins. */
  field?: FieldLayerProps | null;
  /** Dashed circles a set distance around a place, labelled at the top. */
  rings?: Ring[];
  /** Night colours, where the map's own map supports them. */
  dark?: boolean;
  /** Street detail, or a quiet grey backdrop. */
  tiles?: 'street' | 'quiet';
  /** Zoom with the scroll wheel; off where the map sits inside a scrolling page. */
  wheel?: boolean;
  /** A key to the colours, in the bottom-left corner. */
  legend?: ReactNode;
  /** A place to glide to, such as the one just chosen. */
  focus?: [number, number] | null;
  pins: Pin[];
  lines?: Line[];
  movers?: Mover[];
  wind?: WindLayerProps | null;
  /** Haze around stations, as thick as the fog forecast at the moment shown. */
  fog?: FogLayerProps | null;
  picked?: { lat: number; lon: number } | null;
  onPick?: (p: { lat: number; lon: number }) => void;
  height?: number;
  /** Fill the parent instead of a fixed height. */
  fill?: boolean;
  /** Zoom to fit pins and lines. */
  fit?: boolean;
  /** Extra room at the bottom when fitting, for an overlapping sheet. */
  padBottom?: number;
  /** Room at the top when fitting, for overlays. */
  padTop?: number;
  center?: [number, number];
  zoom?: number;
}) {
  const [awsFailed, setAwsFailed] = useState(false);
  // On the night map, ink-coloured lines and dots turn light; colours that mean something stay.
  const night = dark && !!MAP_KEY && !awsFailed;
  const shownPins = useMemo(() => (night ? pins.map((p) => ({ ...p, color: nightInk(p.color) })) : pins), [pins, night]);
  // Named pins become part of the map: its labels move off them, and it prints their names.
  const marks = useMemo(() => pins.filter((p) => p.name).map((p) => ({ lat: p.lat, lon: p.lon, r: (p.radius ?? 8) + (p.glow ? 4 : 0), name: p.name })), [pins]);
  const shownLines = useMemo(() => (night ? lines.map((l) => ({ ...l, color: nightInk(l.color) })) : lines), [lines, night]);
  const start: [number, number] = pins[0] ? [pins[0].lat, pins[0].lon] : center;
  const all: [number, number][] = [...pins.map((p) => [p.lat, p.lon] as [number, number]), ...lines.flatMap((l) => l.points)];

  return (
    <MapContainer
      center={start}
      zoom={zoom}
      style={fill ? { height: '100%', width: '100%' } : { height, borderRadius: 14 }}
      className={cx(fill && 'map-fill')}
      // Wheel zoom is our own (SmoothZoom); pinch, double-tap, buttons and keys stay Leaflet's.
      scrollWheelZoom={false}
      zoomControl={false}
      // Any zoom, not just whole steps, so pinches and fits land where they end.
      zoomSnap={0}
      zoomDelta={1}
      minZoom={4}
      maxZoom={MAP_KEY && !awsFailed ? 19 : tiles === 'quiet' ? 16 : 18}
      bounceAtZoomLimits={false}
    >
      <ZoomControl position={fill ? 'bottomright' : 'topleft'} />
      {(wheel ?? !!fill) ? <SmoothZoom /> : <SmoothZoom cooperative />}
      {MAP_KEY && !awsFailed ? (
        <AwsBaseMap style="Standard" dark={dark} onFail={() => setAwsFailed(true)} marks={marks} />
      ) : tiles === 'quiet' ? (
        <>
          <TileLayer attribution={QUIET.attribution} url={QUIET.base} maxZoom={16} />
          <TileLayer url={QUIET.labels} maxZoom={16} />
        </>
      ) : (
        <TileLayer attribution={ATTRIBUTION} url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}" maxZoom={18} />
      )}
      <AutoResize />
      {fit && !focus && <FitTo points={all} padBottom={padBottom} padTop={padTop} />}
      {focus && <FlyTo to={focus} padBottom={padBottom} />}
      {onPick && <ClickCatcher onPick={onPick} />}
      {field && <FieldLayer {...field} />}
      {fog && <FogLayer {...fog} />}
      {rings.map((r) => (
        <RingMark key={r.id} ring={r} />
      ))}
      {wind && <WindLayer {...wind} />}
      {/* Bubbles sit under lines and dots, so a shelter asking for help is never hidden. */}
      <Pane name="bubbles" style={{ zIndex: 390 }}>
        <GroupedPins pins={shownPins} />
      </Pane>
      <StaticLayers pins={shownPins} lines={shownLines} />
      <Movers movers={movers} pins={shownPins} />
      {legend && <Corner>{legend}</Corner>}
      {picked && <PickPin at={picked} onMove={(p) => onPick?.(p)} />}
    </MapContainer>
  );
}
