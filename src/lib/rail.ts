// Indian Railways timetable from the open datameet/railways dataset (CC0),
// trimmed by scripts/build-rail.py into public/rail. Loaded on demand.
import { useEffect, useState } from 'react';

/** [number, name, first station code, last station code] */
export type TrainRow = [string, string, string, string];
/** [code, arrival "HH:MM" | null, departure "HH:MM" | null, day of the run] */
export type StopRow = [string, string | null, string | null, number];
/** code -> [name, lat, lon] */
export type StationTable = Record<string, [string, number | null, number | null]>;

export interface Stop {
  code: string;
  name: string;
  lat: number | null;
  lon: number | null;
  arr: string | null;
  dep: string | null;
  day: number;
  /** A real halt, not a station the train runs through. */
  halts: boolean;
}

const cache = new Map<string, Promise<unknown>>();
const load = <T,>(path: string): Promise<T> => {
  if (!cache.has(path)) {
    cache.set(
      path,
      fetch(path).then((r) => {
        if (!r.ok) throw new Error(`${path}: ${r.status}`);
        return r.json();
      }),
    );
  }
  return cache.get(path) as Promise<T>;
};

export const loadIndex = () => load<TrainRow[]>('/rail/index.json');
export const loadStations = () => load<StationTable>('/rail/stations.json');

/** A train's stops in order, or null if the dataset doesn't have it. */
export async function loadTrain(number: string): Promise<Stop[] | null> {
  const n = number.trim();
  if (!/^\d{5}$/.test(n)) return null;
  const [chunk, stations] = await Promise.all([load<Record<string, StopRow[]>>(`/rail/t/${n.slice(0, 3)}.json`).catch(() => ({})), loadStations()]);
  const rows = (chunk as Record<string, StopRow[]>)[n];
  if (!rows) return null;
  return rows.map(([code, arr, dep, day], i) => {
    const [name, lat, lon] = stations[code] ?? [code, null, null];
    return { code, name, lat, lon, arr, dep, day, halts: i === 0 || i === rows.length - 1 || arr !== dep };
  });
}

/** Trains matching what's typed: number prefix first, then name words. */
export function searchTrains(index: TrainRow[], stations: StationTable, q: string, limit = 8): TrainRow[] {
  const s = q.trim().toLowerCase();
  if (!s) return [];
  const byNumber = index.filter(([no]) => no.startsWith(s));
  if (/^\d+$/.test(s)) return byNumber.slice(0, limit);
  const words = s.split(/\s+/);
  const hay = (r: TrainRow) => `${r[0]} ${r[1]} ${stations[r[2]]?.[0] ?? ''} ${stations[r[3]]?.[0] ?? ''}`.toLowerCase();
  return index.filter((r) => words.every((w) => hay(r).includes(w))).slice(0, limit);
}

export function useRailData() {
  const [data, setData] = useState<{ index: TrainRow[]; stations: StationTable } | null>(null);
  useEffect(() => {
    let live = true;
    Promise.all([loadIndex(), loadStations()]).then(([index, stations]) => live && setData({ index, stations }));
    return () => {
      live = false;
    };
  }, []);
  return data;
}

/**
 * The timetable moment a stop is reached, as an ISO string. Indian timetables
 * run on India time whatever the phone's zone. `startDate` is the date the
 * train left its first station (YYYY-MM-DD).
 */
export function stopTime(startDate: string, day: number, hhmm: string): string {
  const [y, m, d] = startDate.split('-').map(Number);
  const [hh, mm] = hhmm.split(':').map(Number);
  return new Date(Date.UTC(y, m - 1, d + day - 1, hh, mm) - 330 * 60_000).toISOString();
}

/** Station names that mean the same stop: "Gorakhpur" and "Gorakhpur Jn" do. */
export function sameStation(a: string, b: string) {
  const n = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ').replace(/ (jn|junction|jct)\.?$/, '');
  return n(a) === n(b);
}

/** Stops between two codes, inclusive, in running order. */
export function between(stops: Stop[], from: string, to: string): Stop[] {
  const a = stops.findIndex((s) => s.code === from);
  const b = stops.findIndex((s, i) => i > a && s.code === to);
  return a >= 0 && b > a ? stops.slice(a, b + 1) : [];
}

/** The running path of a train between two named stations, as [lat, lon] points. */
export async function railPath(trainNo: string, fromName: string, toName: string): Promise<[number, number][] | null> {
  const stops = await loadTrain(trainNo).catch(() => null);
  if (!stops) return null;
  const a = stops.findIndex((s) => sameStation(s.name, fromName));
  const b = stops.findIndex((s, i) => i > a && sameStation(s.name, toName));
  if (a < 0 || b <= a) return null;
  const pts = stops.slice(a, b + 1).filter((s) => s.lat != null && s.lon != null).map((s) => [s.lat!, s.lon!] as [number, number]);
  return pts.length >= 2 ? pts : null;
}

/** A leg's timetable rows, boarding to alighting station by name: [name, lat, lon, arr, dep, day]. */
export async function legRows(trainNo: string, fromName: string, toName: string) {
  const stops = await loadTrain(trainNo).catch(() => null);
  if (!stops) return null;
  const a = stops.findIndex((s) => sameStation(s.name, fromName));
  const b = stops.findIndex((s, i) => i > a && sameStation(s.name, toName));
  if (a < 0 || b <= a) return null;
  return stops.slice(a, b + 1).map((s) => [s.name, s.lat, s.lon, s.arr, s.dep, s.day] as [string, number | null, number | null, string | null, string | null, number]);
}

/**
 * For each trip, the running path of each leg from the timetable, and the
 * coordinates of its stations, so maps draw the line the train really takes.
 */
export function useRailPaths(trips: { id: string; first: LegLike; second?: LegLike | null }[]) {
  const key = trips.map((t) => [t.id, t.first.trainNo, t.first.from, t.first.to, t.second?.trainNo, t.second?.from, t.second?.to].join('|')).join(';');
  const [out, setOut] = useState<{ paths: Record<string, ([number, number][] | null)[]>; places: Record<string, { lat: number; lon: number }> }>({ paths: {}, places: {} });
  useEffect(() => {
    let live = true;
    (async () => {
      const paths: Record<string, ([number, number][] | null)[]> = {};
      const places: Record<string, { lat: number; lon: number }> = {};
      for (const t of trips) {
        const legs = [t.first, ...(t.second ? [t.second] : [])];
        paths[t.id] = await Promise.all(legs.map((l) => railPath(l.trainNo, l.from, l.to)));
        paths[t.id].forEach((p, i) => {
          if (!p) return;
          places[legs[i].from] ??= { lat: p[0][0], lon: p[0][1] };
          places[legs[i].to] ??= { lat: p[p.length - 1][0], lon: p[p.length - 1][1] };
        });
      }
      if (live) setOut({ paths, places });
    })();
    return () => {
      live = false;
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return out;
}

interface LegLike {
  trainNo: string;
  from: string;
  to: string;
}
