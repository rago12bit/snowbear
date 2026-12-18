import { assessConnection, decideAlert, type AlertMemory, type ConnectionInput, type Leg } from '../../../shared/fog';
import { valueAt, type FogPoint } from '../../../shared/forecast';
import { dataClient, listAll, must } from '../data-client';
import { notify } from '../notify';
import { geocodeIndia, visibilityForecast } from '../open-meteo';

const FOG_REFRESH_MS = 60 * 60_000;

/**
 * Forecast visibility at the origin around departure and at the interchange
 * around (delayed) arrival. Returns [] when places can't be found or the
 * forecast is unavailable; fog is a bonus signal, never a blocker.
 */
async function fogAlongFirstLeg(leg: Leg): Promise<FogPoint[]> {
  const arrival = new Date(Date.parse(leg.scheduledArr) + (leg.delayMin ?? 0) * 60_000).toISOString();
  const points: FogPoint[] = [];
  for (const [place, at] of [
    [leg.from, leg.scheduledDep],
    [leg.to, arrival],
  ] as const) {
    try {
      const where = await geocodeIndia(place);
      if (!where) continue;
      const vis = valueAt(await visibilityForecast(where.lat, where.lon), at);
      if (vis !== undefined) points.push({ place, at, visibilityM: Math.round(vis) });
    } catch (err) {
      console.warn(`fog forecast unavailable for ${place}`, err);
    }
  }
  return points;
}

interface LiveStatus {
  delayMin: number;
  updatedAt: string;
}

/** Live delay for a train, if a status source is configured and answers. */
async function liveStatus(trainNo: string): Promise<LiveStatus | undefined> {
  const base = process.env.TRAIN_STATUS_URL;
  if (!base) return undefined;
  try {
    const res = await fetch(`${base.replace(/\/$/, '')}/${encodeURIComponent(trainNo)}`, {
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return undefined;
    const body = (await res.json()) as Partial<LiveStatus>;
    return typeof body.delayMin === 'number' && body.updatedAt
      ? { delayMin: body.delayMin, updatedAt: body.updatedAt }
      : undefined;
  } catch {
    return undefined; // patchy feed: keep the last known figure
  }
}

const parseJson = (v: unknown) => (typeof v === 'string' ? JSON.parse(v) : v);

async function refresh(leg: Leg): Promise<Leg> {
  const live = await liveStatus(leg.trainNo);
  return live ? { ...leg, delayMin: live.delayMin, delayUpdatedAt: live.updatedAt } : leg;
}

// Runs on a schedule, and on demand from the app's checkTrips query.
export const handler = async (): Promise<boolean> => {
  const client = await dataClient();
  const now = new Date();
  const trips = await listAll((nextToken) =>
    client.models.Trip.list({ filter: { active: { ne: false } }, nextToken }),
  );

  for (const trip of trips) {
    // Archive journeys an hour after the connection left, or after a direct train got in.
    const over = trip.second
      ? Date.parse(trip.second.scheduledDep)
      : Date.parse(trip.first.scheduledArr) + (trip.first.delayMin ?? 0) * 60_000;
    if (over < now.getTime() - 3_600_000) {
      await must(client.models.Trip.update({ id: trip.id, active: false }), 'archive trip');
      continue;
    }

    const first = await refresh(trip.first as Leg);
    const stale = !trip.fogCheckedAt || now.getTime() - Date.parse(trip.fogCheckedAt) > FOG_REFRESH_MS;
    const fog = stale ? await fogAlongFirstLeg(first) : ((parseJson(trip.fogForecast) as FogPoint[] | null) ?? []);

    const input: ConnectionInput = {
      first,
      second: trip.second ? await refresh(trip.second as Leg) : null,
      fog,
      transferMin: trip.transferMin,
      alternatives: (trip.alternatives ?? []).filter((a): a is NonNullable<typeof a> => !!a).map((a) => ({
        trainNo: a.trainNo,
        scheduledDep: a.scheduledDep,
        delayMin: a.delayMin ?? undefined,
      })),
    };
    const result = assessConnection(input, now);
    // Journeys from before alert memory: start from the level they were last shown.
    const memory = (parseJson(trip.alertMemory) as AlertMemory | null) ?? (trip.lastLevel ? { told: trip.lastLevel } : null);
    const decision = decideAlert(memory, result, input, now);

    await must(
      client.models.Trip.update({
        id: trip.id,
        first: input.first,
        second: input.second,
        lastLevel: result.level,
        lastMessage: result.message,
        checkedAt: now.toISOString(),
        alertMemory: JSON.stringify(decision.memory),
        ...(stale ? { fogForecast: JSON.stringify(fog), fogCheckedAt: now.toISOString() } : {}),
      }),
      'update trip',
    );

    if (decision.send && trip.owner) {
      await notify(
        client,
        trip.owner,
        { source: 'fog', title: decision.send.title, body: decision.send.body, refId: trip.id },
        { url: '/?tab=fog', tag: `trip-${trip.id}` },
      );
    }
  }
  return true;
};
