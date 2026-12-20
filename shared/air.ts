// Compare outdoor spots during smog when stations are uneven: some next door,
// some far away, some hours out of date.

export interface Reading {
  stationId: string;
  stationName: string;
  /** Latest hourly PM2.5 in µg/m³ */
  pm25: number;
  distanceKm: number;
  measuredAt: string;
  lat?: number;
  lon?: number;
  /** EPA NowCast over the station's last 12 hours, when it has enough of them. */
  nowcast?: number | null;
  /** The CAMS model's PM2.5 at the station for the same hour. */
  model?: number | null;
  /** How many hours in a row, to its latest, the station has reported exactly the same value. */
  stuckH?: number | null;
}

export type Confidence = 'high' | 'medium' | 'low';

/** How the estimate for a ground was made. */
export type AirMethod = 'stations+model' | 'stations' | 'model' | 'none';

/** One input to a ground's estimate, for "how this is worked out". */
export interface AirFactor {
  kind: 'station' | 'model';
  name?: string;
  pm25: number;
  /** What the station's reading is compared with the model there, as a ratio. */
  vsModel?: number;
  km?: number;
  ageMin?: number;
  /** Share of the estimate this input carries, 0 to 1. */
  weight?: number;
  nowcast?: boolean;
}

export interface GroundAssessment {
  /** Most likely PM2.5 (µg/m³). */
  pm25: number | null;
  /** 8 times in 10 the true value is between low and high. */
  low?: number | null;
  high?: number | null;
  /** Spread on the log scale (standard deviation); what the range comes from. */
  spread?: number | null;
  /** Chance the air is Satisfactory or better (PM2.5 60 or under). */
  chanceClean?: number | null;
  method?: AirMethod;
  factors?: AirFactor[];
  category: Category | 'unknown';
  confidence: Confidence;
  nearestKm: number | null;
  freshestAgeMin: number | null;
  stationsUsed: number;
  note: string;
  /** Stations near enough that were left out, and why. */
  leftOut?: { name: string; pm25: number; hours: number }[];
}

export type Category = 'Good' | 'Satisfactory' | 'Moderate' | 'Poor' | 'Very poor' | 'Severe';

// India National AQI PM2.5 breakpoints (24h, µg/m³).
const BANDS: [number, Category][] = [
  [30, 'Good'],
  [60, 'Satisfactory'],
  [90, 'Moderate'],
  [120, 'Poor'],
  [250, 'Very poor'],
  [Infinity, 'Severe'],
];

export const categorise = (pm25: number): Category => BANDS.find(([max]) => pm25 <= max)![1];

// ---------- NowCast ----------

/**
 * EPA's NowCast for PM2.5: a 12-hour weighted average that leans on the latest
 * hours when the air is changing fast and evens out when it is steady. It is
 * how AirNow reports "the air right now" on a scale made for 24-hour averages,
 * which India's AQI bands are too. Needs two of the last three hours.
 */
export function nowcast(hours: HourlyPoint[], now = new Date()): number | null {
  const byAgo = new Map<number, number>();
  for (const h of hours) {
    // An hour's reading is reported at the end of the hour it covers.
    const ago = Math.floor((now.getTime() - Date.parse(h.at) - 3_600_000) / 3_600_000);
    if (ago >= 0 && ago < 12 && Number.isFinite(h.pm25) && h.pm25 >= 0 && !byAgo.has(ago)) byAgo.set(ago, h.pm25);
  }
  if ([0, 1, 2].filter((i) => byAgo.has(i)).length < 2) return null;
  const values = [...byAgo.values()];
  const max = Math.max(...values);
  const min = Math.min(...values);
  const w = max === 0 ? 1 : Math.max(0.5, 1 - (max - min) / max);
  let num = 0;
  let den = 0;
  for (const [ago, v] of byAgo) {
    num += w ** ago * v;
    den += w ** ago;
  }
  return Math.round((num / den) * 10) / 10;
}

/**
 * Hourly averages from sub-hourly measurements (OpenAQ's raw feed is current,
 * its hourly series lags hours behind). Each hour is stamped with its start.
 */
export function hourlyFromMeasurements(points: { start: string; value: number }[]): HourlyPoint[] {
  const buckets = new Map<number, number[]>();
  for (const p of points) {
    if (!Number.isFinite(p.value) || p.value < 0) continue;
    const hour = Math.floor(Date.parse(p.start) / 3_600_000) * 3_600_000;
    buckets.set(hour, [...(buckets.get(hour) ?? []), p.value]);
  }
  return [...buckets.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([hour, vals]) => ({ at: new Date(hour).toISOString(), pm25: Math.round((vals.reduce((x, y) => x + y, 0) / vals.length) * 10) / 10 }));
}

/**
 * A working monitor's hourly PM2.5 moves; one that repeats exactly the same
 * value hour after hour is stuck (a jammed sensor or a frozen feed). This many
 * identical hours in a row and it is left out.
 */
export const STUCK_H = 6;

/** How many hours in a row, back from the newest, a station's hourly value has stayed exactly the same. */
export function stuckHours(hours: HourlyPoint[]): number {
  const sorted = [...hours].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  if (!sorted.length) return 0;
  let n = 1;
  for (let i = 1; i < sorted.length; i++) {
    // Consecutive hours only: a gap ends the run.
    if (Date.parse(sorted[i - 1].at) - Date.parse(sorted[i].at) > 3_600_000 + 60_000) break;
    if (Math.abs(sorted[i].pm25 - sorted[0].pm25) > 0.05) break;
    n++;
  }
  return n;
}

/** NowCast as of a station's latest measurement: the hour it falls in counts as the current one. */
export function nowcastAt(hours: HourlyPoint[], latestIso: string): number | null {
  const anchor = Math.ceil(Date.parse(latestIso) / 3_600_000) * 3_600_000;
  return nowcast(hours, new Date(anchor));
}

// ---------- Combining stations with the model ----------
//
// The CAMS model behind Open-Meteo knows the whole map but is coarse and often
// off in Indian winters; stations are exact but sparse. So, as in residual
// (regression) kriging and in ECMWF's CAMS-to-OpenAQ bias correction, krige
// the model's error rather than the raw readings: at each station take
// ln(reading / model there), spread that correction to the ground by ordinary
// kriging, and apply it to the model at the ground. Kriging also says how sure
// it is, from how far and how stale the stations are.
//
// Variogram of the model's log error, exponential. The error varies more
// smoothly than PM2.5 itself (the model gets whole weather patterns wrong
// together), so it is correlated across the city; what is left near a
// station is close to the ~22% interpolation error studies in Delhi report.
// Readings an hour or more old are trusted less.

/** Log-scale variance at a point that distance can't explain: street-level variation. */
const NUGGET = 0.015;
/** A reference monitor's own measurement error (log-scale variance, about ±10%). */
const SENSOR_VAR = 0.01;
/** Log-scale variance of the model's error between places far apart. */
const SILL = 0.08;
/** Distance by which two places are effectively unrelated. */
const RANGE_KM = 30;
/** Extra log-scale variance per hour a reading is old. */
const AGE_VAR_PER_H = 0.015;
/** Readings past this age, or this far, are left out. */
const MAX_AGE_H = 6;
const MAX_KM = 30;


const cov = (km: number) => SILL * Math.exp((-3 * km) / RANGE_KM);
const Z90 = 1.2816;

/** Gaussian elimination with partial pivoting; small systems only. */
function solve(a: number[][], b: number[]): number[] | null {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
    if (Math.abs(m[p][c]) < 1e-12) return null;
    [m[c], m[p]] = [m[p], m[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = m[r][c] / m[c][c];
      for (let k = c; k <= n; k++) m[r][k] -= f * m[c][k];
    }
  }
  return m.map((row, i) => row[n] / row[i]);
}

/** Standard normal CDF (Abramowitz and Stegun 7.1.26). */
export function phi(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const k = 1 / (1 + 0.3275911 * x);
  const erf = 1 - ((((1.061405429 * k - 1.453152027) * k + 1.421413741) * k - 0.284496736) * k + 0.254829592) * k * Math.exp(-x * x);
  return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

/** Chance a log-normal value with median `pm` and log spread `sd` is at or under `limit`. */
export const chanceUnder = (pm: number, sd: number, limit: number) => (sd <= 0 ? (pm <= limit ? 1 : 0) : phi((Math.log(limit) - Math.log(Math.max(pm, 0.1))) / sd));

/** Distance between two stations; without coordinates, the gap between their distances from the ground. */
const kmBetween = (a: Reading, b: Reading) =>
  a.lat != null && a.lon != null && b.lat != null && b.lon != null ? haversineKm({ lat: a.lat, lon: a.lon }, { lat: b.lat, lon: b.lon }) : Math.abs(a.distanceKm - b.distanceKm);

/** What is already believed about the model's error here: ln(stations / model), and how unsure. */
export interface BiasPrior {
  x: number;
  p: number;
}
/** With no history, assume the model is right on average but could easily be 50% out. */
const NO_PRIOR: BiasPrior = { x: 0, p: 0.3 };
/** With no station, how far off the model alone may be (log-scale variance). */
const MODEL_ONLY_VAR = NUGGET + SILL + NO_PRIOR.p;

/**
 * PM2.5 at a ground from nearby stations and the model's value there.
 * `modelHere` is the CAMS model at the ground for this hour, if known;
 * `prior` is the bias learned on earlier refreshes.
 */
export function assessGround(readings: Reading[], now = new Date(), modelHere?: number | null, prior: BiasPrior = NO_PRIOR): GroundAssessment {
  const ageH = (r: Reading) => Math.max(0, (now.getTime() - Date.parse(r.measuredAt)) / 3_600_000);
  const value = (r: Reading) => r.nowcast ?? r.pm25;
  const near = readings.filter((r) => Number.isFinite(value(r)) && value(r) > 0 && r.distanceKm <= MAX_KM && ageH(r) <= MAX_AGE_H);
  const stuck = (r: Reading) => (r.stuckH ?? 0) >= STUCK_H;
  const usable = near.filter((r) => !stuck(r));
  const leftOut = near.filter(stuck).map((r) => ({ name: r.stationName, pm25: Math.round(r.pm25), hours: r.stuckH! }));
  const haveModel = modelHere != null && modelHere > 0;
  // Krige the model's error where the model is known at every station; otherwise krige the readings.
  const withModel = haveModel && usable.length > 0 && usable.every((r) => r.model != null && r.model > 0);

  const base = {
    nearestKm: usable.length ? Math.min(...usable.map((r) => r.distanceKm)) : null,
    freshestAgeMin: usable.length ? Math.round(Math.min(...usable.map((r) => ageH(r) * 60))) : null,
    stationsUsed: usable.length,
    ...(leftOut.length ? { leftOut } : {}),
  };

  let center: number; // log-scale estimate
  let variance: number;
  let method: AirMethod;
  const factors: AirFactor[] = [];

  if (usable.length === 0) {
    if (!haveModel) {
      return { pm25: null, low: null, high: null, spread: null, chanceClean: null, method: 'none', factors: [], category: 'unknown', confidence: 'low', ...base, note: 'No recent station close enough, and no forecast yet.' };
    }
    center = Math.log(modelHere!);
    variance = MODEL_ONLY_VAR;
    method = 'model';
    factors.push({ kind: 'model', pm25: Math.round(modelHere!) });
  } else {
    const n = usable.length;
    const y = usable.map((r) => Math.log(value(r)) - (withModel ? Math.log(r.model!) : 0));
    // With the model: simple kriging around the learned bias, whose own doubt (prior.p) is
    // shared by every station. Without it: ordinary kriging, the level unknown.
    const shared = withModel ? prior.p : 0;
    const a: number[][] = [];
    for (let i = 0; i < n; i++) {
      a.push([]);
      for (let j = 0; j < n; j++) a[i].push(cov(kmBetween(usable[i], usable[j])) + shared + (i === j ? SENSOR_VAR + AGE_VAR_PER_H * ageH(usable[i]) : 0));
      if (!withModel) a[i].push(1);
    }
    if (!withModel) a.push([...Array(n).fill(1), 0]);
    const c0 = usable.map((r) => cov(r.distanceKm) + shared);
    const sol = solve(a, withModel ? c0 : [...c0, 1]);
    const lambda = sol ? sol.slice(0, n) : usable.map(() => 1 / n);
    const mu = !withModel && sol ? sol[n] : 0;
    const mean = withModel ? prior.x : 0;
    const est = mean + lambda.reduce((sum, l, i) => sum + l * (y[i] - mean), 0);
    variance = Math.max(0.002, NUGGET + SILL + shared - lambda.reduce((sum, l, i) => sum + l * c0[i], 0) - mu);
    center = est + (withModel ? Math.log(modelHere!) : 0);
    method = withModel ? 'stations+model' : 'stations';
    if (withModel) factors.push({ kind: 'model', pm25: Math.round(modelHere!) });
    usable.forEach((r, i) =>
      factors.push({
        kind: 'station',
        name: r.stationName,
        pm25: Math.round(value(r)),
        vsModel: withModel ? Math.round((value(r) / r.model!) * 100) / 100 : undefined,
        km: Math.round(r.distanceKm * 10) / 10,
        ageMin: Math.round(ageH(r) * 60),
        weight: Math.round(Math.max(0, lambda[i]) * 100) / 100,
        nowcast: r.nowcast != null,
      }),
    );
  }

  const sd = Math.sqrt(variance);
  const pm25 = Math.round(Math.exp(center));
  const low = Math.round(Math.exp(center - Z90 * sd));
  const high = Math.round(Math.exp(center + Z90 * sd));
  const confidence: Confidence = sd < 0.2 ? 'high' : sd < 0.38 ? 'medium' : 'low';
  const note =
    method === 'model'
      ? 'Estimated from the air-quality model alone; no station close and fresh enough to check it.'
      : `${base.stationsUsed} station${base.stationsUsed > 1 ? 's' : ''}, nearest ${base.nearestKm!.toFixed(1)} km, freshest ${base.freshestAgeMin} min old.`;
  return {
    pm25,
    low,
    high,
    spread: Math.round(sd * 1000) / 1000,
    chanceClean: chanceUnder(pm25, sd, 60),
    method,
    factors,
    category: categorise(pm25),
    confidence,
    ...base,
    note,
  };
}

/**
 * Rank grounds by the air you can count on: the upper quartile of each
 * estimate, so a confident "Moderate" beats a guessed "Good".
 */
export function rankGrounds<T extends { assessment: GroundAssessment }>(grounds: T[]): T[] {
  const legacy: Record<Confidence, number> = { high: 0, medium: 15, low: 40 };
  const score = (g: T) => {
    const a = g.assessment;
    if (a.pm25 === null) return Infinity;
    return a.spread != null ? a.pm25 * Math.exp(0.674 * a.spread) : a.pm25 + legacy[a.confidence];
  };
  return [...grounds].sort((a, b) => score(a) - score(b));
}

export interface HourlyPoint {
  at: string;
  pm25: number;
}

/**
 * Typical cleanest hours of the day (IST) from recent hourly history.
 * Returns hour-of-day buckets sorted cleanest first.
 */
export function cleanestHours(history: HourlyPoint[], take = 3): { hour: number; pm25: number }[] {
  const buckets = new Map<number, number[]>();
  for (const p of history) {
    const h = new Date(Date.parse(p.at) + 5.5 * 3_600_000).getUTCHours(); // IST hour
    buckets.set(h, [...(buckets.get(h) ?? []), p.pm25]);
  }
  return [...buckets.entries()]
    .map(([hour, vals]) => ({ hour, pm25: Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) }))
    .sort((a, b) => a.pm25 - b.pm25)
    .slice(0, take);
}

/** Great-circle distance in km. */
export function haversineKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

// India National AQI: PM2.5 (µg/m³, 24-hour) breakpoints and their index ranges.
const AQI_STEPS: [number, number, number, number][] = [
  [0, 30, 0, 50],
  [30, 60, 50, 100],
  [60, 90, 100, 200],
  [90, 120, 200, 300],
  [120, 250, 300, 400],
  [250, 380, 400, 500],
];

/** The AQI sub-index for a PM2.5 value, on India's National AQI scale (0 to 500). */
export function aqiFromPm25(pm25: number): number {
  const v = Math.max(0, pm25);
  const step = AQI_STEPS.find(([, hi]) => v <= hi) ?? AQI_STEPS[AQI_STEPS.length - 1];
  const [lo, hi, aLo, aHi] = step;
  return Math.min(500, Math.round(aLo + ((Math.min(v, hi) - lo) / (hi - lo)) * (aHi - aLo)));
}

/** An air-monitor location as OpenAQ lists it: only the fields used to choose one. */
export interface MonitorLocation {
  id: number;
  isMonitor?: boolean;
  coordinates: { latitude: number; longitude: number };
  datetimeLast?: { utc: string } | null;
}

/**
 * The nearest monitors to a ground that have reported within `maxAgeH`.
 * OpenAQ lists locations by id, oldest first, so many near the top stopped
 * reporting years ago: ask for all of them and choose here. Reference
 * monitors only, not low-cost sensors.
 */
export function liveMonitors<T extends MonitorLocation>(locs: T[], g: { lat: number; lon: number }, now = Date.now(), take = 8, maxAgeH = 6): T[] {
  return locs
    .filter((l) => l.isMonitor !== false && l.datetimeLast?.utc && now - Date.parse(l.datetimeLast.utc) <= maxAgeH * 3_600_000)
    .map((l) => ({ l, km: haversineKm(g, { lat: l.coordinates.latitude, lon: l.coordinates.longitude }) }))
    .sort((a, b) => a.km - b.km)
    .slice(0, take)
    .map((x) => x.l);
}
