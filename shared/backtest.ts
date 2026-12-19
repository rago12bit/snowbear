// Scoring for the clean-air backtest (scripts/backtest-air.ts): how clean the
// air actually was in the window a method picked, against the day's other
// daytime windows. Kept apart from the script so it can be tested.

import { bestWindows, type HourValue } from './forecast.ts';

const H = 3_600_000;
const istHour = (ms: number) => new Date(ms + 5.5 * H).getUTCHours();

export interface DayResult {
  /** The morning the pick was made, ISO. */
  date: string;
  /** Measured PM2.5 over the 2-hour window each method picked. */
  forecast: number;
  yesterday: number;
  afternoon: number;
  /** The cleanest daytime window as it turned out, and the average daytime window. */
  best: number;
  average: number;
}

/** Measured mean over [start, start + 2 h), or null if an hour is missing. */
function measured(byHour: Map<number, number>, start: number): number | null {
  const a = byHour.get(start);
  const b = byHour.get(start + H);
  return a === undefined || b === undefined ? null : (a + b) / 2;
}

/**
 * One morning scored. `actual` is the monitor's measured hours; `forecastStart`
 * is where the forecast's pick begins. Null when the day has too few measured
 * hours to judge, or the pick fell on a missing hour.
 */
export function backtestDay(actual: HourValue[], now: Date, forecastStart: string | null): DayResult | null {
  const byHour = new Map(actual.map((h) => [Date.parse(h.at), h.value]));
  const t0 = now.getTime();
  // The day's 2-hour windows that start and end between 6 AM and 7 PM IST, as the app considers them.
  const starts: number[] = [];
  for (let t = Math.ceil(t0 / H) * H; t < t0 + 14 * H; t += H) {
    const h = istHour(t);
    if (h >= 6 && h + 2 <= 19) starts.push(t);
  }
  const windows = starts.map((s) => measured(byHour, s)).filter((v): v is number => v !== null);
  if (windows.length < starts.length - 3) return null;

  const pickOf = (series: HourValue[]) => {
    const w = bestWindows(series, { now, hours: 14, take: 1 })[0];
    return w ? measured(byHour, Date.parse(w.start)) : null;
  };
  // Yesterday's measured hours, moved a day on.
  const shifted = actual
    .filter((h) => Date.parse(h.at) >= t0 - 24 * H && Date.parse(h.at) < t0 - 10 * H)
    .map((h) => ({ at: new Date(Date.parse(h.at) + 24 * H).toISOString(), value: h.value }));
  // 2:30 to 4:30 PM IST: the hour-aligned window nearest the usual "mid-afternoon" advice.
  const afternoonStart = starts.find((s) => istHour(s) === 14);

  const forecast = forecastStart ? measured(byHour, Date.parse(forecastStart)) : null;
  const yesterday = pickOf(shifted);
  const afternoon = afternoonStart === undefined ? null : measured(byHour, afternoonStart);
  if (forecast === null || yesterday === null || afternoon === null) return null;
  return {
    date: now.toISOString(),
    forecast,
    yesterday,
    afternoon,
    best: Math.min(...windows),
    average: windows.reduce((a, b) => a + b, 0) / windows.length,
  };
}

export interface MethodScore {
  /** Mean measured PM2.5 in the picked windows. */
  pm25: number;
  /** Share of mornings the pick was cleaner than the day's average window. */
  beatAverage: number;
  /** Share of mornings the pick was within 10% of the cleanest window. */
  nearBest: number;
}

export interface BacktestSummary {
  mornings: number;
  average: number;
  best: number;
  methods: Record<'forecast' | 'yesterday' | 'afternoon', MethodScore>;
  /** Mornings the fixed afternoon was no cleaner than the day's average, and what each pick measured then. */
  afternoonMissed: { mornings: number; forecast: number; afternoon: number };
}

export function summarise(days: DayResult[]): BacktestSummary {
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const score = (k: 'forecast' | 'yesterday' | 'afternoon'): MethodScore => ({
    pm25: Math.round(mean(days.map((d) => d[k]))),
    beatAverage: Math.round((100 * days.filter((d) => d[k] < d.average).length) / Math.max(1, days.length)),
    nearBest: Math.round((100 * days.filter((d) => d[k] <= d.best * 1.1).length) / Math.max(1, days.length)),
  });
  const missed = days.filter((d) => d.afternoon >= d.average);
  return {
    afternoonMissed: { mornings: missed.length, forecast: Math.round(mean(missed.map((d) => d.forecast))), afternoon: Math.round(mean(missed.map((d) => d.afternoon))) },
    mornings: days.length,
    average: Math.round(mean(days.map((d) => d.average))),
    best: Math.round(mean(days.map((d) => d.best))),
    methods: { forecast: score('forecast'), yesterday: score('yesterday'), afternoon: score('afternoon') },
  };
}
