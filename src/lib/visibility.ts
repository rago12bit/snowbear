import { useEffect, useState } from 'react';
import type { HourValue } from '../../shared/forecast';
import { visibilityForecast } from '../../shared/meteo';
import { localMode } from './amplify';
import { sampleVisibility } from './sampleDay';

type Place = { name: string; lat: number; lon: number };

const cache = new Map<string, { at: number; series: HourValue[] }>();
const FRESH_MS = 30 * 60_000;

/** The sample day's fog at a station, hourly from two hours ago. */
function sampleFog(name: string): HourValue[] {
  const start = Math.floor(Date.now() / 3_600_000) * 3_600_000 + 30 * 60_000;
  return Array.from({ length: 30 }, (_, i) => {
    const at = start + (i - 2) * 3_600_000;
    return { at: new Date(at).toISOString(), value: sampleVisibility(name, at) };
  });
}

/** Hourly forecast visibility (metres) for each place, keyed by name. */
export function useVisibility(places: Place[]): Record<string, HourValue[]> {
  const key = places.map((p) => `${p.name}@${p.lat.toFixed(2)},${p.lon.toFixed(2)}`).sort().join('|');
  const [out, setOut] = useState<Record<string, HourValue[]>>({});

  useEffect(() => {
    let live = true;
    for (const p of places) {
      if (localMode) {
        setOut((o) => (o[p.name] ? o : { ...o, [p.name]: sampleFog(p.name) }));
        continue;
      }
      const hit = cache.get(p.name);
      if (hit && Date.now() - hit.at < FRESH_MS) {
        setOut((o) => ({ ...o, [p.name]: hit.series }));
        continue;
      }
      visibilityForecast(p.lat, p.lon)
        .then((series) => {
          cache.set(p.name, { at: Date.now(), series });
          if (live) setOut((o) => ({ ...o, [p.name]: series }));
        })
        .catch(() => undefined); // fog is a bonus layer; the map works without it
    }
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return out;
}
