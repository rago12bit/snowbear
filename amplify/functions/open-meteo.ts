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

export { geocodeIndia } from '../../shared/geocode';
