// The day as a departures board: one line per thing that happens at a time,
// trains, fog, clean air and pickups together, in the order they come. Built
// from verdicts the app has already worked out, like the home briefing.

import { aqiFromPm25, categorise } from './air.ts';
import { fogLevel } from './forecast.ts';
import { heldUntil } from './relief.ts';

export type BoardTone = 'missed' | 'tight' | 'safe' | 'neutral';
export type BoardTab = 'fog' | 'air' | 'relief';

export interface BoardLeg {
  trainNo: string;
  from: string;
  to: string;
  /** Departure, ms, with any delay already added. */
  dep: number;
  /** Arrival, ms, with any delay already added. */
  arr: number;
  /** How late it's likely to be, in minutes: the figure `arr` already includes. */
  delayMin?: number;
  /** How late riders last said it was, when that differs from the likely figure. */
  reportedMin?: number;
}

export interface BoardTrip {
  id: string;
  first: BoardLeg;
  /** The booked connection, if any. */
  second?: BoardLeg;
  level: 'safe' | 'tight' | 'missed';
  /** Connections: the chance of making the second train. */
  makeChance?: number;
  /** Direct trains: likely minutes late at the destination. */
  lateMin?: number;
  planB?: { trainNo: string; dep: number; makeChance: number };
}

export interface BoardFog {
  station: string;
  hours: { at: number; vis: number }[];
}

export interface BoardGround {
  id: string;
  name: string;
  pm25Now: number | null;
  /** The ground's verdict now, as the Air screen says it. */
  verdict: { tone: BoardTone; title: string; sub: string };
  playNow: boolean;
  /** A cleaner window ahead, when there is one worth waiting for. */
  window?: { start: number; end: number; pm25: number; chanceClean?: number };
}

export interface BoardPickup {
  id: string;
  /** "6 jackets" */
  what: string;
  /** Where they're waiting. */
  where: string;
  claimedAt: string;
}

export interface BoardInput {
  now: number;
  trips: BoardTrip[];
  fog: BoardFog[];
  grounds: BoardGround[];
  pickups: BoardPickup[];
  shelters: { short: number; waiting: number } | null;
  /** Clock time for notes, with the day when it isn't today: "3 PM tomorrow". */
  clock: (ms: number) => string;
}

export type BoardKind = 'train' | 'fog' | 'air' | 'pickup' | 'shelter';

export interface BoardRow {
  id: string;
  kind: BoardKind;
  /** When it happens, ms. Things true now carry `now`. */
  at: number;
  /** Windows: when they end. */
  until?: number;
  what: string;
  where: string;
  status: string;
  tone: BoardTone;
  tab: BoardTab;
  /** The line shown when the row is opened. */
  note: string;
}

const MIN = 60_000;
const HOUR = 60 * MIN;
/** How far ahead the board looks. */
export const BOARD_HOURS = 36;

export const pct = (c: number) => (c > 0.99 ? 'over 99%' : c < 0.01 ? 'under 1%' : `${Math.round(c * 100)}%`);

const AIR_TONE: Record<string, BoardTone> = { Good: 'safe', Satisfactory: 'safe', Moderate: 'tight', Poor: 'tight', 'Very poor': 'missed', Severe: 'missed' };
const RANK: Record<BoardTone, number> = { missed: 0, tight: 1, safe: 2, neutral: 3 };

/** ", 77 min late" or ", reported 40 min late; fog ahead likely adds about 37 more". */
function lateWhy(leg: BoardLeg) {
  const late = leg.delayMin ?? 0;
  const reported = leg.reportedMin;
  if (reported != null && late - reported >= 5) return `, reported ${reported} min late; fog ahead likely adds about ${late - reported} more`;
  return late >= 5 ? `, ${late} min late` : '';
}

function trainRows(trip: BoardTrip, now: number, clock: BoardInput['clock']): BoardRow[] {
  const rows: BoardRow[] = [];
  const { first, second } = trip;
  const late = first.delayMin ?? 0;
  const lateText = late >= 5 ? `${late} MIN LATE` : 'ON TIME';
  const lateTone: BoardTone = late >= 30 ? 'tight' : 'safe';
  if (first.dep > now) {
    rows.push({
      id: `${trip.id}-1`,
      kind: 'train',
      at: first.dep,
      what: first.trainNo,
      where: first.to,
      status: lateText,
      tone: lateTone,
      tab: 'fog',
      note: `Leaves ${first.from} at ${clock(first.dep)}, due at ${first.to} around ${clock(first.arr)}.`,
    });
  } else if (first.arr > now) {
    rows.push({
      id: `${trip.id}-1`,
      kind: 'train',
      at: first.arr,
      what: first.trainNo,
      where: `Arrives ${first.to}`,
      status: second ? lateText : trip.lateMin ? `${trip.lateMin} MIN LATE` : 'ON TIME',
      tone: second ? lateTone : (trip.lateMin ?? 0) >= 30 ? 'tight' : 'safe',
      tab: 'fog',
      note: `On the way${lateWhy(first)}. Likely at ${first.to} around ${clock(first.arr)}.`,
    });
  }
  if (!second || second.dep <= now) return rows;

  const chance = trip.makeChance ?? 0;
  rows.push({
    id: `${trip.id}-2`,
    kind: 'train',
    at: second.dep,
    what: second.trainNo,
    where: second.to,
    status: trip.level === 'missed' ? 'LIKELY MISSED' : trip.level === 'tight' ? `TIGHT, ${pct(chance).toUpperCase()}` : `${pct(chance).toUpperCase()} LIKELY`,
    tone: trip.level,
    tab: 'fog',
    note:
      trip.level === 'missed'
        ? `Leaves ${second.from} at ${clock(second.dep)}, before ${first.trainNo} is likely to get there (${clock(first.arr)}).`
        : `Change at ${second.from}: ${first.trainNo} likely in at ${clock(first.arr)}, ${second.trainNo} leaves at ${clock(second.dep)}.`,
  });
  if (trip.level === 'missed' && trip.planB && trip.planB.dep > now) {
    const b = trip.planB;
    rows.push({
      id: `${trip.id}-b`,
      kind: 'train',
      at: b.dep,
      what: b.trainNo,
      where: second.to,
      status: `PLAN B, ${pct(b.makeChance).toUpperCase()}`,
      tone: b.makeChance >= 0.8 ? 'safe' : 'tight',
      tab: 'fog',
      note: `The next train from ${second.from} to ${second.to}: ${pct(b.makeChance)} likely you make it.`,
    });
  }
  return rows;
}

/** The worst fog along the journeys in the hours ahead: each thick spell, and how thick it gets. */
function fogRow(fog: BoardFog[], now: number, clock: BoardInput['clock']): BoardRow | null {
  let worst: { station: string; spells: { start: number; end: number }[]; at: number; vis: number } | null = null;
  let thickStations = 0;
  for (const f of fog) {
    const ahead = f.hours.filter((h) => h.at >= now - 30 * MIN && h.at <= now + BOARD_HOURS * HOUR).sort((a, b) => a.at - b.at);
    const thick = ahead.filter((h) => h.vis < 200);
    if (!thick.length) continue;
    thickStations++;
    const low = thick.reduce((a, b) => (b.vis < a.vis ? b : a));
    if (worst && low.vis >= worst.vis) continue;
    // Runs of thick hours; a spell ends at the first clearer hour after it.
    const spells: { start: number; end: number }[] = [];
    ahead.forEach((h, i) => {
      if (h.vis >= 200) return;
      const last = spells[spells.length - 1];
      if (last && i > 0 && ahead[i - 1].vis < 200) last.end = ahead[i + 1]?.at ?? h.at + HOUR;
      else spells.push({ start: Math.max(now, h.at), end: ahead[i + 1]?.at ?? h.at + HOUR });
    });
    worst = { station: f.station, spells, at: low.at, vis: low.vis };
  }
  if (!worst) return null;
  const level = fogLevel(worst.vis);
  const others = thickStations - 1;
  const [first, ...more] = worst.spells;
  const when = worst.spells.map((s) => `${clock(s.start)} to ${clock(s.end)}`).join(', and again ');
  return {
    id: 'fog',
    kind: 'fog',
    at: first.start,
    until: more.length ? undefined : first.end,
    what: 'Thick fog',
    where: others ? `${worst.station} +${others}` : worst.station,
    status: `DOWN TO ${Math.round(worst.vis)} M`,
    tone: level === 'very dense' ? 'missed' : 'tight',
    tab: 'fog',
    note: `Under 200 m visibility ${when}; thickest around ${clock(worst.at)}${others ? `. Thick at ${others} more station${others > 1 ? 's' : ''} on your journeys too` : ''}. Trains slow down in fog this thick.`,
  };
}

function airRow(g: BoardGround, now: number, clock: BoardInput['clock']): BoardRow | null {
  if (g.pm25Now === null) return null;
  const aqiNow = aqiFromPm25(g.pm25Now);
  if (g.playNow) {
    return { id: `air-${g.id}`, kind: 'air', at: now, what: 'Play now', where: g.name, status: `AQI ${aqiNow}`, tone: 'safe', tab: 'air', note: g.verdict.sub };
  }
  const w = g.window;
  if (w && w.end > now) {
    const cat = categorise(w.pm25);
    const harsh = cat === 'Very poor' || cat === 'Severe';
    return {
      id: `air-${g.id}`,
      kind: 'air',
      at: Math.max(now, w.start),
      until: w.end,
      what: harsh ? 'Least bad air' : 'Cleanest air',
      where: g.name,
      status: harsh ? 'STAY INDOORS' : `AQI ${aqiFromPm25(w.pm25)}`,
      tone: AIR_TONE[cat] ?? 'neutral',
      tab: 'air',
      note: `${clock(w.start)} to ${clock(w.end)}, AQI about ${aqiFromPm25(w.pm25)} against ${aqiNow} now${w.chanceClean != null ? `; ${pct(w.chanceClean)} chance it stays Satisfactory` : ''}.`,
    };
  }
  return {
    id: `air-${g.id}`,
    kind: 'air',
    at: now,
    what: g.verdict.title,
    where: g.name,
    status: `AQI ${aqiNow}`,
    tone: g.verdict.tone,
    tab: 'air',
    note: g.verdict.sub,
  };
}

export function boardRows(input: BoardInput): BoardRow[] {
  const { now, clock } = input;
  const rows: BoardRow[] = [];
  for (const trip of input.trips) rows.push(...trainRows(trip, now, clock));
  const fog = fogRow(input.fog, now, clock);
  if (fog) rows.push(fog);
  for (const g of input.grounds.slice(0, 2)) {
    const r = airRow(g, now, clock);
    if (r) rows.push(r);
  }
  for (const p of input.pickups) {
    const ends = heldUntil(p.claimedAt);
    if (ends <= now) continue;
    rows.push({
      id: `pickup-${p.id}`,
      kind: 'pickup',
      at: ends,
      what: p.what,
      where: p.where,
      status: 'HOLD ENDS',
      tone: ends - now < HOUR ? 'tight' : 'neutral',
      tab: 'relief',
      note: `Held for you until ${clock(ends)}. Deliver them, or say you're still on it, before then; otherwise they go back for other volunteers.`,
    });
  }
  const s = input.shelters;
  if (s && s.short > 0) {
    rows.push({
      id: 'shelters',
      kind: 'shelter',
      at: now,
      what: 'Warm clothes',
      where: `${s.short} shelter${s.short > 1 ? 's' : ''} asking`,
      status: s.waiting ? `${s.waiting} WAITING` : 'NEEDS CARRIERS',
      tone: 'tight',
      tab: 'relief',
      note: s.waiting
        ? `${s.waiting} donated item${s.waiting > 1 ? 's are' : ' is'} waiting at collection points for someone to carry them.`
        : 'Nothing is waiting at collection points yet; a donation would help.',
    });
  }
  return rows
    .filter((r) => r.at <= now + BOARD_HOURS * HOUR)
    .sort((a, b) => a.at - b.at || RANK[a.tone] - RANK[b.tone]);
}

/** The day in one sentence, in the order things happen: what goes wrong, and the good window. */
export function boardSummary(rows: BoardRow[], clock: BoardInput['clock'], now: number): string {
  const parts: string[] = [];
  for (const r of rows) {
    const when = r.at <= now + 5 * MIN ? 'now' : `at ${clock(r.at)}`;
    if (r.kind === 'train' && r.tone === 'missed') parts.push(`likely to miss ${r.what} ${when}`);
    else if (r.kind === 'train' && r.status.startsWith('PLAN B')) parts.push(`Plan B is ${r.what} ${when}`);
    else if (r.kind === 'fog') parts.push(r.at <= now + 5 * MIN ? `thick fog near ${r.where.replace(/ \+\d+$/, '')} now` : `thick fog near ${r.where.replace(/ \+\d+$/, '')} from ${clock(r.at)}`);
    else if (r.kind === 'air' && r.until && parts.every((p) => !p.includes('air'))) parts.push(`cleanest air ${clock(r.at)} to ${clock(r.until)} at ${r.where}`);
    else if (r.kind === 'air' && r.what === 'Play now' && parts.every((p) => !p.includes('air'))) parts.push(`clean air now at ${r.where}`);
  }
  if (!parts.length) return rows.length ? 'Nothing on your day looks likely to go wrong.' : '';
  const text = parts.slice(0, 3).join('; ');
  return text[0].toUpperCase() + text.slice(1) + '.';
}
