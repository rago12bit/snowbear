// The twice-daily air note for someone with grounds saved: at 7 AM, today's
// best hour to play across their grounds; at 6 PM, tomorrow's. Kids by
// default, the stricter limits, since a parent or coach is who reads it.

import { aqiFromPm25 } from './air.ts';
import type { AirForecast } from './forecast.ts';
import { PLAY_TEXT, playLevel, type Group } from './play.ts';

const IST_MS = 5.5 * 3_600_000;
const FIRST_HOUR = 7;
const LAST_HOUR = 17;

export type ReportKind = 'morning' | 'evening';

/** Morning before noon IST, evening after. */
export const reportKind = (nowMs: number): ReportKind => (new Date(nowMs + IST_MS).getUTCHours() < 12 ? 'morning' : 'evening');

const istDate = (ms: number) => new Date(ms + IST_MS).toISOString().slice(0, 10);
const istHour = (ms: number) => new Date(ms + IST_MS).getUTCHours();
const clock = (ms: number) => {
  const h = istHour(ms);
  return `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;
};

export interface ReportGround {
  name: string;
  forecast: AirForecast | null;
}

/**
 * Today's (morning) or tomorrow's (evening) best daylight hour across the
 * grounds, and the worst one, as an alert. Null when no forecast covers the day.
 */
export function playReport(grounds: ReportGround[], nowMs: number, group: Group = 'kids'): { kind: ReportKind; title: string; body: string } | null {
  const kind = reportKind(nowMs);
  const day = istDate(kind === 'morning' ? nowMs : nowMs + 86_400_000);
  const dayWord = kind === 'morning' ? 'today' : 'tomorrow';
  const hours = grounds.flatMap((g) =>
    (g.forecast?.next24 ?? []).flatMap((h) => {
      const ms = Date.parse(h.at);
      const hr = istHour(ms);
      return ms >= nowMs - 30 * 60_000 && istDate(ms) === day && hr >= FIRST_HOUR && hr <= LAST_HOUR ? [{ ground: g.name, ms, pm: h.value }] : [];
    }),
  );
  if (hours.length < 3) return null;
  const best = hours.reduce((m, h) => (h.pm < m.pm || (h.pm === m.pm && h.ms < m.ms) ? h : m));
  const worst = hours.reduce((m, h) => (h.pm > m.pm ? h : m));
  const aqi = aqiFromPm25(best.pm);
  const level = playLevel(aqi, group);
  const who = group === 'kids' ? 'Kids' : group === 'asthma' ? 'With asthma' : 'Adults';
  const worstAqi = aqiFromPm25(worst.pm);
  const many = new Set(grounds.filter((g) => g.forecast).map((g) => g.name)).size > 1;
  if (level === 'indoors') {
    return {
      kind,
      title: `No good hour to play ${dayWord}`,
      body: `The cleanest is ${clock(best.ms)}${many ? ` at ${best.ground}` : ''}, AQI about ${aqi}. ${who}: ${PLAY_TEXT.indoors.en.toLowerCase()}.`,
    };
  }
  return {
    kind,
    title: `Best hour to play ${dayWord}: ${clock(best.ms)}${many ? ` at ${best.ground}` : ''}`,
    body: `AQI about ${aqi}. ${who}: ${PLAY_TEXT[level].en.toLowerCase()}.${worstAqi - aqi >= 50 ? ` Avoid ${clock(worst.ms)}${many && worst.ground !== best.ground ? ` at ${worst.ground}` : ''}, AQI about ${worstAqi}.` : ''}`,
  };
}
