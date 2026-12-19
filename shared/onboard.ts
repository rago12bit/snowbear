// "I'm on this train": a rider's position against the timetable gives the
// train's delay. The line between consecutive timetable stops (halts and the
// stations it runs through) stands in for the track; where the rider is on it
// says what time the timetable expected the train there.

export interface TimedStop {
  name: string;
  lat: number;
  lon: number;
  /** Timetable arrival and departure, epoch ms (equal for a station run through). */
  arr: number;
  dep: number;
}

/** Farther than this from the line, the rider isn't on this train. */
export const OFF_LINE_KM = 5;
/** Within this of a station, the train is taken to be standing at it. */
const AT_STATION_KM = 0.6;

const km = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
  const x = (b.lon - a.lon) * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180)) * 111.32;
  const y = (b.lat - a.lat) * 110.57;
  return [x, y] as const;
};

export interface Fix {
  /** Minutes behind the timetable; negative when early. */
  delayMin: number;
  /** The station the rider is at or just past. */
  near: string;
  /** How far the rider is from the line, km. */
  offKm: number;
}

/**
 * The delay a position implies at `now`, or null when it's off the line.
 * Standing at a station counts as on time anywhere between its arrival and
 * departure; between stations, the timetable runs evenly along the line.
 */
export function delayFromPosition(stops: TimedStop[], here: { lat: number; lon: number }, now: number): Fix | null {
  let best: { d: number; i: number; f: number } | null = null;
  for (let i = 0; i + 1 < stops.length; i++) {
    const [ax, ay] = km(stops[i], stops[i + 1]);
    const [px, py] = km(stops[i], here);
    const len2 = ax * ax + ay * ay;
    const f = len2 ? Math.min(1, Math.max(0, (px * ax + py * ay) / len2)) : 0;
    const d = Math.hypot(px - f * ax, py - f * ay);
    if (!best || d < best.d) best = { d, i, f };
  }
  if (!best || best.d > OFF_LINE_KM) return null;
  const a = stops[best.i];
  const b = stops[best.i + 1];
  const atA = Math.hypot(...km(a, here)) < AT_STATION_KM;
  const atB = Math.hypot(...km(b, here)) < AT_STATION_KM;
  let late: number;
  if (atA || atB) {
    const s = atB && !atA ? b : a;
    late = now < s.arr ? now - s.arr : now > s.dep ? now - s.dep : 0;
  } else {
    late = now - (a.dep + best.f * (b.arr - a.dep));
  }
  return { delayMin: Math.round(late / 60_000), near: atB && !atA ? b.name : a.name, offKm: Math.round(best.d * 10) / 10 };
}

/** Where the timetable puts the train at `ms`: the reverse of the above, for trying it out. */
export function positionAt(stops: TimedStop[], ms: number): { lat: number; lon: number } {
  for (let i = 0; i + 1 < stops.length; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (ms <= a.dep) return { lat: a.lat, lon: a.lon };
    if (ms < b.arr) {
      const f = (ms - a.dep) / (b.arr - a.dep);
      return { lat: a.lat + f * (b.lat - a.lat), lon: a.lon + f * (b.lon - a.lon) };
    }
  }
  const z = stops[stops.length - 1];
  return { lat: z.lat, lon: z.lon };
}

/**
 * Timetable stops as moments, anchored on the rider's own departure: rows of
 * [name, lat, lon, arrival "HH:MM" | null, departure "HH:MM" | null, day of
 * the run], from the boarding station to the alighting one.
 */
export function timeStops(rows: [string, number | null, number | null, string | null, string | null, number][], boardDep: string): TimedStop[] {
  const mins = (hhmm: string, day: number) => {
    const [h, m] = hhmm.split(':').map(Number);
    return (day - 1) * 1440 + h * 60 + m;
  };
  const first = rows[0];
  const zero = mins(first[4] ?? first[3] ?? '00:00', first[5]);
  const base = Date.parse(boardDep);
  const out: TimedStop[] = [];
  for (const [name, lat, lon, arr, dep, day] of rows) {
    if (lat == null || lon == null) continue;
    const a = arr ?? dep;
    const d = dep ?? arr;
    if (!a || !d) continue;
    const at = mins(a, day);
    // A halt across midnight leaves on the next day.
    const leave = mins(d, day) < at ? mins(d, day) + 1440 : mins(d, day);
    out.push({ name, lat, lon, arr: base + (at - zero) * 60_000, dep: base + (leave - zero) * 60_000 });
  }
  return out;
}
