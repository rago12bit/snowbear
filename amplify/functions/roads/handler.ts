import { CalculateRoutesCommand, GeoRoutesClient } from '@aws-sdk/client-geo-routes';

// Driving routes with today's traffic, from Amazon Location Service, for the
// Blanket Run's "about 18 min by road" and the lines drawn on its map.
const geo = new GeoRoutesClient({});
const MAX_PAIRS = 12;
/** Inside India, roughly: the app only routes around Delhi. */
const inIndia = (lat: number, lon: number) => lat > 6 && lat < 37 && lon > 68 && lon < 98;

interface Pair {
  id: string;
  from: { lat: number; lon: number };
  to: { lat: number; lon: number };
}
export interface Road {
  points: [number, number][];
  km: number;
  min: number;
}

export const handler = async (event: { arguments: { pairs?: unknown } }): Promise<Record<string, Road>> => {
  let pairs = event.arguments.pairs;
  if (typeof pairs === 'string') pairs = JSON.parse(pairs);
  if (!Array.isArray(pairs)) return {};
  const ok = (pairs as Pair[])
    .filter((p) => p && typeof p.id === 'string' && [p.from?.lat, p.from?.lon, p.to?.lat, p.to?.lon].every(Number.isFinite))
    .filter((p) => inIndia(p.from.lat, p.from.lon) && inIndia(p.to.lat, p.to.lon))
    .slice(0, MAX_PAIRS);
  const out: Record<string, Road> = {};
  await Promise.all(
    ok.map(async (p) => {
      try {
        const res = await geo.send(
          new CalculateRoutesCommand({
            Origin: [p.from.lon, p.from.lat],
            Destination: [p.to.lon, p.to.lat],
            TravelMode: 'Car',
            DepartNow: true,
            LegGeometryFormat: 'Simple',
          }),
        );
        const route = res.Routes?.[0];
        if (!route?.Summary) return;
        const line = route.Legs?.flatMap((l) => l.Geometry?.LineString ?? []) ?? [];
        // Every few points is plenty for a line on a city map.
        const step = Math.max(1, Math.ceil(line.length / 120));
        out[p.id.slice(0, 80)] = {
          points: line.filter((_, i) => i % step === 0 || i === line.length - 1).map(([lon, lat]) => [lat, lon] as [number, number]),
          km: Math.round((route.Summary.Distance ?? 0) / 100) / 10,
          min: Math.max(1, Math.round((route.Summary.Duration ?? 0) / 60)),
        };
      } catch (e) {
        console.warn('route failed:', (e as Error).name, (e as Error).message);
      }
    }),
  );
  return out;
};
