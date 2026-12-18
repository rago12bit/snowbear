// Open-Meteo (open-source weather and air-quality APIs, no key needed).
// Data: Open-Meteo.com, CC BY 4.0.

import type { HourValue } from '../../shared/forecast';

interface Hourly {
  hourly: { time: number[] } & Record<string, (number | null)[]>;
}

async function hourly(url: string, field: string): Promise<HourValue[]> {
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Open-Meteo ${res.status} for ${field}`);
  const body = (await res.json()) as Hourly;
  const values = body.hourly[field] ?? [];
  return body.hourly.time
    .map((t, i) => ({ at: new Date(t * 1000).toISOString(), value: values[i] }))
    .filter((h): h is HourValue => typeof h.value === 'number');
}

/** Hourly PM2.5 (µg/m³), today and tomorrow, from the CAMS air-quality model. */
export const pm25Forecast = (lat: number, lon: number) =>
  hourly(
    `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}&hourly=pm2_5&forecast_days=2&timeformat=unixtime`,
    'pm2_5',
  );

/** Hourly visibility (metres), today and tomorrow. */
export const visibilityForecast = (lat: number, lon: number) =>
  hourly(
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=visibility&forecast_days=2&timeformat=unixtime`,
    'visibility',
  );

const geoCache = new Map<string, { lat: number; lon: number } | null>();

// "Kanpur Central", "Agra Cantt", "Howrah Jn" -> the town the geocoder knows.
const STATION_WORDS = /\b(railway station|station|central|junction|jn|jct|cantt|cantonment|city|terminus|terminal|rs)\b\.?/gi;

/** Coordinates for an Indian place or station name, or null if not found. */
export async function geocodeIndia(name: string): Promise<{ lat: number; lon: number } | null> {
  const key = name.trim().toLowerCase();
  if (geoCache.has(key)) return geoCache.get(key)!;

  const tries = [name.trim(), name.replace(STATION_WORDS, '').replace(/\s+/g, ' ').trim()].filter(
    (v, i, a) => v && a.indexOf(v) === i,
  );
  let found: { lat: number; lon: number } | null = null;
  for (const q of tries) {
    const res = await fetch(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=1&countryCode=IN`,
      { signal: AbortSignal.timeout(5000) },
    );
    if (!res.ok) continue;
    const r = ((await res.json()) as { results?: { latitude: number; longitude: number }[] }).results?.[0];
    if (r) {
      found = { lat: r.latitude, lon: r.longitude };
      break;
    }
  }
  geoCache.set(key, found);
  return found;
}
