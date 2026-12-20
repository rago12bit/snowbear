// An air monitor's last week, a day at a time: the hourly readings OpenAQ
// keeps for it, averaged per IST day, so a ground can show whether this smog
// spell is getting better or worse.

import { aqiFromPm25, categorise, type Category } from './air.ts';

const IST_MS = 5.5 * 3_600_000;

export interface MonitorDay {
  /** YYYY-MM-DD in IST */
  date: string;
  avgPm25: number;
  avgAqi: number;
  worstAqi: number;
  category: Category;
  /** Hours the monitor reported that day */
  hours: number;
}

export interface MonitorWeek {
  station: string;
  days: MonitorDay[];
}

/** A day needs this many hours reported to count: a few hours don't make a day. */
export const MIN_HOURS = 6;

/** The last `span` IST days, oldest first, with each day that has enough hours. */
export function dailyHistory(hours: { at: string; pm25: number }[], nowMs = Date.now(), span = 7): MonitorDay[] {
  const today = new Date(nowMs + IST_MS).toISOString().slice(0, 10);
  const first = new Date(nowMs + IST_MS - (span - 1) * 86_400_000).toISOString().slice(0, 10);
  const byDay = new Map<string, number[]>();
  for (const h of hours) {
    if (!Number.isFinite(h.pm25) || h.pm25 < 0) continue;
    const d = new Date(Date.parse(h.at) + IST_MS).toISOString().slice(0, 10);
    if (d < first || d > today) continue;
    byDay.set(d, [...(byDay.get(d) ?? []), h.pm25]);
  }
  return [...byDay.entries()]
    .filter(([, xs]) => xs.length >= MIN_HOURS)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, xs]) => {
      const avg = xs.reduce((s, x) => s + x, 0) / xs.length;
      return {
        date,
        avgPm25: Math.round(avg),
        avgAqi: aqiFromPm25(avg),
        worstAqi: aqiFromPm25(Math.max(...xs)),
        category: categorise(avg),
        hours: xs.length,
      };
    });
}

/**
 * Getting better or worse: the last 2 days against the 2 before them.
 * Null with fewer than 4 days, or a change under 15%.
 */
export function weekTrend(days: MonitorDay[]): 'better' | 'worse' | null {
  if (days.length < 4) return null;
  const avg = (xs: MonitorDay[]) => xs.reduce((s, d) => s + d.avgPm25, 0) / xs.length;
  const recent = avg(days.slice(-2));
  const before = avg(days.slice(-4, -2));
  if (before <= 0) return null;
  const change = (recent - before) / before;
  return change <= -0.15 ? 'better' : change >= 0.15 ? 'worse' : null;
}
