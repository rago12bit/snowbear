import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CircleMarker, MapContainer, Marker, Polyline, Popup, TileLayer, Tooltip, useMap, useMapEvents } from 'react-leaflet';
import { divIcon, latLngBounds, type DivIcon } from 'leaflet';
import { WindLayer, type WindLayerProps } from './WindLayer';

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
}

const icons = new Map<string, DivIcon>();
function moverIcon(m: Mover) {
  const key = `${m.label}|${m.color}|${m.idle ? 1 : 0}`;
  let icon = icons.get(key);
  if (!icon) {
    icon = divIcon({
      className: '',
      iconSize: [0, 0],
      html: `<div class="mover${m.idle ? ' mover-idle' : ''}" style="--c:${m.color}"><span class="mover-dot"></span>${m.label}</div>`,
    });
    icons.set(key, icon);
  }
  return icon;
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
  useMapEvents({ click: (e) => onPick({ lat: e.latlng.lat, lon: e.latlng.lng }) });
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
const StaticLayers = memo(function StaticLayers({ pins, lines }: { pins: Pin[]; lines: Line[] }) {
  return (
    <>
      {lines.flatMap((l) => [
        <Polyline
          key={l.id}
          positions={l.points}
          pathOptions={{ color: l.color, weight: l.weight ?? 3, opacity: 0.85, dashArray: l.dashed ? '2 8' : undefined, lineCap: 'round', lineJoin: 'round' }}
        >
          {l.label && <Tooltip sticky>{l.label}</Tooltip>}
        </Polyline>,
        l.flow && (
          <Polyline
            key={`${l.id}-flow`}
            positions={l.points}
            interactive={false}
            pathOptions={{ color: '#fffdf8', weight: Math.max(1.5, (l.weight ?? 3) - 1.5), opacity: 0.9, dashArray: '1 14', lineCap: 'round', className: 'line-flow' }}
          />
        ),
      ])}
      {pins.flatMap((p) => [
        p.glow && (
          <CircleMarker
            key={`${p.id}-halo`}
            center={[p.lat, p.lon]}
            radius={(p.radius ?? 8) * 2.4}
            interactive={false}
            pathOptions={{ stroke: false, fillColor: p.color, fillOpacity: 0.2 }}
          />
        ),
        p.selected && (
          <CircleMarker
            key={`${p.id}-ring`}
            center={[p.lat, p.lon]}
            radius={(p.radius ?? 8) + 7}
            interactive={false}
            pathOptions={{ color: '#1b4fa3', weight: 3, fill: false, className: 'pin-ring' }}
          />
        ),
        <CircleMarker
          key={p.id}
          center={[p.lat, p.lon]}
          radius={p.radius ?? 8}
          eventHandlers={p.onClick ? { click: p.onClick } : undefined}
          pathOptions={{ color: '#fffdf8', weight: 2, fillColor: p.color, fillOpacity: 0.95 }}
        >
          {p.popup ? <Popup>{p.popup}</Popup> : <Tooltip>{p.label}</Tooltip>}
        </CircleMarker>,
      ])}
    </>
  );
});

/** English labels everywhere (OpenStreetMap's own tiles label places in local scripts). */
const ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors; tiles &copy; Esri, HERE, Garmin, USGS';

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
  focus,
}: {
  /** A place to glide to, such as the one just chosen. */
  focus?: [number, number] | null;
  pins: Pin[];
  lines?: Line[];
  movers?: Mover[];
  wind?: WindLayerProps | null;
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
  const start: [number, number] = pins[0] ? [pins[0].lat, pins[0].lon] : center;
  const all: [number, number][] = [...pins.map((p) => [p.lat, p.lon] as [number, number]), ...lines.flatMap((l) => l.points)];

  return (
    <MapContainer
      center={start}
      zoom={zoom}
      style={fill ? { height: '100%', width: '100%' } : { height, borderRadius: 14 }}
      scrollWheelZoom={!!fill}
      zoomControl={!fill}
    >
      <TileLayer
        attribution={ATTRIBUTION}
        url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}"
        maxZoom={18}
      />
      <AutoResize />
      {fit && !focus && <FitTo points={all} padBottom={padBottom} padTop={padTop} />}
      {focus && <FlyTo to={focus} padBottom={padBottom} />}
      {onPick && <ClickCatcher onPick={onPick} />}
      {wind && <WindLayer {...wind} />}
      <StaticLayers pins={pins} lines={lines} />
      {movers.map((m) => (
        <Marker key={m.id} position={[m.lat, m.lon]} icon={moverIcon(m)} zIndexOffset={1000} keyboard={false}>
          {m.title && <Tooltip direction="top" offset={[0, -14]}>{m.title}</Tooltip>}
        </Marker>
      ))}
      {picked && <PickPin at={picked} onMove={(p) => onPick?.(p)} />}
    </MapContainer>
  );
}
