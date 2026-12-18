import { cleanestHours, haversineKm, hourlyFromMeasurements, nowcastAt, type HourlyPoint, type Reading } from '../../../shared/air';
import { refreshGround, type BiasState } from '../../../shared/forecast';
import { decideAirAlert, type AirAlertMemory } from '../../../shared/airAlert';
import { dataClient, listAll, must } from '../data-client';
import { notify } from '../notify';
import { pm25Forecast, pm25Now } from '../open-meteo';

const API = 'https://api.openaq.org/v3';
const PM25 = 2; // OpenAQ parameter id for PM2.5

// Pasted secrets can carry a trailing newline. 'not-set' is the placeholder
// stored until a real key is added.
const apiKey = () => (process.env.OPENAQ_API_KEY ?? '').trim();
const hasStations = () => !!apiKey() && apiKey() !== 'not-set';

async function openaq<T>(path: string): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    headers: { 'X-API-Key': apiKey() },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`OpenAQ ${res.status} on ${path}`);
  return res.json() as Promise<T>;
}

interface Location {
  id: number;
  name: string;
  coordinates: { latitude: number; longitude: number };
  sensors: { id: number; parameter: { id: number } }[];
}
interface Latest {
  sensorsId: number;
  value: number;
  datetime: { utc: string };
}
interface Hour {
  value: number;
  period: { datetimeFrom: { utc: string } };
}
interface Measurement {
  value: number;
  period: { datetimeFrom: { utc: string } };
}

// Several grounds often share stations; fetch each once per run.
const latestCache = new Map<number, Promise<Latest[]>>();
const hoursCache = new Map<number, Promise<HourlyPoint[]>>();

const latestFor = (locId: number) => {
  if (!latestCache.has(locId)) {
    latestCache.set(locId, openaq<{ results: Latest[] }>(`/locations/${locId}/latest`).then((r) => r.results));
  }
  return latestCache.get(locId)!;
};

const hoursFor = (sensorId: number) => {
  if (!hoursCache.has(sensorId)) {
    const from = new Date(Date.now() - 3 * 86_400_000).toISOString();
    hoursCache.set(
      sensorId,
      openaq<{ results: Hour[] }>(`/sensors/${sensorId}/hours?datetime_from=${from}&limit=100`)
        .then((r) => r.results.map((h) => ({ at: h.period.datetimeFrom.utc, pm25: h.value })))
        .catch(() => []),
    );
  }
  return hoursCache.get(sensorId)!;
};

// The last 13 hours of raw measurements, averaged into hours, for NowCast.
const recentCache = new Map<number, Promise<HourlyPoint[]>>();
const recentFor = (sensorId: number) => {
  if (!recentCache.has(sensorId)) {
    const from = new Date(Date.now() - 13 * 3_600_000).toISOString();
    recentCache.set(
      sensorId,
      openaq<{ results: Measurement[] }>(`/sensors/${sensorId}/measurements?datetime_from=${from}&limit=200`)
        .then((r) => hourlyFromMeasurements(r.results.map((m) => ({ start: m.period.datetimeFrom.utc, value: m.value }))))
        .catch(() => []),
    );
  }
  return recentCache.get(sensorId)!;
};

/** Nearby station readings and recent history, or nothing when stations aren't configured. */
async function stationData(g: { lat: number; lon: number }): Promise<{ readings: Reading[]; history: HourlyPoint[] }> {
  if (!hasStations()) return { readings: [], history: [] };
  const { results: locations } = await openaq<{ results: Location[] }>(
    `/locations?coordinates=${g.lat},${g.lon}&radius=25000&parameters_id=${PM25}&limit=8`,
  );
  const readings: Reading[] = [];
  let nearestSensor: number | undefined;
  for (const loc of locations) {
    const sensor = loc.sensors.find((s) => s.parameter.id === PM25);
    if (!sensor) continue;
    const latest = (await latestFor(loc.id)).find((l) => l.sensorsId === sensor.id);
    if (!latest) continue;
    nearestSensor ??= sensor.id;
    const lat = loc.coordinates.latitude;
    const lon = loc.coordinates.longitude;
    readings.push({
      stationId: String(loc.id),
      stationName: loc.name,
      pm25: latest.value,
      distanceKm: haversineKm(g, { lat, lon }),
      measuredAt: latest.datetime.utc,
      lat,
      lon,
      nowcast: nowcastAt(await recentFor(sensor.id), latest.datetime.utc),
    });
  }
  // The model at each station, so the stations can say how far off it is.
  const models = await pm25Now(readings.map((r) => ({ lat: r.lat!, lon: r.lon! }))).catch(() => readings.map(() => null));
  readings.forEach((r, i) => (r.model = models[i]));
  return { readings, history: nearestSensor ? await hoursFor(nearestSensor) : [] };
}

const parse = <T>(v: unknown): T | null => {
  if (v == null) return null;
  if (typeof v !== 'string') return v as T;
  try {
    return JSON.parse(v) as T;
  } catch {
    return null;
  }
};

// Runs on a schedule, and on demand from the app's refreshAir query.
// Forecasts come from Open-Meteo and need no key; station readings need OpenAQ.
export const handler = async (): Promise<boolean> => {
  latestCache.clear();
  hoursCache.clear();
  recentCache.clear();

  const client = await dataClient();
  const grounds = await listAll((nextToken) => client.models.Ground.list({ nextToken }));
  const now = new Date();

  for (const g of grounds) {
    try {
      const [stations, series] = await Promise.all([
        stationData(g).catch((err) => {
          console.error(`station data failed for ground ${g.id}`, err);
          return { readings: [] as Reading[], history: [] as HourlyPoint[] };
        }),
        pm25Forecast(g.lat, g.lon).catch((err) => {
          console.error(`forecast failed for ground ${g.id}`, err);
          return [];
        }),
      ]);

      const prevBias = parse<{ bias?: BiasState }>(g.forecast)?.bias ?? null;
      const { assessment, forecast } = refreshGround(stations.readings, series, prevBias, now);
      // Tell the owner about a playable window ahead, once, or that it fell through.
      const decision = decideAirAlert(parse<AirAlertMemory>(g.alertMemory), g.name, assessment, forecast, now);

      await must(
        client.models.Ground.update({
          id: g.id,
          latest: JSON.stringify(assessment),
          readings: JSON.stringify(stations.readings),
          cleanestHours: JSON.stringify(cleanestHours(stations.history)),
          forecast: forecast ? JSON.stringify(forecast) : null,
          latestAt: now.toISOString(),
          alertMemory: JSON.stringify(decision.memory),
        }),
        'update ground',
      );
      if (decision.send && g.owner) {
        await notify(client, g.owner, { source: 'air', title: decision.send.title, body: decision.send.body, refId: g.id }, { url: '/?tab=air', tag: `ground-${g.id}` });
      }
    } catch (err) {
      console.error(`air sync failed for ground ${g.id}`, err);
    }
  }
  return true;
};
