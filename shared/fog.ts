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
  /** The connecting train. Missing for a direct train. */
  second?: Leg | null;
  /** Minutes needed to change platforms at the interchange. */
  transferMin?: number | null;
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
  /** How much longer the platform change itself may take than planned. */
  transferDoubtMin?: number;
  /** The worst fog forecast on the first leg, if any. */
  worstFog?: FogPoint & { level: string };
  nextOption?: Alternative & { bufferMin: number };
  /** Direct trains only: expected minutes late at the destination. */
  lateMin?: number;
  message: string;
}

const MIN = 60_000;
const TIGHT_THRESHOLD_MIN = 10;
/** Direct trains: "may run late" once the worst case passes this, "running late" past the next. */
const DIRECT_DOUBT_MIN = 30;
const DIRECT_LATE_MIN = 60;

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

/**
 * Changing platforms rarely takes exactly the minutes planned: crowds on the
 * foot overbridge, a platform announced late, a long walk at a big junction.
 * Like GTFS min_transfer_time plus OpenTripPlanner's transfer slack, treat the
 * change as a range: the planned minutes, plus up to 40% more (3 to 12 min),
 * and 5 more at junctions, centrals and termini.
 */
export function transferDoubt(station: string, transferMin: number): number {
  const base = Math.min(12, Math.max(3, Math.round(transferMin * 0.4)));
  const big = /\b(jn|junction|central|cantt|terminus|new delhi|anand vihar)\b/i.test(station) ? 5 : 0;
  return base + big;
}

export function assessConnection(input: ConnectionInput, now = new Date()): ConnectionAssessment {
  const { first, second } = input;
  const transferMin = input.transferMin ?? 0;
  const arrival = Date.parse(first.scheduledArr) + (first.delayMin ?? 0) * MIN;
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
  const fogNote = worstFog ? ` ${capitalise(worstFog.level)} fog forecast at ${worstFog.place} around ${clock(worstFog.at)}.` : '';

  if (!second) {
    // A direct train: the question is only how late it gets in.
    const lateMin = Math.max(0, first.delayMin ?? 0);
    const level: RiskLevel =
      lateMin >= DIRECT_LATE_MIN ? 'missed' : lateMin + uncertaintyMin >= DIRECT_DOUBT_MIN ? 'tight' : 'safe';
    const doubt = uncertaintyMin ? `, give or take ${uncertaintyMin} min` : '';
    const message = `${first.trainNo} should reach ${first.to} around ${clock(new Date(arrival).toISOString())}${doubt}${lateMin ? ` (${lateMin} min late)` : ''}.${fogNote}`;
    return { level, bufferMin: 0, uncertaintyMin, worstFog, lateMin, message };
  }

  const departure = Date.parse(second.scheduledDep) + (second.delayMin ?? 0) * MIN;
  const bufferMin = minutes(departure, arrival) - transferMin;
  const transferDoubtMin = transferDoubt(first.to, transferMin);
  const totalDoubt = uncertaintyMin + transferDoubtMin;
  const worstCase = bufferMin - totalDoubt;

  const level: RiskLevel =
    bufferMin < 0 ? 'missed' : worstCase < TIGHT_THRESHOLD_MIN ? 'tight' : 'safe';

  const nextOption = (input.alternatives ?? [])
    .map((alt) => ({
      ...alt,
      bufferMin:
        minutes(Date.parse(alt.scheduledDep) + (alt.delayMin ?? 0) * MIN, arrival) - transferMin,
    }))
    .filter((alt) => alt.bufferMin - totalDoubt >= 0)
    .sort((a, b) => Date.parse(a.scheduledDep) - Date.parse(b.scheduledDep))[0];

  const message = describe(level, bufferMin, totalDoubt, second, nextOption) + fogNote;
  return { level, bufferMin, uncertaintyMin, transferDoubtMin, worstFog, nextOption, message };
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
