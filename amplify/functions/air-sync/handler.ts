import { assessGround, cleanestHours, haversineKm, type HourlyPoint, type Reading } from '../../../shared/air';
import { dataClient, listAll, must } from '../data-client';

const API = 'https://api.openaq.org/v3';
const PM25 = 2; // OpenAQ parameter id for PM2.5

// Pasted secrets can carry a trailing newline.
const apiKey = () => (process.env.OPENAQ_API_KEY ?? '').trim();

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

// Runs on a schedule, and on demand from the app's refreshAir query.
export const handler = async (): Promise<boolean> => {
  // 'not-set' is the placeholder stored until a real key is added.
  const key = apiKey();
  if (!key || key === 'not-set') {
    console.warn('OPENAQ_API_KEY not set; skipping air sync');
    return false;
  }
  latestCache.clear();
  hoursCache.clear();

  const client = await dataClient();
  const grounds = await listAll((nextToken) => client.models.Ground.list({ nextToken }));
  const now = new Date();

  for (const g of grounds) {
    try {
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
        readings.push({
          stationId: String(loc.id),
          stationName: loc.name,
          pm25: latest.value,
          distanceKm: haversineKm(g, { lat: loc.coordinates.latitude, lon: loc.coordinates.longitude }),
          measuredAt: latest.datetime.utc,
        });
      }

      const assessment = assessGround(readings, now);
      const history = nearestSensor ? await hoursFor(nearestSensor) : [];

      await must(
        client.models.Ground.update({
          id: g.id,
          latest: JSON.stringify(assessment),
          readings: JSON.stringify(readings),
          cleanestHours: JSON.stringify(cleanestHours(history)),
          latestAt: now.toISOString(),
        }),
        'update ground',
      );
    } catch (err) {
      console.error(`air sync failed for ground ${g.id}`, err);
    }
  }
  return true;
};
