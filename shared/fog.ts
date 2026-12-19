// Connection risk for a two-leg train journey when delay data is patchy.

import { fogLevel, type FogPoint } from './forecast.ts';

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

/** One thing that moved the estimate, for "how this is worked out". */
export interface Factor {
  kind: 'report' | 'no-report' | 'fog' | 'recovery' | 'unseen' | 'transfer';
  /** Minutes it adds to (or, if negative, takes off) the likely delay; 0 when it only widens the range. */
  minutes: number;
  /** Hours of running it applies to, where that matters. */
  hours?: number;
  place?: string;
  level?: string;
}

/** Where the first train's arrival delay is likely to land, in minutes late. */
export interface ArrivalSpread {
  p10: number;
  p50: number;
  p90: number;
}

export interface ConnectionAssessment {
  level: RiskLevel;
  /** Likely spare minutes after the planned platform change. Negative means missed. */
  bufferMin: number;
  /** How far the late end of the range sits past the likely delay (p90 - p50). */
  uncertaintyMin: number;
  /** How much longer the platform change itself may take than planned. */
  transferDoubtMin?: number;
  /** The likely arrival delay range. */
  arrival: ArrivalSpread;
  /** Connections only: the chance of making the connecting train, 0 to 1. */
  makeChance?: number;
  factors: Factor[];
  /** The worst fog forecast on the first leg, if any. */
  worstFog?: FogPoint & { level: string };
  nextOption?: Alternative & { bufferMin: number; makeChance: number };
  /** Every later train saved for the route, each with its own chance, earliest first. */
  options?: (Alternative & { bufferMin: number; makeChance: number })[];
  /** Direct trains only: likely minutes late at the destination. */
  lateMin?: number;
  message: string;
}

const MIN = 60_000;
const HOUR = 60 * MIN;

// ---------- The arrival model ----------
//
// Arrival delay is treated as a random quantity, not a number with a fixed
// "give or take". It follows a shifted log-normal: railway studies on Dutch and
// German data find arrival delays skew late with a long tail (Yuan, TU Delft;
// Bahn-Vorhersage reports a probability per connection rather than a margin).
// Its middle and spread come from what is known about this train:
//
//  1. The last report, and how much running has happened since. Delays build
//     up section by section (Gaurav & Srivastava, Indian Railways), so the
//     spread grows with the hours of running nobody has reported on.
//  2. Fog ahead. In fog, loco pilots run at up to 75 km/h with a fog safe
//     device (60 km/h without), against line speeds of 110 to 130, so each
//     hour in fog costs minutes and makes the run less predictable.
//  3. Recovery. Timetables carry slack; a late train on a clear run makes a
//     few minutes back each hour, never more than 40% of its delay.

/** Reports are picked in 5-minute steps, so even a fresh one is about ±3. */
const REPORT_SD = 3;
/** Variance added per hour of clear running nobody reported on (about 5.5 min per sqrt hour). */
const CLEAR_VAR_PER_H = 30;
/** Minutes a late train makes back per hour of clear running, up to a share of its delay. */
const RECOVERY_PER_H = 3;
const RECOVERY_MAX_SHARE = 0.4;
/** How early a train can plausibly get in; shifts the log-normal so it can go below zero. */
const EARLY_MIN = 8;
/** Each fog forecast speaks for the running within this long either side of it. */
const FOG_REACH = 90 * MIN;

/** Minutes lost per hour of running in fog, and the extra variance it adds per hour. */
const FOG_COST: Record<string, { loss: number; varPerH: number }> = {
  shallow: { loss: 3, varPerH: 10 },
  moderate: { loss: 8, varPerH: 25 },
  dense: { loss: 18, varPerH: 50 },
  'very dense': { loss: 28, varPerH: 80 },
};

/** Standard normal CDF (Abramowitz and Stegun 7.1.26, error under 1.5e-7). */
function phi(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const k = 1 / (1 + 0.3275911 * x);
  const erf = 1 - ((((1.061405429 * k - 1.453152027) * k + 1.421413741) * k - 0.284496736) * k + 0.254829592) * k * Math.exp(-x * x);
  return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

/**
 * A shifted log-normal whose median is the projected delay and whose standard
 * deviation is `sd`. Fixing the median rather than the mean keeps "most
 * likely" where the evidence points, with the tail running late.
 */
function shiftedLogNormal(median: number, sd: number) {
  const m = Math.max(1, median + EARLY_MIN);
  // For a log-normal with median m, sd^2 = m^2 u (u - 1) where u = exp(sigma^2).
  const r = (sd * sd) / (m * m);
  const u = (1 + Math.sqrt(1 + 4 * r)) / 2;
  const s = Math.sqrt(Math.log(u));
  const mu = Math.log(m);
  return {
    quantile: (z: number) => Math.exp(mu + s * z) - EARLY_MIN,
    cdf: (x: number) => (x + EARLY_MIN <= 0 ? 0 : s === 0 ? (x + EARLY_MIN >= m ? 1 : 0) : phi((Math.log(x + EARLY_MIN) - mu) / s)),
  };
}

export interface ArrivalModel {
  spread: ArrivalSpread;
  cdf: (delayMin: number) => number;
  factors: Factor[];
  worstFog?: FogPoint & { level: string };
}

export function predictArrival(first: Leg, fog: FogPoint[] = [], now = new Date()): ArrivalModel {
  const dep = Date.parse(first.scheduledDep);
  const arr = Date.parse(first.scheduledArr);
  const factors: Factor[] = [];

  // What we know, and from when.
  const reported = first.delayUpdatedAt ? Date.parse(first.delayUpdatedAt) : null;
  const d0 = reported !== null ? (first.delayMin ?? 0) : 0;
  let from: number;
  let variance: number;
  if (reported !== null) {
    from = Math.max(reported, dep);
    variance = REPORT_SD ** 2;
    factors.push({ kind: 'report', minutes: d0 });
  } else {
    // Nothing reported: assume it leaves on time, and trust that less once it has left.
    from = dep;
    variance = now.getTime() > dep ? 10 ** 2 : 6 ** 2;
    factors.push({ kind: 'no-report', minutes: 0 });
  }

  // The running nobody has reported on: from then to the (late) arrival.
  const until = Math.max(from, arr + d0 * MIN);
  const unseenH = (until - from) / HOUR;

  // Fog ahead: overlap of each forecast's reach with the unseen running.
  let fogLoss = 0;
  let fogH = 0;
  let worst: (FogPoint & { level: string }) | undefined;
  for (const p of fog) {
    const level = fogLevel(p.visibilityM);
    if (level === 'none') continue;
    if (!worst || p.visibilityM < worst.visibilityM) worst = { ...p, level };
    const at = Date.parse(p.at);
    const h = Math.max(0, Math.min(until, at + FOG_REACH) - Math.max(from, at - FOG_REACH)) / HOUR;
    if (!h) continue;
    const cost = FOG_COST[level];
    fogH += h;
    fogLoss += cost.loss * h;
    variance += cost.varPerH * h;
    factors.push({ kind: 'fog', minutes: Math.round(cost.loss * h), hours: round1(h), place: p.place, level });
  }
  fogH = Math.min(fogH, unseenH);

  // Clear running: makes time back and adds a little spread.
  const clearH = Math.max(0, unseenH - fogH);
  variance += CLEAR_VAR_PER_H * clearH;
  const recovery = Math.min(RECOVERY_MAX_SHARE * Math.max(0, d0 + fogLoss), RECOVERY_PER_H * clearH);
  if (recovery >= 1) factors.push({ kind: 'recovery', minutes: -Math.round(recovery), hours: round1(clearH) });
  if (unseenH >= 0.25) factors.push({ kind: 'unseen', minutes: 0, hours: round1(unseenH) });

  const projected = d0 + fogLoss - recovery;
  const dist = shiftedLogNormal(projected, Math.sqrt(variance));
  const q = (z: number) => Math.round(dist.quantile(z)) + 0; // + 0 turns -0 into 0
  const spread = { p10: q(-1.2816), p50: q(0), p90: q(1.2816) };
  return { spread, cdf: dist.cdf, factors, worstFog: worst };
}

const round1 = (n: number) => Math.round(n * 10) / 10;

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

/** Chance the first train's delay plus the platform change fits in `slackMin`. */
function chanceWithin(cdf: (d: number) => number, slackMin: number, transferMin: number, extraMin: number): number {
  // The change takes its planned time plus anything up to `extraMin` more, evenly.
  const steps = 20;
  let sum = 0;
  for (let k = 0; k <= steps; k++) sum += cdf(slackMin - transferMin - (extraMin * k) / steps);
  return sum / (steps + 1);
}

/** At or above this, a connection is safe; below LIKELY_MISS, call it missed. */
const SAFE_CHANCE = 0.85;
const LIKELY_MISS = 0.5;
/** A later train counts as a plan B only if it's this likely to be caught. */
const PLAN_B_CHANCE = 0.8;
/** Direct trains: "may run late" once the late end passes this, "running late" once the likely delay does. */
const DIRECT_DOUBT_MIN = 30;
const DIRECT_LATE_MIN = 60;

const minutes = (a: number, b: number) => Math.round((a - b) / MIN);

export function assessConnection(input: ConnectionInput, now = new Date()): ConnectionAssessment {
  const { first, second } = input;
  const model = predictArrival(first, input.fog ?? [], now);
  const { spread, cdf, worstFog } = model;
  const factors = [...model.factors];
  const uncertaintyMin = Math.max(0, spread.p90 - spread.p50);
  const at = (delay: number) => clock(new Date(Date.parse(first.scheduledArr) + delay * MIN).toISOString());
  const fogNote = worstFog ? ` ${capitalise(worstFog.level)} fog forecast at ${worstFog.place} around ${clock(worstFog.at)}.` : '';

  if (!second) {
    const lateMin = Math.max(0, spread.p50);
    const level: RiskLevel = spread.p50 >= DIRECT_LATE_MIN ? 'missed' : spread.p90 >= DIRECT_DOUBT_MIN ? 'tight' : 'safe';
    const range = spread.p90 - spread.p10 >= 5 ? `, most likely between ${at(spread.p10)} and ${at(spread.p90)}` : '';
    const message = `${first.trainNo} should reach ${first.to} around ${at(spread.p50)}${range}${lateMin ? ` (about ${lateMin} min late)` : ''}.${fogNote}`;
    return { level, bufferMin: 0, uncertaintyMin, arrival: spread, factors, worstFog, lateMin, message };
  }

  const transferMin = input.transferMin ?? 0;
  const transferDoubtMin = transferDoubt(first.to, transferMin);
  factors.push({ kind: 'transfer', minutes: transferMin, hours: transferDoubtMin / 60, place: first.to });
  const arr = Date.parse(first.scheduledArr);
  const departure = Date.parse(second.scheduledDep) + (second.delayMin ?? 0) * MIN;
  const slack = minutes(departure, arr);
  const makeChance = chanceWithin(cdf, slack, transferMin, transferDoubtMin);
  const bufferMin = slack - transferMin - spread.p50;
  const level: RiskLevel = makeChance >= SAFE_CHANCE ? 'safe' : makeChance >= LIKELY_MISS ? 'tight' : 'missed';

  const options = (input.alternatives ?? [])
    .map((alt) => {
      const altSlack = minutes(Date.parse(alt.scheduledDep) + (alt.delayMin ?? 0) * MIN, arr);
      return { ...alt, bufferMin: altSlack - transferMin - spread.p50, makeChance: chanceWithin(cdf, altSlack, transferMin, transferDoubtMin) };
    })
    .sort((a, b) => Date.parse(a.scheduledDep) - Date.parse(b.scheduledDep));
  const nextOption = options.filter((alt) => alt.makeChance >= PLAN_B_CHANCE)[0];

  const message = describe(level, makeChance, bufferMin, second, nextOption) + fogNote;
  return { level, bufferMin, uncertaintyMin, transferDoubtMin, arrival: spread, makeChance, factors, worstFog, nextOption, options, message };
}

function describe(level: RiskLevel, chance: number, bufferMin: number, second: Leg, next?: Alternative): string {
  const fallback = next ? ` Next option: ${next.trainNo} at ${clock(next.scheduledDep)}.` : '';
  const n = Math.round(chance * 100);
  const pct = chance > 0.99 ? 'over 99%' : chance < 0.01 ? 'under 1%' : `${n}%`;
  // "a 40% chance", "an 8% chance", said the way a person would.
  const odds = chance > 0.99 ? 'over a 99% chance' : chance < 0.01 ? 'less than a 1% chance' : `${/^(8|11|18)/.test(String(n)) ? 'an' : 'a'} ${n}% chance`;
  switch (level) {
    case 'safe':
      return `On track for ${second.trainNo}: ${pct} likely, about ${Math.max(0, bufferMin)} min to spare.`;
    case 'tight':
      return `Connection to ${second.trainNo} is tight: ${odds} of making it.${fallback}`;
    case 'missed':
      return `You will likely miss ${second.trainNo}: ${chance < 0.01 ? odds : `only ${odds}`} of making it.${fallback || ' No later option saved.'}`;
  }
}

const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' }).toUpperCase();

const capitalise = (s: string) => s[0].toUpperCase() + s.slice(1);

const RANK: Record<RiskLevel, number> = { safe: 0, tight: 1, missed: 2 };

/** Alert only when things get worse, so a flapping feed doesn't spam the rider. */
export function shouldAlert(previous: RiskLevel | undefined, current: RiskLevel): boolean {
  if (current === 'safe') return false;
  return previous === undefined || RANK[current] > RANK[previous];
}

// ---------- When to tell the rider ----------
//
// Train updates arrive in fits and starts, so a connection near a threshold can
// bounce between levels from one check to the next. Alerting on every bounce
// trains people to ignore alerts. This follows the usual alarm-management
// practice (ISA-18.2 / EEMUA 191: deadband, on-delay, re-alarm on real change):
// - a deadband: a level is entered at its threshold but only left once the
//   chance is clearly past it again;
// - an on-delay: a worse level must hold on two checks in a row, unless it's far
//   past the line or the first train is nearly in, when waiting costs the rider
//   time to act on plan B;
// - re-alert at the same level only on a real further drop;
// - one "back on track" message once it has clearly recovered.

/** What was last said to the rider about a trip, kept between checks. */
export interface AlertMemory {
  /** The level the rider was last told about. */
  told: RiskLevel;
  /** The chance of making the connection when they were told. */
  toldChance?: number;
  toldAt?: string;
  /** A worse level seen on the last check but not yet confirmed. */
  pending?: RiskLevel;
}

export interface AlertToSend {
  kind: 'worse' | 'dropped' | 'recovered';
  title: string;
  body: string;
}

/** How far past a threshold the chance must come back before the level is left. */
const DEADBAND = 0.05;
/** The direct-train deadband, in minutes. */
const DIRECT_DEADBAND_MIN = 10;
/** Far enough past a threshold to alert at once. */
const CLEAR_MARGIN = 0.1;
/** A further drop at the same level worth a new alert. */
const REALERT_DROP = 0.2;
/** Inside this many minutes of the first train's arrival, don't wait for confirmation. */
const NO_WAIT_MIN = 45;

/** The level, with a deadband around the thresholds relative to what the rider was told. */
function steadyLevel(result: ConnectionAssessment, told: RiskLevel): RiskLevel {
  const c = result.makeChance;
  if (c === undefined) {
    // Direct trains: the same deadband, in minutes late.
    const { p50, p90 } = result.arrival;
    if (told === 'missed' && p50 >= DIRECT_LATE_MIN - DIRECT_DEADBAND_MIN) return 'missed';
    if (told !== 'safe' && result.level === 'safe' && p90 >= DIRECT_DOUBT_MIN - DIRECT_DEADBAND_MIN) return 'tight';
    return result.level;
  }
  if (told === 'missed' && c < LIKELY_MISS + DEADBAND) return 'missed';
  if (told !== 'safe' && c < SAFE_CHANCE + DEADBAND) return c < LIKELY_MISS ? 'missed' : 'tight';
  return result.level;
}

function farPast(result: ConnectionAssessment, level: RiskLevel): boolean {
  const c = result.makeChance;
  if (c === undefined) return level === 'missed';
  return level === 'missed' ? c < LIKELY_MISS - CLEAR_MARGIN : c < SAFE_CHANCE - CLEAR_MARGIN;
}

/**
 * Decide whether to alert after a check. Returns what to send, if anything,
 * and the memory to keep for the next check.
 */
export function decideAlert(
  memory: AlertMemory | null | undefined,
  result: ConnectionAssessment,
  trip: { first: Leg; second?: Leg | null },
  now = new Date(),
): { send: AlertToSend | null; memory: AlertMemory } {
  const told = memory?.told ?? 'safe';
  const level = steadyLevel(result, told);
  const nowIso = now.toISOString();
  const direct = !trip.second;
  const firstIn = Date.parse(trip.first.scheduledArr) + (result.arrival?.p50 ?? trip.first.delayMin ?? 0) * MIN;
  const nearlyIn = firstIn - now.getTime() < NO_WAIT_MIN * MIN;

  const title = (l: RiskLevel) =>
    direct ? (l === 'missed' ? 'Train running late' : 'Train may run late') : l === 'missed' ? 'Connection at risk' : 'Connection getting tight';

  // Worse than what they were told: confirm it on a second check unless it's clear-cut or urgent.
  if (RANK[level] > RANK[told]) {
    const confirmed = memory?.pending !== undefined && RANK[memory.pending] >= RANK[told] + 1;
    if (confirmed || farPast(result, level) || nearlyIn) {
      return {
        send: { kind: 'worse', title: title(level), body: result.message },
        memory: { told: level, toldChance: result.makeChance, toldAt: nowIso },
      };
    }
    return { send: null, memory: { ...(memory ?? { told }), pending: level } };
  }

  // Clearly recovered from a warning.
  if (level === 'safe' && told !== 'safe') {
    return {
      send: { kind: 'recovered', title: direct ? 'Train back on time' : 'Connection back on track', body: result.message },
      memory: { told: 'safe', toldChance: result.makeChance, toldAt: nowIso },
    };
  }

  // Same warning, but a lot less likely to make it than when they were told.
  if (
    level !== 'safe' &&
    level === told &&
    result.makeChance !== undefined &&
    memory?.toldChance !== undefined &&
    memory.toldChance - result.makeChance >= REALERT_DROP
  ) {
    return {
      send: { kind: 'dropped', title: `${title(level)}: now ${Math.round(result.makeChance * 100)}%`, body: result.message },
      memory: { told: level, toldChance: result.makeChance, toldAt: nowIso },
    };
  }

  // Nothing worth saying; an unconfirmed worsening that didn't hold is dropped.
  return { send: null, memory: { told, toldChance: memory?.toldChance, toldAt: memory?.toldAt } };
}
