import { useEffect, useMemo, useState } from 'react';
import { valueAtSmooth, type HourValue } from '../../shared/forecast';
import { pm25Span, windGrid, type WindSeries } from '../../shared/meteo';
import { localMode } from './amplify';
import { sampleAir } from './sampleDay';

type Spot = { id: string; lat: number; lon: number };

/** Wind at a moment, as a function of place: eastward and northward m/s. */
export type WindAt = (lat: number, lon: number) => [number, number];
export type WindField = (ms: number) => WindAt;

const istHour = (ms: number) => (((ms / 3_600_000 + 5.5) % 24) + 24) % 24;


/**
 * The sample day's wind: a north-westerly off Punjab and Haryana, near calm
 * before dawn (which is why the smog sits) and freshening after noon, with a
 * slow swirl so the streaks don't all run parallel.
 */
const sampleWind: WindField = (ms) => {
  const h = istHour(ms);
  const strength = 0.6 + 1.9 * Math.max(0, Math.sin(((h - 8) / 16) * Math.PI));
  const drift = ms / 3_600_000 / 5;
  return (lat, lon) => {
    const from = ((305 + 28 * Math.sin(lat * 9 + drift) + 18 * Math.cos(lon * 7 - drift)) * Math.PI) / 180;
    return [-strength * Math.sin(from), -strength * Math.cos(from)];
  };
};

const seriesCache = new Map<string, { at: number; series: HourValue[] }>();

/** PM2.5 at any spot, two days back and two ahead: the sample day, or the Open-Meteo model. */
export async function airSeriesAt(lat: number, lon: number): Promise<HourValue[]> {
  if (localMode) {
    const base = Math.floor(Date.now() / 3_600_000) * 3_600_000;
    return Array.from({ length: 97 }, (_, i) => {
      const at = base + (i - 48) * 3_600_000;
      return { at: new Date(at).toISOString(), value: Math.round(sampleAir(lat, lon, at)) };
    });
  }
  return pm25Span(lat, lon);
}
const FRESH = 30 * 60_000;

/** PM2.5 for each ground over the past two days and the next two. */
export function useAirSpan(spots: Spot[], enabled: boolean): Record<string, HourValue[]> {
  const key = spots.map((s) => `${s.id}@${s.lat.toFixed(3)},${s.lon.toFixed(3)}`).join('|');
  const [out, setOut] = useState<Record<string, HourValue[]>>({});

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    for (const s of spots) {
      if (localMode) {
        const base = Math.floor(Date.now() / 3_600_000) * 3_600_000;
        const series = Array.from({ length: 97 }, (_, i) => {
          const at = base + (i - 48) * 3_600_000;
          return { at: new Date(at).toISOString(), value: Math.round(sampleAir(s.lat, s.lon, at)) };
        });
        setOut((o) => ({ ...o, [s.id]: series }));
        continue;
      }
      const hit = seriesCache.get(key + s.id);
      if (hit && Date.now() - hit.at < FRESH) {
        setOut((o) => ({ ...o, [s.id]: hit.series }));
        continue;
      }
      pm25Span(s.lat, s.lon)
        .then((series) => {
          seriesCache.set(key + s.id, { at: Date.now(), series });
          if (live) setOut((o) => ({ ...o, [s.id]: series }));
        })
        .catch(() => undefined);
    }
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);

  return out;
}

/** Inverse-distance blend of nearby values. */
function idw<T>(lat: number, lon: number, pts: { lat: number; lon: number; v: T }[], mix: (acc: T | null, v: T, w: number) => T, done: (acc: T, total: number) => T) {
  let acc: T | null = null;
  let total = 0;
  for (const p of pts) {
    const d2 = (p.lat - lat) ** 2 + (p.lon - lon) ** 2;
    const w = 1 / (d2 + 1e-4);
    acc = mix(acc, p.v, w);
    total += w;
  }
  return acc === null ? null : done(acc, total);
}

/** PM2.5 at any place and moment, blended from the grounds around it. */
export function airField(spots: Spot[], span: Record<string, HourValue[]>) {
  return (ms: number) => {
    const pts = spots
      .map((s) => ({ lat: s.lat, lon: s.lon, v: span[s.id] ? valueAtSmooth(span[s.id], ms) : undefined }))
      .filter((p): p is { lat: number; lon: number; v: number } => p.v !== undefined);
    return (lat: number, lon: number): number | null =>
      idw(lat, lon, pts, (a, v, w) => (a ?? 0) + v * w, (a, total) => a / total);
  };
}

const windCache = new Map<string, { at: number; grid: WindSeries[] }>();

/** The wind over the area around the grounds, at any moment in the past two days or next two. */
export function useWind(spots: Spot[], enabled: boolean): WindField | null {
  const box = useMemo(() => {
    if (spots.length === 0) return null;
    const lats = spots.map((s) => s.lat);
    const lons = spots.map((s) => s.lon);
    const pad = 0.35;
    return {
      s: Math.min(...lats) - pad,
      n: Math.max(...lats) + pad,
      w: Math.min(...lons) - pad,
      e: Math.max(...lons) + pad,
    };
  }, [spots.map((s) => `${s.lat.toFixed(2)},${s.lon.toFixed(2)}`).join('|')]); // eslint-disable-line react-hooks/exhaustive-deps
  const [grid, setGrid] = useState<WindSeries[] | null>(null);

  useEffect(() => {
    if (!enabled || !box || localMode) return;
    const key = `${box.s.toFixed(2)},${box.w.toFixed(2)},${box.n.toFixed(2)},${box.e.toFixed(2)}`;
    const hit = windCache.get(key);
    if (hit && Date.now() - hit.at < FRESH) return setGrid(hit.grid);
    const pts: { lat: number; lon: number }[] = [];
    for (let i = 0; i < 5; i++)
      for (let j = 0; j < 5; j++) pts.push({ lat: box.s + ((box.n - box.s) * i) / 4, lon: box.w + ((box.e - box.w) * j) / 4 });
    let live = true;
    windGrid(pts)
      .then((g) => {
        windCache.set(key, { at: Date.now(), grid: g });
        if (live) setGrid(g);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [enabled, box]);

  return useMemo<WindField | null>(() => {
    if (!enabled) return null;
    if (localMode) return sampleWind;
    if (!grid) return null;
    return (ms) => {
      const now = grid.map((g) => {
        let i = g.times.findIndex((t) => t > ms);
        if (i <= 0) i = i === 0 ? 1 : g.times.length - 1;
        const [t0, t1] = [g.times[i - 1], g.times[i]];
        const w = Math.min(1, Math.max(0, (ms - t0) / (t1 - t0)));
        return { lat: g.lat, lon: g.lon, v: [g.u[i - 1] + (g.u[i] - g.u[i - 1]) * w, g.v[i - 1] + (g.v[i] - g.v[i - 1]) * w] as [number, number] };
      });
      return (lat, lon) =>
        idw<[number, number]>(
          lat,
          lon,
          now,
          (a, v, w) => [(a?.[0] ?? 0) + v[0] * w, (a?.[1] ?? 0) + v[1] * w],
          (a, total) => [a[0] / total, a[1] / total],
        ) ?? [0, 0];
    };
  }, [enabled, grid]);
}

/** "north-west", from a wind's eastward and northward parts. */
export function windFrom([u, v]: [number, number], hindi = false) {
  const from = (Math.atan2(-u, -v) * 180) / Math.PI;
  const i = Math.round((((from % 360) + 360) % 360) / 45) % 8;
  return (hindi ? ['उत्तर', 'उत्तर-पूर्व', 'पूर्व', 'दक्षिण-पूर्व', 'दक्षिण', 'दक्षिण-पश्चिम', 'पश्चिम', 'उत्तर-पश्चिम'] : ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'])[i];
}
