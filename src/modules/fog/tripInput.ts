import type { ConnectionInput, Leg } from '../../../shared/fog';
import type { FogPoint } from '../../../shared/forecast';
import { parseJson, type Model } from '../../lib/amplify';

type Trip = Model<'Trip'>;

const leg = (l: NonNullable<Trip['second']>): Leg => ({
  trainNo: l.trainNo,
  from: l.from,
  to: l.to,
  scheduledDep: l.scheduledDep,
  scheduledArr: l.scheduledArr,
  delayMin: l.delayMin ?? undefined,
  delayUpdatedAt: l.delayUpdatedAt ?? undefined,
});

export const tripFog = (trip: Trip): FogPoint[] => parseJson<FogPoint[]>(trip.fogForecast) ?? [];

/** Where the journey ends: the connection's destination, or the direct train's. */
export const finalStop = (trip: Trip) => (trip.second ?? trip.first).to;

/**
 * A saved trip as input for assessConnection, including its fog forecast.
 * `shared` swaps in other riders' newer delay reports (see riders.ts).
 */
export function toInput(trip: Trip, shared: (l: Leg) => Leg = (l) => l): ConnectionInput {
  return {
    first: shared(leg(trip.first)),
    second: trip.second ? shared(leg(trip.second)) : null,
    transferMin: trip.transferMin,
    alternatives: (trip.alternatives ?? [])
      .filter((a): a is NonNullable<typeof a> => !!a)
      .map((a) => ({ trainNo: a.trainNo, scheduledDep: a.scheduledDep, delayMin: a.delayMin ?? undefined })),
    fog: tripFog(trip),
  };
}
