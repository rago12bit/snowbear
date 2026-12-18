// Compare outdoor spots during smog when stations are uneven: some next door,
// some far away, some hours out of date.

export interface Reading {
  stationId: string;
  stationName: string;
  /** PM2.5 in µg/m³ */
  pm25: number;
  distanceKm: number;
  measuredAt: string;
}

export type Confidence = 'high' | 'medium' | 'low';

export interface GroundAssessment {
  pm25: number | null;
  category: Category | 'unknown';
  confidence: Confidence;
  nearestKm: number | null;
  freshestAgeMin: number | null;
  stationsUsed: number;
  note: string;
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

/** A reading's trust: halves every 2 km and every 3 hours. */
export function weight(r: Pick<Reading, 'distanceKm' | 'measuredAt'>, now: Date): number {
  const ageH = Math.max(0, (now.getTime() - Date.parse(r.measuredAt)) / 3_600_000);
  return 0.5 ** (r.distanceKm / 2) * 0.5 ** (ageH / 3);
}

export function assessGround(readings: Reading[], now = new Date()): GroundAssessment {
  const usable = readings
    .filter((r) => Number.isFinite(r.pm25) && r.pm25 >= 0)
    .map((r) => ({ r, w: weight(r, now) }))
    .filter(({ w }) => w > 0.01);

  if (usable.length === 0) {
    return {
      pm25: null,
      category: 'unknown',
      confidence: 'low',
      nearestKm: null,
      freshestAgeMin: null,
      stationsUsed: 0,
      note: 'No recent station close enough to say.',
    };
  }

  const total = usable.reduce((s, { w }) => s + w, 0);
  const pm25 = Math.round(usable.reduce((s, { r, w }) => s + r.pm25 * w, 0) / total);
  const best = Math.max(...usable.map(({ w }) => w));
  const confidence: Confidence = best > 0.6 ? 'high' : best > 0.25 ? 'medium' : 'low';
  const nearestKm = Math.min(...usable.map(({ r }) => r.distanceKm));
  const freshestAgeMin = Math.round(
    Math.min(...usable.map(({ r }) => (now.getTime() - Date.parse(r.measuredAt)) / 60_000)),
  );

  const note =
    confidence === 'high'
      ? `Station ${nearestKm.toFixed(1)} km away, updated ${freshestAgeMin} min ago.`
      : `Best station is ${nearestKm.toFixed(1)} km away and ${freshestAgeMin} min old, so treat this as a rough guide.`;

  return { pm25, category: categorise(pm25), confidence, nearestKm, freshestAgeMin, stationsUsed: usable.length, note };
}

/** Rank grounds: cleaner air first, but a confident "Moderate" beats a guessed "Good". */
export function rankGrounds<T extends { assessment: GroundAssessment }>(grounds: T[]): T[] {
  const penalty: Record<Confidence, number> = { high: 0, medium: 15, low: 40 };
  const score = (g: T) =>
    g.assessment.pm25 === null ? Infinity : g.assessment.pm25 + penalty[g.assessment.confidence];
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
