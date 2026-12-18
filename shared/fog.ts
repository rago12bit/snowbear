// Connection risk for a two-leg train journey when delay data is patchy.

import { fogLevel, fogPenaltyMin, type FogPoint } from './forecast.ts';

export interface Leg {
  trainNo: string;
  from: string;
  to: string;
  /** ISO timestamps */
  scheduledDep: string;
  scheduledArr: string;
  /** Latest reported delay in minutes, if any. */
  delayMin?: number;
  /** When the delay figure was last reported (ISO). Missing = never reported. */
  delayUpdatedAt?: string;
}

export interface Alternative {
  trainNo: string;
  scheduledDep: string;
  delayMin?: number;
}

export interface ConnectionInput {
  first: Leg;
  second: Leg;
  /** Minutes needed to change platforms at the interchange. */
  transferMin: number;
  alternatives?: Alternative[];
  /** Forecast visibility along the first leg (origin at departure, interchange at arrival). */
  fog?: FogPoint[];
}

export type RiskLevel = 'safe' | 'tight' | 'missed';

export interface ConnectionAssessment {
  level: RiskLevel;
  /** Expected spare minutes after the platform change. Negative means missed. */
  bufferMin: number;
  /** Extra minutes of doubt added because delay reports are stale or missing, or fog is forecast. */
  uncertaintyMin: number;
  /** The worst fog forecast on the first leg, if any. */
  worstFog?: FogPoint & { level: string };
  nextOption?: Alternative & { bufferMin: number };
  message: string;
}

const MIN = 60_000;
const TIGHT_THRESHOLD_MIN = 10;

const minutes = (a: number, b: number) => Math.round((a - b) / MIN);

/**
 * How much to distrust a delay figure. Fresh reports count as-is; every 10
 * minutes without an update adds 3 minutes of doubt, capped at 25. A leg that
 * never reported gets a flat 15.
 */
export function staleness(leg: Pick<Leg, 'delayUpdatedAt'>, now: Date): number {
  if (!leg.delayUpdatedAt) return 15;
  const age = Math.max(0, minutes(now.getTime(), Date.parse(leg.delayUpdatedAt)));
  return Math.min(25, Math.floor(age / 10) * 3);
}

export function assessConnection(input: ConnectionInput, now = new Date()): ConnectionAssessment {
  const { first, second, transferMin } = input;
  const arrival = Date.parse(first.scheduledArr) + (first.delayMin ?? 0) * MIN;
  const departure = Date.parse(second.scheduledDep) + (second.delayMin ?? 0) * MIN;

  const bufferMin = minutes(departure, arrival) - transferMin;
  // Only the incoming train's doubt hurts us; a late second train helps.
  // Forecast fog only adds doubt while no fresh delay report covers it.
  const worst = (input.fog ?? []).reduce<FogPoint | undefined>(
    (w, p) => (!w || p.visibilityM < w.visibilityM ? p : w),
    undefined,
  );
  const fogDoubt = worst ? fogPenaltyMin(worst.visibilityM) : 0;
  const reportDoubt = staleness(first, now);
  const uncertaintyMin = reportDoubt === 0 ? 0 : Math.min(40, reportDoubt + fogDoubt);
  const worstFog = worst && fogLevel(worst.visibilityM) !== 'none' ? { ...worst, level: fogLevel(worst.visibilityM) } : undefined;
  const worstCase = bufferMin - uncertaintyMin;

  const level: RiskLevel =
    bufferMin < 0 ? 'missed' : worstCase < TIGHT_THRESHOLD_MIN ? 'tight' : 'safe';

  const nextOption = (input.alternatives ?? [])
    .map((alt) => ({
      ...alt,
      bufferMin:
        minutes(Date.parse(alt.scheduledDep) + (alt.delayMin ?? 0) * MIN, arrival) - transferMin,
    }))
    .filter((alt) => alt.bufferMin - uncertaintyMin >= 0)
    .sort((a, b) => Date.parse(a.scheduledDep) - Date.parse(b.scheduledDep))[0];

  const fogNote = worstFog ? ` ${capitalise(worstFog.level)} fog forecast at ${worstFog.place} around ${clock(worstFog.at)}.` : '';
  const message = describe(level, bufferMin, uncertaintyMin, second, nextOption) + fogNote;
  return { level, bufferMin, uncertaintyMin, worstFog, nextOption, message };
}

function describe(
  level: RiskLevel,
  bufferMin: number,
  uncertaintyMin: number,
  second: Leg,
  next?: Alternative,
): string {
  const fallback = next ? ` Next option: ${next.trainNo} at ${clock(next.scheduledDep)}.` : '';
  switch (level) {
    case 'safe':
      return `On track for ${second.trainNo}, about ${bufferMin} min to spare.`;
    case 'tight':
      return `Connection to ${second.trainNo} is tight: ${bufferMin} min spare, give or take ${uncertaintyMin}.${fallback}`;
    case 'missed':
      return `You will likely miss ${second.trainNo}.${fallback || ' No later option saved.'}`;
  }
}

const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });

const capitalise = (s: string) => s[0].toUpperCase() + s.slice(1);

const RANK: Record<RiskLevel, number> = { safe: 0, tight: 1, missed: 2 };

/** Alert only when things get worse, so a flapping feed doesn't spam the rider. */
export function shouldAlert(previous: RiskLevel | undefined, current: RiskLevel): boolean {
  if (current === 'safe') return false;
  return previous === undefined || RANK[current] > RANK[previous];
}
