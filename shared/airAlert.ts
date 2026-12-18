// When to tell a player about the air at their ground: once when a playable
// window opens up ahead while the air now isn't fit to play, and once more if
// that window falls through. Separate thresholds to announce and to cancel
// keep a forecast hovering near the line from alerting again and again.

import { aqiFromPm25, categorise, type GroundAssessment } from './air.ts';
import type { AirForecast, AirWindow } from './forecast.ts';

/** Moderate or better (PM2.5 up to 90): fine for a game, if not for everyone. */
export const PLAYABLE_PM = 90;
/** An announced window counts as fallen through only above this (deadband). */
export const CANCEL_PM = 110;
/** How far ahead a window is worth telling about. */
const AHEAD_H = 18;
/** No pushes at night (IST); they wait for the morning run. */
const QUIET_FROM = 22;
const QUIET_TO = 6;
/** Windows within this of each other are the same window, moved a little. */
const SAME_WINDOW_MS = 2 * 3_600_000;

export interface AirAlertMemory {
  /** The window last announced, until it ends or falls through. */
  announced?: { start: string; end: string; pm25: number };
}

export interface AirAlertDecision {
  memory: AirAlertMemory;
  send?: { title: string; body: string };
}

const IST = 5.5 * 3_600_000;
const istHour = (ms: number) => new Date(ms + IST).getUTCHours();
const istDay = (ms: number) => Math.floor((ms + IST) / 86_400_000);
const istClock = (iso: string) => {
  const d = new Date(Date.parse(iso) + IST);
  const h = d.getUTCHours();
  const m = d.getUTCMinutes();
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`;
};
const dayWord = (iso: string, nowMs: number) => (istDay(Date.parse(iso)) === istDay(nowMs) ? 'today' : 'tomorrow');
export const windowText = (w: { start: string; end: string }, nowMs: number) => `${istClock(w.start)} to ${istClock(w.end)} ${dayWord(w.start, nowMs)}`;
const pct = (c: number) => (c > 0.99 ? 'over 99%' : c < 0.01 ? 'under 1%' : `${Math.round(c * 100)}%`);

/** Decide what, if anything, to tell the ground's owner this run. */
export function decideAirAlert(
  memory: AirAlertMemory | null,
  ground: string,
  now: GroundAssessment | null,
  forecast: AirForecast | null,
  at = new Date(),
): AirAlertDecision {
  const nowMs = at.getTime();
  const quiet = istHour(nowMs) >= QUIET_FROM || istHour(nowMs) < QUIET_TO;
  const windows = forecast?.windows ?? [];
  let mem: AirAlertMemory = { ...(memory ?? {}) };

  // An announced window that has ended needs nothing more.
  if (mem.announced && Date.parse(mem.announced.end) <= nowMs) mem = {};

  if (mem.announced) {
    const was = mem.announced;
    const same = windows.find((w) => Math.abs(Date.parse(w.start) - Date.parse(was.start)) < SAME_WINDOW_MS);
    const started = Date.parse(was.start) <= nowMs;
    if (!started && (!same || same.pm25 > CANCEL_PM)) {
      if (quiet) return { memory: mem };
      const pm = same?.pm25;
      return {
        memory: {},
        send: {
          title: `${ground}: the ${istClock(was.start)} window has closed`,
          body: pm
            ? `The air ${windowText(was, nowMs)} is now forecast at about AQI ${aqiFromPm25(pm)}, ${categorise(pm).toLowerCase()}. Better to play another time.`
            : `It no longer looks playable ${windowText(was, nowMs)}. Better to play another time.`,
        },
      };
    }
    return { memory: mem };
  }

  // Only worth a message when the air now isn't fit to play.
  if (!now || now.pm25 === null || now.pm25 <= PLAYABLE_PM) return { memory: mem };
  const next = windows
    .filter((w) => w.pm25 <= PLAYABLE_PM && Date.parse(w.end) > nowMs && Date.parse(w.start) <= nowMs + AHEAD_H * 3_600_000)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))[0];
  if (!next || quiet) return { memory: mem };
  return {
    memory: { announced: { start: next.start, end: next.end, pm25: next.pm25 } },
    send: { title: `Cleaner air at ${ground}, ${windowText(next, nowMs)}`, body: windowBody(next, now.pm25) },
  };
}

function windowBody(w: AirWindow, nowPm: number): string {
  const sure = w.chanceClean != null ? ` ${pct(w.chanceClean)} chance it's Satisfactory or better.` : '';
  return `About AQI ${aqiFromPm25(w.pm25)}, ${categorise(w.pm25).toLowerCase()}, against ${aqiFromPm25(nowPm)} now.${sure} A good time to play.`;
}
