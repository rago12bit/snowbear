// Road routes and tonight's cold, for the Blanket Run.
// Routes: Amazon Location Service through the backend, with today's traffic.
// Without a backend (local preview): OSRM (open-source routing over
// OpenStreetMap data, © OpenStreetMap contributors).
// Temperatures: Open-Meteo.com, CC BY 4.0.

import { useEffect, useState } from 'react';
import { parseJson, remote } from '../../lib/amplify';

type LatLon = { lat: number; lon: number };
type Pair = { id: string; from: LatLon; to: LatLon };

export interface Road {
  points: [number, number][];
  km: number;
  min: number;
}

const roads = new Map<string, Promise<Road | null>>();
const keyOf = (a: LatLon, b: LatLon) => `${a.lon.toFixed(5)},${a.lat.toFixed(5)};${b.lon.toFixed(5)},${b.lat.toFixed(5)}`;

/** Many routes in one call to the backend (Amazon Location), each cached by its ends. */
function fromLocation(pairs: Pair[]): void {
  const todo = pairs.filter((p) => !roads.has(keyOf(p.from, p.to))).slice(0, 12);
  if (!todo.length || !remote) return;
  const call = remote.queries
    .roads({ pairs: JSON.stringify(todo.map((p, i) => ({ id: String(i), from: p.from, to: p.to }))) })
    .then(({ data }) => parseJson<Record<string, Road>>(data) ?? {})
    .catch(() => ({}) as Record<string, Road>);
  todo.forEach((p, i) => {
    const key = keyOf(p.from, p.to);
    const one = call.then((found) => found[String(i)] ?? null);
    // A failed lookup isn't kept, so the next visit tries again.
    void one.then((r) => r ?? roads.delete(key));
    roads.set(key, one);
  });
}

function fromOsrm(a: LatLon, b: LatLon): Promise<Road | null> {
  const key = keyOf(a, b);
  let hit = roads.get(key);
  if (!hit) {
    hit = fetch(`https://router.project-osrm.org/route/v1/driving/${key}?overview=simplified&geometries=geojson`, { signal: AbortSignal.timeout(8000) })
      .then((r) => (r.ok ? r.json() : null))
      .then((body: { routes?: { distance: number; duration: number; geometry: { coordinates: [number, number][] } }[] } | null) => {
        const r = body?.routes?.[0];
        if (!r) return null;
        return {
          points: r.geometry.coordinates.map(([lon, lat]) => [lat, lon] as [number, number]),
          km: Math.round(r.distance / 100) / 10,
          // The demo router assumes empty roads; city traffic is slower.
          min: Math.round((r.duration / 60) * 1.5),
        };
      })
      .catch(() => null);
    roads.set(key, hit);
  }
  return hit;
}

/** Driving routes for each pair, by id. Missing ones fall back to a straight line on the map. */
export function useRoads(pairs: Pair[]) {
  const [found, setFound] = useState<Record<string, Road>>({});
  const sig = pairs.map((p) => `${p.id}:${p.from.lat},${p.from.lon}>${p.to.lat},${p.to.lon}`).join('|');
  useEffect(() => {
    let alive = true;
    const some = pairs.slice(0, 12);
    if (remote) fromLocation(some);
    (async () => {
      // Without a backend, one at a time: the public router is shared, so go gently.
      for (const p of some) {
        const r = await (remote ? (roads.get(keyOf(p.from, p.to)) ?? Promise.resolve(null)) : fromOsrm(p.from, p.to));
        if (!alive) return;
        if (r) setFound((f) => (f[p.id] === r ? f : { ...f, [p.id]: r }));
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  return found;
}

export interface Cold {
  /** Lowest temperature between now and 9 am tomorrow, °C. */
  low: number;
  /** When it gets that cold. */
  at: string;
}

/** Tonight's low at each place, by id. */
export function useTonightLows(places: ({ id: string } & LatLon)[]) {
  const [lows, setLows] = useState<Record<string, Cold>>({});
  const sig = places.map((p) => `${p.id}:${p.lat.toFixed(3)},${p.lon.toFixed(3)}`).join('|');
  useEffect(() => {
    if (!places.length) return;
    let alive = true;
    const lat = places.map((p) => p.lat.toFixed(3)).join(',');
    const lon = places.map((p) => p.lon.toFixed(3)).join(',');
    fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=temperature_2m&forecast_days=2&timeformat=unixtime`, {
      signal: AbortSignal.timeout(8000),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => {
        if (!alive || !body) return;
        const list: { hourly: { time: number[]; temperature_2m: (number | null)[] } }[] = Array.isArray(body) ? body : [body];
        const now = Date.now();
        const morning = new Date();
        if (morning.getHours() >= 9) morning.setDate(morning.getDate() + 1);
        morning.setHours(9, 0, 0, 0);
        const out: Record<string, Cold> = {};
        list.forEach((loc, i) => {
          let best: Cold | null = null;
          loc.hourly.time.forEach((t, j) => {
            const v = loc.hourly.temperature_2m[j];
            const ms = t * 1000;
            if (v == null || ms < now - 3600_000 || ms > morning.getTime()) return;
            if (!best || v < best.low) best = { low: Math.round(v), at: new Date(ms).toISOString() };
          });
          if (best && places[i]) out[places[i].id] = best;
        });
        setLows(out);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  return lows;
}

/** How hard tonight bites, on IMD's plains scale: cold at 10 °C or under, a cold wave at 4 °C or under. */
export const coldTone = (c: number) => (c <= 4 ? 'missed' : c <= 10 ? 'tight' : 'safe');
