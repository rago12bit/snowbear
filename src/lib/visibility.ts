import { useEffect, useState } from 'react';
import type { HourValue } from '../../shared/forecast';
import { visibilityForecast } from '../../shared/meteo';
import { localMode } from './amplify';

type Place = { name: string; lat: number; lon: number };

const cache = new Map<string, { at: number; series: HourValue[] }>();
const FRESH_MS = 30 * 60_000;

/**
 * The sample day's fog: a clear afternoon, fog rolling in after midnight and
 * lifting by mid-morning. The change station gets it thickest, as the
 * Gangetic plain often does.
 */
function sampleFog(name: string, thick: boolean): HourValue[] {
  const start = new Date();
  start.setUTCMinutes(30, 0, 0);
  return Array.from({ length: 30 }, (_, i) => {
    const at = new Date(start.getTime() + (i - 2) * 3_600_000);
    const ist = (at.getUTCHours() + 5.5) % 24;
    // 0 clear .. 1 thickest, with a long plateau through the small hours
    const depth = ist >= 0 && ist <= 11 ? Math.min(1, 1.7 * Math.sin((ist / 11) * Math.PI)) : 0;
    const floor = thick ? 90 : name.length % 2 ? 650 : 1400;
    return { at: at.toISOString(), value: Math.round(6000 - (6000 - floor) * depth) };
  });
}

/** Hourly forecast visibility (metres) for each place, keyed by name. */
export function useVisibility(places: Place[], thickAt?: string): Record<string, HourValue[]> {
  const key = places.map((p) => `${p.name}@${p.lat.toFixed(2)},${p.lon.toFixed(2)}`).sort().join('|');
  const [out, setOut] = useState<Record<string, HourValue[]>>({});

  useEffect(() => {
    let live = true;
    for (const p of places) {
      if (localMode) {
        setOut((o) => (o[p.name] ? o : { ...o, [p.name]: sampleFog(p.name, p.name === thickAt) }));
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
  }, [key, thickAt]);

  return out;
}
