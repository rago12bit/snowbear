import type { ConnectionAssessment } from '../../../shared/fog';
import { pointAlong, smoothPath, whereAt, type LatLon, type TimedLeg } from '../../../shared/route';
import type { Model } from '../../lib/amplify';
import { SIGNAL } from '../../lib/ui';

type Trip = Model<'Trip'>;
type Places = Record<string, { lat: number; lon: number } | null | undefined>;

const MIN = 60_000;

export interface TripRoute {
  /** Curved track for each leg; leg 2 starts where leg 1 ends. */
  legs: LatLon[][];
  /** When each leg actually runs: the first with its delay, the second being the train you'll really catch. */
  timed: TimedLeg[];
  /** Plan B in place of the booked connection. */
  replan: boolean;
}

export function tripRoute(trip: Trip, live: ConnectionAssessment, places: Places): TripRoute | null {
  const names = trip.second ? [trip.first.from, trip.first.to, trip.second.to] : [trip.first.from, trip.first.to];
  const stops = names.map((n) => places[n]);
  if (!stops[0] || !stops[1]) return null;
  const known = stops.filter((p): p is { lat: number; lon: number } => !!p).map((p) => [p.lat, p.lon] as LatLon);
  const { points, stopIndex } = smoothPath(known);
  const legs = [points.slice(0, stopIndex[1] + 1)];
  if (stopIndex.length > 2) legs.push(points.slice(stopIndex[1]));

  const timed: TimedLeg[] = [
    {
      trainNo: trip.first.trainNo,
      dep: Date.parse(trip.first.scheduledDep),
      arr: Date.parse(trip.first.scheduledArr) + (trip.first.delayMin ?? 0) * MIN,
    },
  ];
  let replan = false;
  if (!trip.second) return { legs, timed, replan };
  const sDep = Date.parse(trip.second.scheduledDep) + (trip.second.delayMin ?? 0) * MIN;
  const sArr = Date.parse(trip.second.scheduledArr) + (trip.second.delayMin ?? 0) * MIN;
  if (live.level !== 'missed') timed.push({ trainNo: trip.second.trainNo, dep: sDep, arr: sArr });
  else if (live.nextOption) {
    replan = true;
    const dep = Date.parse(live.nextOption.scheduledDep) + (live.nextOption.delayMin ?? 0) * MIN;
    timed.push({ trainNo: live.nextOption.trainNo, dep, arr: dep + (sArr - sDep) });
  }
  return { legs, timed, replan };
}

/** Where the traveller is at a moment, and how to draw them. */
export function trainAt(route: TripRoute, live: ConnectionAssessment, ms: number) {
  const timed = route.timed.slice(0, route.legs.length);
  const w = whereAt(timed, ms);
  const [lat, lon] = pointAlong(route.legs[w.leg], w.frac);
  const color = w.leg === 0 ? SIGNAL[live.level] : route.replan ? SIGNAL.tight : SIGNAL.safe;
  return { lat, lon, ...w, color };
}
