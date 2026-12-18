// Forecast helpers for model data (Open-Meteo): PM2.5 windows and fog visibility.

export interface HourValue {
  /** ISO timestamp of the hour */
  at: string;
  value: number;
}

// ---------- Fog ----------

/** India Meteorological Department fog categories, by visibility in metres. */
export type FogLevel = 'none' | 'shallow' | 'moderate' | 'dense' | 'very dense';

export function fogLevel(visibilityM: number): FogLevel {
  if (visibilityM < 50) return 'very dense';
  if (visibilityM < 200) return 'dense';
  if (visibilityM < 500) return 'moderate';
  if (visibilityM < 1000) return 'shallow';
  return 'none';
}

/** Extra minutes of doubt to add to a train's arrival when fog is forecast. */
export function fogPenaltyMin(visibilityM: number): number {
  return { none: 0, shallow: 5, moderate: 10, dense: 20, 'very dense': 30 }[fogLevel(visibilityM)];
}

/** Value of the forecast hour closest to `iso`, if one is within 90 minutes. */
export function valueAt(series: HourValue[], iso: string): number | undefined {
  const t = Date.parse(iso);
  let best: HourValue | undefined;
  for (const h of series) {
    if (!best || Math.abs(Date.parse(h.at) - t) < Math.abs(Date.parse(best.at) - t)) best = h;
  }
  return best && Math.abs(Date.parse(best.at) - t) <= 90 * 60_000 ? best.value : undefined;
}

/** Fog forecast at one place and time, as stored on a trip. */
export interface FogPoint {
  place: string;
  at: string;
  visibilityM: number;
}

// ---------- Air ----------

/**
 * Model forecasts are coarse (tens of km). When a trusted station reading
 * exists, scale the forecast so "now" matches it, within sane limits.
 */
export function biasFactor(stationPm25: number | null | undefined, modelNowPm25: number | undefined): number {
  if (!stationPm25 || !modelNowPm25 || modelNowPm25 <= 0) return 1;
  return Math.min(3, Math.max(0.5, stationPm25 / modelNowPm25));
}

export interface AirWindow {
  start: string;
  end: string;
  pm25: number;
}

const istHour = (iso: string) => new Date(Date.parse(iso) + 5.5 * 3_600_000).getUTCHours();

/**
 * Cleanest upcoming daytime windows. Looks `hours` ahead from `now`, only at
 * windows that start and end between 6 AM and 7 PM IST, and returns up to
 * `take` non-overlapping windows, cleanest first.
 */
export function bestWindows(
  series: HourValue[],
  { now = new Date(), hours = 36, length = 2, take = 3, factor = 1 } = {},
): AirWindow[] {
  const from = now.getTime() - 30 * 60_000;
  const to = now.getTime() + hours * 3_600_000;
  const upcoming = series
    .filter((h) => Date.parse(h.at) >= from && Date.parse(h.at) <= to)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));

  const candidates: (AirWindow & { idx: number })[] = [];
  for (let i = 0; i + length <= upcoming.length; i++) {
    const slice = upcoming.slice(i, i + length);
    const contiguous = Date.parse(slice[slice.length - 1].at) - Date.parse(slice[0].at) === (length - 1) * 3_600_000;
    const startH = istHour(slice[0].at);
    const endH = startH + length;
    if (!contiguous || startH < 6 || endH > 19) continue;
    const avg = slice.reduce((s, h) => s + h.value, 0) / length;
    candidates.push({
      idx: i,
      start: slice[0].at,
      end: new Date(Date.parse(slice[0].at) + length * 3_600_000).toISOString(),
      pm25: Math.round(avg * factor),
    });
  }

  const picked: (AirWindow & { idx: number })[] = [];
  for (const c of candidates.sort((a, b) => a.pm25 - b.pm25)) {
    if (picked.every((p) => Math.abs(p.idx - c.idx) >= length)) picked.push(c);
    if (picked.length === take) break;
  }
  return picked.map(({ idx: _idx, ...w }) => w);
}

/** What the app stores on a ground after a forecast refresh. */
export interface AirForecast {
  /** Hourly PM2.5, already bias-corrected, for the next 24 hours. */
  next24: HourValue[];
  windows: AirWindow[];
  factor: number;
  source: 'open-meteo';
  fetchedAt: string;
}

export function buildAirForecast(series: HourValue[], stationPm25: number | null | undefined, now = new Date()): AirForecast {
  const factor = biasFactor(stationPm25, valueAt(series, now.toISOString()));
  const start = now.getTime() - 30 * 60_000;
  const next24 = series
    .filter((h) => Date.parse(h.at) >= start && Date.parse(h.at) < now.getTime() + 24 * 3_600_000)
    .map((h) => ({ at: h.at, value: Math.round(h.value * factor) }));
  return { next24, windows: bestWindows(series, { now, factor }), factor, source: 'open-meteo', fetchedAt: now.toISOString() };
}

/** The value at any moment, blended linearly between the hours either side. */
export function valueAtSmooth(series: HourValue[], ms: number): number | undefined {
  if (series.length === 0) return undefined;
  let before: HourValue | undefined;
  let after: HourValue | undefined;
  for (const h of series) {
    const at = Date.parse(h.at);
    if (at <= ms && (!before || at > Date.parse(before.at))) before = h;
    if (at >= ms && (!after || at < Date.parse(after.at))) after = h;
  }
  const near = (h: HourValue) => Math.abs(Date.parse(h.at) - ms) <= 90 * 60_000;
  if (before && after) {
    const a = Date.parse(before.at);
    const b = Date.parse(after.at);
    return b === a ? before.value : before.value + ((after.value - before.value) * (ms - a)) / (b - a);
  }
  const edge = before ?? after!;
  return near(edge) ? edge.value : undefined;
}
