import { assessGround, categorise, chanceUnder, type GroundAssessment, type Reading } from './air.ts';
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
 * Kept for older stored forecasts; new ones carry a Kalman-filtered bias.
 */
export function biasFactor(stationPm25: number | null | undefined, modelNowPm25: number | undefined): number {
  if (!stationPm25 || !modelNowPm25 || modelNowPm25 <= 0) return 1;
  return Math.min(3, Math.max(0.5, stationPm25 / modelNowPm25));
}

// ---------- Learning the model's bias over time ----------
//
// A Kalman filter on the log of (stations / model), after Delle Monache and
// NOAA/NCAR's work on bias-correcting ozone and PM2.5 forecasts, where it beat
// a running mean. Each refresh, the filter's belief drifts a little (the bias
// can change), then moves toward the newest station-based estimate by how
// much it trusts that estimate against itself.

export interface BiasState {
  /** ln(stations / model) */
  x: number;
  /** Variance of that belief. */
  p: number;
  at: string;
}

/** How fast the bias may change, per hour (log-scale variance). */
const BIAS_DRIFT_PER_H = 0.004;
/** Belief before any station has been seen: no bias, quite unsure. */
const BIAS_PRIOR: Omit<BiasState, 'at'> = { x: 0, p: 0.3 };

export function updateBias(prev: BiasState | null | undefined, seen: { x: number; variance: number } | null, now = new Date()): BiasState {
  const hours = prev ? Math.max(0, (now.getTime() - Date.parse(prev.at)) / 3_600_000) : 0;
  let x = prev?.x ?? BIAS_PRIOR.x;
  let p = Math.min(BIAS_PRIOR.p, (prev?.p ?? BIAS_PRIOR.p) + BIAS_DRIFT_PER_H * hours);
  if (seen) {
    const gain = p / (p + seen.variance);
    x += gain * (seen.x - x);
    p *= 1 - gain;
  }
  return { x: Math.round(x * 1000) / 1000, p: Math.round(p * 10000) / 10000, at: now.toISOString() };
}

/** The bias correction fades toward the raw model this many hours ahead (e-folding). */
const BIAS_FADE_H = 36;
/** Extra log-scale variance per hour of lead time. */
const LEAD_VAR_PER_H = 0.006;
/** Log-scale variance of the model itself where the bias is known exactly. */
const MODEL_VAR = 0.03;

/** Correction and log spread for a forecast hour `leadH` ahead. */
export function correction(bias: BiasState, leadH: number) {
  const fade = Math.exp(-Math.max(0, leadH) / BIAS_FADE_H);
  const sd = Math.sqrt(MODEL_VAR + bias.p * fade * fade + LEAD_VAR_PER_H * Math.max(0, leadH) + (1 - fade) * BIAS_PRIOR.p * 0.5);
  return { factor: Math.exp(bias.x * fade), sd };
}

export interface AirWindow {
  start: string;
  end: string;
  /** Most likely PM2.5 over the window. */
  pm25: number;
  low?: number;
  high?: number;
  /** Chance the window stays Satisfactory or better (PM2.5 60 or under). */
  chanceClean?: number;
}

const istHour = (iso: string) => new Date(Date.parse(iso) + 5.5 * 3_600_000).getUTCHours();

/**
 * Cleanest upcoming daytime windows. Looks `hours` ahead from `now`, only at
 * windows that start and end between 6 AM and 7 PM IST, and returns up to
 * `take` non-overlapping windows, cleanest first. With a bias state, each
 * window carries its likely range and its chance of staying clean.
 */
export function bestWindows(
  series: HourValue[],
  { now = new Date(), hours = 36, length = 2, take = 3, factor = 1, bias = null as BiasState | null } = {},
): AirWindow[] {
  const from = now.getTime() - 30 * 60_000;
  const to = now.getTime() + hours * 3_600_000;
  const upcoming = series
    .filter((h) => Date.parse(h.at) >= from && Date.parse(h.at) <= to)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));

  const candidates: (AirWindow & { idx: number; score: number })[] = [];
  for (let i = 0; i + length <= upcoming.length; i++) {
    const slice = upcoming.slice(i, i + length);
    const contiguous = Date.parse(slice[slice.length - 1].at) - Date.parse(slice[0].at) === (length - 1) * 3_600_000;
    const startH = istHour(slice[0].at);
    const endH = startH + length;
    if (!contiguous || startH < 6 || endH > 19) continue;
    const start = slice[0].at;
    const end = new Date(Date.parse(slice[0].at) + length * 3_600_000).toISOString();
    if (bias) {
      const leadH = (Date.parse(start) - now.getTime()) / 3_600_000;
      const { factor: k, sd } = correction(bias, leadH);
      const pm25 = Math.round((slice.reduce((s, h) => s + h.value, 0) / length) * k);
      const window = { start, end, pm25, low: Math.round(pm25 * Math.exp(-1.2816 * sd)), high: Math.round(pm25 * Math.exp(1.2816 * sd)), chanceClean: chanceUnder(pm25, sd, 60) };
      // Rank by the upper quartile: a slightly dirtier but surer window beats a hopeful one.
      candidates.push({ ...window, idx: i, score: pm25 * Math.exp(0.674 * sd) });
    } else {
      const pm25 = Math.round((slice.reduce((s, h) => s + h.value, 0) / length) * factor);
      candidates.push({ idx: i, start, end, pm25, score: pm25 });
    }
  }

  const picked: typeof candidates = [];
  for (const c of candidates.sort((a, b) => a.score - b.score)) {
    if (picked.every((p) => Math.abs(p.idx - c.idx) >= length)) picked.push(c);
    if (picked.length === take) break;
  }
  return picked.map(({ idx: _idx, score: _score, ...w }) => w);
}

/** What the app stores on a ground after a forecast refresh. */
export interface AirForecast {
  /** Hourly most likely PM2.5, bias-corrected, for the next 24 hours. */
  next24: HourValue[];
  /** The same hours' 8-in-10 range, when known. */
  low24?: number[];
  high24?: number[];
  windows: AirWindow[];
  /** The correction applied now (stations / model). */
  factor: number;
  bias?: BiasState;
  /** Set when the nearest monitor's own forecast was blended in (see `blendStation`). */
  station?: { name: string; weight: number };
  source: 'open-meteo';
  fetchedAt: string;
}

/**
 * The next day's air at a ground: the model, corrected by the learned bias,
 * fading back to the raw model with lead time as the range widens.
 */
export function buildAirForecast(series: HourValue[], bias: BiasState, now = new Date()): AirForecast {
  const start = now.getTime() - 30 * 60_000;
  const hours = series.filter((h) => Date.parse(h.at) >= start && Date.parse(h.at) < now.getTime() + 24 * 3_600_000);
  const next24: HourValue[] = [];
  const low24: number[] = [];
  const high24: number[] = [];
  for (const h of hours) {
    const { factor, sd } = correction(bias, (Date.parse(h.at) - now.getTime()) / 3_600_000);
    const v = h.value * factor;
    next24.push({ at: h.at, value: Math.round(v) });
    low24.push(Math.round(v * Math.exp(-1.2816 * sd)));
    high24.push(Math.round(v * Math.exp(1.2816 * sd)));
  }
  return {
    next24,
    low24,
    high24,
    windows: bestWindows(series, { now, bias }),
    factor: Math.round(Math.exp(bias.x) * 100) / 100,
    bias,
    source: 'open-meteo',
    fetchedAt: now.toISOString(),
  };
}

// ---------- A learned forecast from the nearest monitor ----------
//
// Chronos-Bolt, Amazon's pretrained time-series model, forecasts the nearest
// air monitor's next day from its own last three days. Replayed over three
// weeks of Delhi's 63 monitors, blending it 70/30 with the corrected model
// cut the 24-hour forecast's error from 43 to 34 µg/m³ and called the right
// AQI band 57% of the time against 48%. The weight was fitted on the weeks
// before and held up at every lead time.

export interface StationForecast {
  station: string;
  /** The monitor's latest hour; q50[i] is the hour i + 1 after it. */
  from: string;
  q50: number[];
}

export const STATION_WEIGHT = 0.7;

/**
 * A monitor's last `n` hours, one value per hour ending at its latest hour,
 * null where it has none: what the forecaster reads. OpenAQ labels an hour
 * by its start; each is placed at the hour it centres on. Null when the
 * monitor has gone quiet or too many hours are missing to trust.
 */
export function stationContext(history: { at: string; pm25: number }[], now = new Date(), n = 72): { from: string; values: (number | null)[] } | null {
  const H = 3_600_000;
  const byHour = new Map<number, number>();
  for (const p of history) if (p.pm25 > 0 && p.pm25 < 1500) byHour.set(Math.round((Date.parse(p.at) + H / 2) / H), p.pm25);
  if (!byHour.size) return null;
  const last = Math.max(...byHour.keys());
  if (last * H < now.getTime() - 4 * H) return null;
  const values = Array.from({ length: n }, (_, i) => byHour.get(last - n + 1 + i) ?? null);
  if (values.filter((v) => v === null).length > n / 4) return null;
  return { from: new Date(last * H).toISOString(), values };
}

/**
 * The model series with the monitor's forecast blended into the hours it
 * covers, in log space, after the bias correction. Returned as a series of
 * the same shape (divided back by the correction), so the forecast, the
 * windows and the chart built from it all carry the blend.
 */
export function blendStation(series: HourValue[], bias: BiasState, sf: StationForecast, now = new Date()): HourValue[] {
  const from = Date.parse(sf.from);
  return series.map((h) => {
    const lead = Math.round((Date.parse(h.at) - from) / 3_600_000);
    const c = lead >= 1 ? sf.q50[lead - 1] : undefined;
    if (!c || !(c > 0)) return h;
    const { factor } = correction(bias, (Date.parse(h.at) - now.getTime()) / 3_600_000);
    const blended = Math.exp(STATION_WEIGHT * Math.log(Math.max(1, c)) + (1 - STATION_WEIGHT) * Math.log(Math.max(1, h.value * factor)));
    return { at: h.at, value: Math.round((blended / factor) * 10) / 10 };
  });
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

/**
 * One refresh of a ground: estimate the air now from stations and the model,
 * teach the bias filter what the stations said, and forecast the next day.
 * With no station in reach, the model is corrected by the bias learned before.
 */
export function refreshGround(
  readings: Reading[],
  series: HourValue[],
  prevBias: BiasState | null | undefined,
  now = new Date(),
  station: StationForecast | null = null,
): { assessment: GroundAssessment; forecast: AirForecast | null } {
  const modelHere = valueAt(series, now.toISOString()) ?? null;
  // What the filter believes about the model's error by now, before today's stations.
  const before = updateBias(prevBias, null, now);
  let assessment = assessGround(readings, now, modelHere, before);
  // The kriged estimate already blends in the prior, so it becomes the new belief directly.
  const bias: BiasState =
    modelHere && assessment.pm25 !== null && assessment.method === 'stations+model' && assessment.spread != null
      ? { x: Math.round(Math.log(assessment.pm25 / modelHere) * 1000) / 1000, p: Math.round(Math.max(0.002, assessment.spread ** 2 - 0.02) * 10000) / 10000, at: now.toISOString() }
      : modelHere && assessment.pm25 !== null && assessment.method === 'stations' && assessment.spread != null
        ? updateBias(prevBias, { x: Math.log(assessment.pm25 / modelHere), variance: assessment.spread ** 2 }, now)
        : before;
  if (assessment.method === 'model' && modelHere && prevBias) {
    const { factor, sd } = correction(bias, 0);
    const pm25 = Math.round(modelHere * factor);
    assessment = {
      ...assessment,
      pm25,
      low: Math.round(pm25 * Math.exp(-1.2816 * sd)),
      high: Math.round(pm25 * Math.exp(1.2816 * sd)),
      spread: Math.round(sd * 1000) / 1000,
      chanceClean: chanceUnder(pm25, sd, 60),
      category: categorise(pm25),
      confidence: sd < 0.2 ? 'high' : sd < 0.38 ? 'medium' : 'low',
      factors: [{ kind: 'model', pm25: Math.round(modelHere), vsModel: Math.round(factor * 100) / 100 }],
      note: 'No station in reach now; the model, corrected by what nearby stations showed on earlier refreshes.',
    };
  }
  if (!series.length) return { assessment, forecast: null };
  if (!station) return { assessment, forecast: buildAirForecast(series, bias, now) };
  const forecast = buildAirForecast(blendStation(series, bias, station, now), bias, now);
  return { assessment, forecast: { ...forecast, station: { name: station.station, weight: STATION_WEIGHT } } };
}

/** The factor to scale a ground's raw model series by: the learned bias, or for older data the ratio now. */
/**
 * The model's hour-by-hour series at a ground, corrected the way the forecast
 * is: at now it equals the station-corrected reading shown on the card, and
 * ahead of now the correction fades back to the model as the forecast's does
 * (see `correction`), so the chart, the card and the clean windows agree.
 */
export function correctedSeries(
  assessment: GroundAssessment | null | undefined,
  forecast: AirForecast | null | undefined,
  series: HourValue[],
  nowMs: number,
): HourValue[] {
  const modelNow = valueAtSmooth(series, nowMs);
  const x =
    assessment?.pm25 != null && modelNow
      ? Math.log(Math.max(1, assessment.pm25) / Math.max(1, modelNow))
      : forecast?.bias
        ? forecast.bias.x
        : null;
  if (x === null) return series;
  // With a monitor's forecast blended in, the hours ahead follow the stored
  // forecast, easing in over two hours from the reading now.
  const blended = forecast?.station ? new Map(forecast.next24.map((h) => [Math.round(Date.parse(h.at) / 3_600_000), h.value])) : null;
  return series.map((h) => {
    const leadH = (Date.parse(h.at) - nowMs) / 3_600_000;
    const fade = leadH <= 0 ? 1 : Math.exp(-leadH / BIAS_FADE_H);
    const value = h.value * Math.exp(x * fade);
    const ahead = leadH > 0 ? blended?.get(Math.round(Date.parse(h.at) / 3_600_000)) : undefined;
    return { at: h.at, value: ahead === undefined ? value : value + Math.min(1, leadH / 2) * (ahead - value) };
  });
}

export function seriesFactor(assessment: GroundAssessment | null | undefined, forecast: AirForecast | null | undefined, series: HourValue[], nowMs: number): number {
  if (forecast?.bias) return Math.exp(forecast.bias.x);
  return assessment?.pm25 == null ? 1 : biasFactor(assessment.pm25, valueAtSmooth(series, nowMs));
}
