import { CircleMarker, MapContainer, TileLayer, Tooltip, useMapEvents } from 'react-leaflet';

export interface Pin {
  id: string;
  lat: number;
  lon: number;
  label: string;
  color: string;
}

function ClickCatcher({ onPick }: { onPick: (p: { lat: number; lon: number }) => void }) {
  useMapEvents({ click: (e) => onPick({ lat: e.latlng.lat, lon: e.latlng.lng }) });
  return null;
}

export function MapView({
  pins,
  picked,
  onPick,
  height = 320,
  center = [28.6139, 77.209],
}: {
  pins: Pin[];
  picked?: { lat: number; lon: number } | null;
  onPick?: (p: { lat: number; lon: number }) => void;
  height?: number;
  center?: [number, number];
}) {
  const start: [number, number] = pins[0] ? [pins[0].lat, pins[0].lon] : center;
  return (
    <MapContainer center={start} zoom={11} style={{ height }} scrollWheelZoom={false}>
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      {onPick && <ClickCatcher onPick={onPick} />}
      {pins.map((p) => (
        <CircleMarker
          key={p.id}
          center={[p.lat, p.lon]}
          radius={8}
          pathOptions={{ color: p.color, fillColor: p.color, fillOpacity: 0.7 }}
        >
          <Tooltip>{p.label}</Tooltip>
        </CircleMarker>
      ))}
      {picked && (
        <CircleMarker
          center={[picked.lat, picked.lon]}
          radius={9}
          pathOptions={{ color: '#1f2a37', dashArray: '4 3', fillOpacity: 0.15 }}
        />
      )}
    </MapContainer>
  );
}
