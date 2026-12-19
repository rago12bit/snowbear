// The fog a train will run through: points along each leg, the moment the
// train reaches each, and the track split into stretches by how thick the fog
// is forecast to be there and then.

import { haversineKm } from './air.ts';
import type { LatLon, TimedLeg } from './route.ts';

export interface TrackSample {
  leg: number;
  /** Index of the point in that leg's path. */
  i: number;
  lat: number;
  lon: number;
  /** A station's own name at the ends; a position elsewhere. */
  name: string;
  /** When the train is likely there (ms), if that leg is being travelled. */
  at?: number;
}

export interface TrackStretch {
  leg: number;
  points: LatLon[];
  /** The worse visibility (m) at the stretch's two ends, when forecast. */
  vis?: number;
}

const cumulative = (path: LatLon[]) => {
  const out = [0];
  for (let i = 1; i < path.length; i++) out.push(out[i - 1] + haversineKm({ lat: path[i - 1][0], lon: path[i - 1][1] }, { lat: path[i][0], lon: path[i][1] }));
  return out;
};

/**
 * Sample points roughly every `stepKm` along each leg (at most `max` per leg,
 * ends included), each with the moment the train passes it, assuming an
 * even pace between departure and arrival.
 */
export function trackSamples(legs: LatLon[][], ends: [string, string][], timed: (TimedLeg | undefined)[], { stepKm = 70, max = 8 } = {}): TrackSample[] {
  const out: TrackSample[] = [];
  legs.forEach((path, leg) => {
    if (path.length < 2) return;
    const dist = cumulative(path);
    const total = dist[dist.length - 1];
    const n = Math.max(2, Math.min(max, Math.round(total / stepKm) + 1));
    const t = timed[leg];
    let last = -1;
    for (let k = 0; k < n; k++) {
      const want = (total * k) / (n - 1);
      let i = dist.findIndex((d) => d >= want - 1e-9);
      if (i < 0) i = path.length - 1;
      if (i <= last) continue;
      last = i;
      const [lat, lon] = path[i];
      const frac = total > 0 ? dist[i] / total : 0;
      out.push({
        leg,
        i,
        lat,
        lon,
        name: k === 0 ? ends[leg][0] : k === n - 1 ? ends[leg][1] : `track@${lat.toFixed(2)},${lon.toFixed(2)}`,
        at: t ? t.dep + frac * (t.arr - t.dep) : undefined,
      });
    }
  });
  return out;
}

/** The track between neighbouring samples, each stretch with the worse visibility at its ends. */
export function trackStretches(legs: LatLon[][], samples: TrackSample[], visAt: (s: TrackSample) => number | undefined): TrackStretch[] {
  const out: TrackStretch[] = [];
  for (let k = 1; k < samples.length; k++) {
    const a = samples[k - 1];
    const b = samples[k];
    if (a.leg !== b.leg) continue;
    const va = visAt(a);
    const vb = visAt(b);
    const known = [va, vb].filter((v): v is number => v !== undefined);
    out.push({ leg: a.leg, points: legs[a.leg].slice(a.i, b.i + 1), vis: known.length ? Math.min(...known) : undefined });
  }
  return out;
}

/** Track colour by forecast visibility: green where it's clear, darkening grey into dense fog. */
export function trackColor(vis: number | undefined): string {
  if (vis === undefined) return '#0f2140';
  if (vis >= 1000) return '#3f8f63';
  if (vis >= 500) return '#9aa6b5';
  if (vis >= 200) return '#6f7b8b';
  if (vis >= 50) return '#3b4453';
  return '#1c222c';
}
