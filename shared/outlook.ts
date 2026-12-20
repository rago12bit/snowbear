// The next few days at a ground, from the CAMS model's 5-day PM2.5 forecast
// (Open-Meteo, no key): for each day, its cleanest daylight hour and what
// that allows for who's playing. A model forecast, not a monitor reading.

import { aqiFromPm25, categorise, type Category } from './air.ts';
import { playLevel, type Group, type PlayLevel } from './play.ts';

const IST_MS = 5.5 * 3_600_000;
/** Daylight play hours, IST: 7 AM to the 5 PM hour. */
const FIRST_HOUR = 7;
const LAST_HOUR = 17;

export interface OutlookDay {
  /** YYYY-MM-DD in IST */
  date: string;
  /** The day's cleanest daylight hour */
  bestMs: number;
  bestPm25: number;
  bestAqi: number;
  category: Category;
  /** Middle of the day's daylight AQIs, for a sense of the whole day */
  typicalAqi: number;
}

const istDate = (ms: number) => new Date(ms + IST_MS).toISOString().slice(0, 10);
const istHour = (ms: number) => new Date(ms + IST_MS).getUTCHours();

/**
 * One entry per IST day with at least 3 known daylight hours still to come
 * after `nowMs`, in order. Hours already past don't count.
 */
export function outlookDays(hours: { at: string; value: number }[], nowMs = Date.now()): OutlookDay[] {
  const byDay = new Map<string, { ms: number; pm: number }[]>();
  for (const h of hours) {
    const ms = Date.parse(h.at);
    if (ms < nowMs - 3_600_000 || !Number.isFinite(h.value)) continue;
    const hr = istHour(ms);
    if (hr < FIRST_HOUR || hr > LAST_HOUR) continue;
    const d = istDate(ms);
    byDay.set(d, [...(byDay.get(d) ?? []), { ms, pm: h.value }]);
  }
  return [...byDay.entries()]
    .filter(([, xs]) => xs.length >= 3)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, xs]) => {
      const best = xs.reduce((m, x) => (x.pm < m.pm ? x : m));
      const aqis = xs.map((x) => aqiFromPm25(x.pm)).sort((a, b) => a - b);
      return {
        date,
        bestMs: best.ms,
        bestPm25: Math.round(best.pm),
        bestAqi: aqiFromPm25(best.pm),
        category: categorise(best.pm),
        typicalAqi: aqis[Math.floor(aqis.length / 2)],
      };
    });
}

/** What the day's best hour allows for this group. */
export const dayLevel = (d: OutlookDay, group: Group): PlayLevel => playLevel(d.bestAqi, group);

/** The best day ahead for this group: lowest level, then lowest AQI. Null with nothing ahead. */
export function bestDay(days: OutlookDay[], group: Group): OutlookDay | null {
  const rank: Record<PlayLevel, number> = { normal: 0, breaks: 1, light: 2, indoors: 3 };
  return days.reduce<OutlookDay | null>((m, d) => {
    if (!m) return d;
    const a = rank[dayLevel(d, group)];
    const b = rank[dayLevel(m, group)];
    return a < b || (a === b && d.bestAqi < m.bestAqi) ? d : m;
  }, null);
}

/** "Today", "Tomorrow", then the weekday ("Sat"). */
export function dayName(date: string, nowMs = Date.now()): string {
  const today = istDate(nowMs);
  const tomorrow = istDate(nowMs + 86_400_000);
  if (date === today) return 'Today';
  if (date === tomorrow) return 'Tomorrow';
  return new Date(`${date}T12:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'UTC' });
}

/** Hourly PM2.5 at a point for the next 5 days. */
export async function pm25Days(lat: number, lon: number): Promise<{ at: string; value: number }[]> {
  const res = await fetch(
    `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}&hourly=pm2_5&forecast_days=5&timeformat=unixtime`,
    { signal: AbortSignal.timeout(8000) },
  );
  if (!res.ok) throw new Error(`Open-Meteo ${res.status} for the 5-day forecast`);
  const body = (await res.json()) as { hourly: { time: number[]; pm2_5: (number | null)[] } };
  return body.hourly.time.flatMap((t, i) => {
    const v = body.hourly.pm2_5[i];
    return typeof v === 'number' ? [{ at: new Date(t * 1000).toISOString(), value: v }] : [];
  });
}
