import { useEffect, useState } from 'react';
import { geocodeIndia } from '../../shared/geocode';
import { loadStations } from './rail';

type Coords = { lat: number; lon: number };
// Version 2: stations come from the railway's own table, not the town's centre, so older answers are dropped.
const STORE = 'sb-geo-2';
try {
  localStorage.removeItem('sb-geo');
} catch {
  /* storage off */
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
const bareJn = (s: string) => s.replace(/ (jn|junction|jct)$/, '');
let byName: Promise<Map<string, Coords>> | null = null;
/** The railway station table by name, and by name without "Jn", where that's unambiguous. */
function stationIndex() {
  byName ??= loadStations().then((table) => {
    const exact = new Map<string, Coords>();
    const loose = new Map<string, Coords | null>();
    for (const [name, lat, lon] of Object.values(table)) {
      if (lat == null || lon == null) continue;
      const n = norm(name);
      exact.set(n, { lat, lon });
      const b = bareJn(n);
      loose.set(b, loose.has(b) && b !== n ? null : { lat, lon });
    }
    for (const [b, c] of loose) if (c && !exact.has(b)) exact.set(b, c);
    return exact;
  });
  return byName;
}

/** A station's own position, when the name is one the railway uses. */
async function fromStations(name: string): Promise<Coords | null> {
  const index = await stationIndex().catch(() => null);
  if (!index) return null;
  const n = norm(name);
  return index.get(n) ?? index.get(bareJn(n)) ?? index.get(`${n} jn`) ?? null;
}

// Station names rarely move: remember lookups across visits.
const saved: Record<string, Coords | null> = (() => {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? '{}');
  } catch {
    return {};
  }
})();

export async function locate(name: string): Promise<Coords | null> {
  const key = name.trim().toLowerCase();
  if (key in saved) return saved[key];
  const found = (await fromStations(name)) ?? (await geocodeIndia(name).catch(() => null));
  saved[key] = found;
  localStorage.setItem(STORE, JSON.stringify(saved));
  return found;
}

/** Coordinates for a list of place names; entries are missing until found. */
export function usePlaces(names: string[]): Record<string, Coords | null> {
  const key = [...new Set(names)].sort().join('|');
  const [places, setPlaces] = useState<Record<string, Coords | null>>({});
  useEffect(() => {
    let live = true;
    for (const n of key.split('|').filter(Boolean)) {
      locate(n).then((c) => live && setPlaces((p) => (p[n] === c ? p : { ...p, [n]: c })));
    }
    return () => {
      live = false;
    };
  }, [key]);
  return places;
}
