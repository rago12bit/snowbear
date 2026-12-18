import { useEffect, type ReactNode } from 'react';
import { CircleMarker, MapContainer, Polyline, Popup, TileLayer, Tooltip, useMap, useMapEvents } from 'react-leaflet';
import { latLngBounds } from 'leaflet';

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
}

export interface Line {
  id: string;
  points: [number, number][];
  color: string;
  weight?: number;
  dashed?: boolean;
  label?: string;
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
function FitTo({ points, padBottom }: { points: [number, number][]; padBottom: number }) {
  const map = useMap();
  const key = points.map((p) => p.join(',')).join('|');
  useEffect(() => {
    if (points.length === 0) return;
    if (points.length === 1) {
      map.setView(points[0], 12);
      return;
    }
    map.fitBounds(latLngBounds(points), { paddingTopLeft: [40, 80], paddingBottomRight: [40, padBottom], maxZoom: 13 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, map, padBottom]);
  return null;
}

export function MapView({
  pins,
  lines = [],
  picked,
  onPick,
  height = 320,
  fill,
  fit,
  padBottom = 40,
  center = [28.6139, 77.209],
  zoom = 11,
}: {
  pins: Pin[];
  lines?: Line[];
  picked?: { lat: number; lon: number } | null;
  onPick?: (p: { lat: number; lon: number }) => void;
  height?: number;
  /** Fill the parent instead of a fixed height. */
  fill?: boolean;
  /** Zoom to fit pins and lines. */
  fit?: boolean;
  /** Extra room at the bottom when fitting, for an overlapping sheet. */
  padBottom?: number;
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
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <AutoResize />
      {fit && <FitTo points={all} padBottom={padBottom} />}
      {onPick && <ClickCatcher onPick={onPick} />}
      {lines.map((l) => (
        <Polyline
          key={l.id}
          positions={l.points}
          pathOptions={{ color: l.color, weight: l.weight ?? 3, opacity: 0.85, dashArray: l.dashed ? '2 8' : undefined, lineCap: 'round' }}
        >
          {l.label && <Tooltip sticky>{l.label}</Tooltip>}
        </Polyline>
      ))}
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
      {picked && (
        <CircleMarker
          center={[picked.lat, picked.lon]}
          radius={10}
          pathOptions={{ color: '#1f2a37', weight: 2, dashArray: '4 3', fillOpacity: 0.1 }}
        />
      )}
    </MapContainer>
  );
}
