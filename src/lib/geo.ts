import { useEffect, useState } from 'react';
import { geocodeIndia } from '../../shared/geocode';

type Coords = { lat: number; lon: number };
const STORE = 'sb-geo';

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
  const found = await geocodeIndia(name).catch(() => null);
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
