// Smooth routes between stations, and where a train is along one at a given moment.

export type LatLon = [number, number];

type XY = [number, number];

/**
 * A smooth curve through the stops: centripetal Catmull-Rom through three or
 * more (no loops or overshoot at sharp turns), a gentle arc between two.
 * `stopIndex[i]` is the index in `points` of stop i, for splitting legs.
 */
export function smoothPath(stops: LatLon[], perSegment = 32): { points: LatLon[]; stopIndex: number[] } {
  if (stops.length < 2) return { points: stops.slice(), stopIndex: stops.map((_, i) => i) };
  // Work on a locally flat plane so curves keep their shape at any latitude.
  const k = Math.cos((stops[0][0] * Math.PI) / 180);
  const P: XY[] = stops.map(([lat, lon]) => [lon * k, lat]);
  const back = ([x, y]: XY): LatLon => [y, x / k];
  const out: XY[] = [];
  const stopIndex = [0];

  if (P.length === 2) {
    const [a, b] = P;
    const d: XY = [b[0] - a[0], b[1] - a[1]];
    const c: XY = [(a[0] + b[0]) / 2 - d[1] * 0.14, (a[1] + b[1]) / 2 + d[0] * 0.14];
    for (let i = 0; i <= perSegment; i++) {
      const s = i / perSegment;
      out.push([
        (1 - s) ** 2 * a[0] + 2 * (1 - s) * s * c[0] + s ** 2 * b[0],
        (1 - s) ** 2 * a[1] + 2 * (1 - s) * s * c[1] + s ** 2 * b[1],
      ]);
    }
    return { points: out.map(back), stopIndex: [0, perSegment] };
  }

  const ghostStart: XY = [2 * P[0][0] - P[1][0], 2 * P[0][1] - P[1][1]];
  const n = P.length;
  const ghostEnd: XY = [2 * P[n - 1][0] - P[n - 2][0], 2 * P[n - 1][1] - P[n - 2][1]];
  const Q = [ghostStart, ...P, ghostEnd];
  out.push(P[0]);
  for (let seg = 0; seg < n - 1; seg++) {
    const [p0, p1, p2, p3] = Q.slice(seg, seg + 4);
    for (let i = 1; i <= perSegment; i++) out.push(centripetal(p0, p1, p2, p3, i / perSegment));
    stopIndex.push(out.length - 1);
  }
  return { points: out.map(back), stopIndex };
}

function centripetal(p0: XY, p1: XY, p2: XY, p3: XY, s: number): XY {
  const knot = (a: XY, b: XY) => Math.max(1e-6, Math.hypot(b[0] - a[0], b[1] - a[1]) ** 0.5);
  const t1 = knot(p0, p1);
  const t2 = t1 + knot(p1, p2);
  const t3 = t2 + knot(p2, p3);
  const t = t1 + (t2 - t1) * s;
  const lerp = (a: XY, b: XY, ta: number, tb: number): XY => {
    const w = (t - ta) / (tb - ta);
    return [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w];
  };
  const A1 = lerp(p0, p1, 0, t1);
  const A2 = lerp(p1, p2, t1, t2);
  const A3 = lerp(p2, p3, t2, t3);
  const B1 = lerp(A1, A2, 0, t2);
  const B2 = lerp(A2, A3, t1, t3);
  return lerp(B1, B2, t1, t2);
}

/** The point a fraction of the way along a path, by distance. */
export function pointAlong(points: LatLon[], frac: number): LatLon {
  if (points.length === 0) throw new Error('empty path');
  if (points.length === 1 || frac <= 0) return points[0];
  if (frac >= 1) return points[points.length - 1];
  const k = Math.cos((points[0][0] * Math.PI) / 180);
  const seg = points.slice(1).map((p, i) => Math.hypot((p[1] - points[i][1]) * k, p[0] - points[i][0]));
  let left = seg.reduce((a, b) => a + b, 0) * frac;
  for (let i = 0; i < seg.length; i++) {
    if (left <= seg[i]) {
      const w = seg[i] === 0 ? 0 : left / seg[i];
      const [a, b] = [points[i], points[i + 1]];
      return [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w];
    }
    left -= seg[i];
  }
  return points[points.length - 1];
}

export interface TimedLeg {
  trainNo: string;
  /** Epoch ms. */
  dep: number;
  arr: number;
}

/**
 * Which leg a traveller is on at `at`, and how far along it. Before a leg
 * leaves they wait at its start, so between trains they sit at the change.
 */
export function whereAt(legs: TimedLeg[], at: number): { leg: number; frac: number; trainNo: string; moving: boolean } {
  for (let i = 0; i < legs.length; i++) {
    const l = legs[i];
    if (at < l.dep) return { leg: i, frac: 0, trainNo: l.trainNo, moving: false };
    if (at <= l.arr) return { leg: i, frac: l.arr === l.dep ? 1 : (at - l.dep) / (l.arr - l.dep), trainNo: l.trainNo, moving: true };
  }
  const last = legs[legs.length - 1];
  return { leg: legs.length - 1, frac: 1, trainNo: last.trainNo, moving: false };
}
