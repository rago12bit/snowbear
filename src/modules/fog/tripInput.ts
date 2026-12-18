import type { ConnectionInput, Leg } from '../../../shared/fog';
import type { FogPoint } from '../../../shared/forecast';
import { parseJson, type Model } from '../../lib/amplify';

type Trip = Model<'Trip'>;

const leg = (l: Trip['first']): Leg => ({
  trainNo: l.trainNo,
  from: l.from,
  to: l.to,
  scheduledDep: l.scheduledDep,
  scheduledArr: l.scheduledArr,
  delayMin: l.delayMin ?? undefined,
  delayUpdatedAt: l.delayUpdatedAt ?? undefined,
});

export const tripFog = (trip: Trip): FogPoint[] => parseJson<FogPoint[]>(trip.fogForecast) ?? [];

/** A saved trip as input for assessConnection, including its fog forecast. */
export function toInput(trip: Trip): ConnectionInput {
  return {
    first: leg(trip.first),
    second: leg(trip.second),
    transferMin: trip.transferMin,
    alternatives: (trip.alternatives ?? [])
      .filter((a): a is NonNullable<typeof a> => !!a)
      .map((a) => ({ trainNo: a.trainNo, scheduledDep: a.scheduledDep, delayMin: a.delayMin ?? undefined })),
    fog: tripFog(trip),
  };
}
