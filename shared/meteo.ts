// Open-Meteo hourly forecasts (open source, no key). Used by the backend
// functions and by the app's time slider.
// Data: Open-Meteo.com, CC BY 4.0.

import type { HourValue } from './forecast.ts';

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

/** The CAMS model's PM2.5 right now at each point, in one request. */
export async function pm25Now(points: { lat: number; lon: number }[]): Promise<(number | null)[]> {
  if (points.length === 0) return [];
  const lat = points.map((p) => p.lat.toFixed(3)).join(',');
  const lon = points.map((p) => p.lon.toFixed(3)).join(',');
  const res = await fetch(`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}&current=pm2_5`, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Open-Meteo ${res.status} for current pm2_5`);
  const body = (await res.json()) as { current?: { pm2_5?: number | null } } | { current?: { pm2_5?: number | null } }[];
  return (Array.isArray(body) ? body : [body]).map((b) => (typeof b.current?.pm2_5 === 'number' ? b.current.pm2_5 : null));
}

/** Hourly visibility (metres), today and tomorrow. */
export const visibilityForecast = (lat: number, lon: number) =>
  hourly(
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=visibility&forecast_days=2&timeformat=unixtime`,
    'visibility',
  );


/** Hourly PM2.5 for the past two days and the next two. */
export const pm25Span = (lat: number, lon: number) =>
  hourly(
    `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}&hourly=pm2_5&past_days=2&forecast_days=2&timeformat=unixtime`,
    'pm2_5',
  );

/** Hourly wind at each point, past two days and next two: eastward and northward m/s. */
export interface WindSeries {
  lat: number;
  lon: number;
  times: number[];
  u: number[];
  v: number[];
}

export async function windGrid(points: { lat: number; lon: number }[]): Promise<WindSeries[]> {
  const lat = points.map((p) => p.lat.toFixed(3)).join(',');
  const lon = points.map((p) => p.lon.toFixed(3)).join(',');
  const res = await fetch(
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=wind_speed_10m,wind_direction_10m&wind_speed_unit=ms&past_days=2&forecast_days=2&timeformat=unixtime`,
    { signal: AbortSignal.timeout(10_000) },
  );
  if (!res.ok) throw new Error(`Open-Meteo ${res.status} for wind`);
  const body = (await res.json()) as Hourly | Hourly[];
  const all = Array.isArray(body) ? body : [body];
  return all.map((b, i) => {
    const speed = b.hourly.wind_speed_10m ?? [];
    const dir = b.hourly.wind_direction_10m ?? [];
    // Direction is where the wind comes from, clockwise from north.
    const rad = (j: number) => ((dir[j] ?? 0) * Math.PI) / 180;
    return {
      lat: points[i].lat,
      lon: points[i].lon,
      times: b.hourly.time.map((t) => t * 1000),
      u: b.hourly.time.map((_, j) => -(speed[j] ?? 0) * Math.sin(rad(j))),
      v: b.hourly.time.map((_, j) => -(speed[j] ?? 0) * Math.cos(rad(j))),
    };
  });
}
