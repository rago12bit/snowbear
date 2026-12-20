// Matching donated warm clothing to what shelters have asked for.

import { haversineKm, phi } from './air.ts';

export type ItemKind = 'blanket' | 'jacket' | 'sweater' | 'socks' | 'cap' | 'mattress' | 'durrie' | 'other';

export interface Bundle {
  id: string;
  pointId: string;
  kind: ItemKind;
  quantity: number;
  status: 'AVAILABLE' | 'CLAIMED' | 'DELIVERED';
  /** Set when claimed for a specific shelter need. */
  needId?: string | null;
  /** How many the shelter still needed when it was claimed (at most the bundle's size). */
  claimedFor?: number | null;
}

export interface Need {
  id: string;
  shelterId: string;
  kind: ItemKind;
  quantity: number;
  fulfilled: number;
  /** When the shelter asked (ISO); the longer unmet, the more it matters. */
  createdAt?: string;
}

export interface Place {
  id: string;
  name: string;
  lat: number;
  lon: number;
}

/**
 * Clothes handed in at the shelter itself, against one of its requests. These
 * never pass through a pickup, so they aren't in the request's fulfilled count.
 */
export function droppedAtShelter(need: Need, bundles: Bundle[]): number {
  return bundles.filter((b) => b.status === 'DELIVERED' && b.needId === need.id && b.pointId === need.shelterId).reduce((sum, b) => sum + b.quantity, 0);
}

/** Quantity still uncovered: asked for, minus delivered, minus pickups already on the way. */
export function remainingNeed(need: Need, bundles: Bundle[]): number {
  const onTheWay = bundles
    .filter((b) => b.status === 'CLAIMED' && b.needId === need.id)
    .reduce((sum, b) => sum + b.quantity, 0);
  return Math.max(0, need.quantity - need.fulfilled - droppedAtShelter(need, bundles) - onTheWay);
}

// ---------- How cold tonight is, in IMD's terms ----------

export type ColdLevel = 'none' | 'cold' | 'cold wave' | 'severe cold wave';

/**
 * India Meteorological Department criteria for the plains: a cold wave is
 * considered once the minimum is 10 °C or less; 4 °C or less is a cold wave
 * outright and 2 °C or less a severe one.
 */
export const coldLevel = (low: number): ColdLevel => (low <= 2 ? 'severe cold wave' : low <= 4 ? 'cold wave' : low <= 10 ? 'cold' : 'none');

/** How much harder a cold night is on someone without enough to keep warm: 1 above 10 °C, up to 4 by 1 °C. */
export const coldWeight = (low: number | undefined) => (low === undefined ? 1.5 : 1 + Math.min(3, Math.max(0, (10 - low) / 3)));

// ---------- Who needs it most ----------
//
// Deprivation cost (Holguín-Veras et al., humanitarian logistics): the harm of
// going without grows with how long people go without, faster than linearly.
// Here each item still needed counts once, scaled by tonight's cold and by
// how long the request has waited (doubling about every 33 hours).

/** Hours for the deprivation weight to grow by e. */
const DEPRIVATION_SCALE_H = 48;

export function urgencyPerItem(need: Pick<Need, 'createdAt'>, low: number | undefined, now = new Date()): number {
  const waitedH = need.createdAt ? Math.max(0, (now.getTime() - Date.parse(need.createdAt)) / 3_600_000) : 0;
  return coldWeight(low) * Math.exp(waitedH / DEPRIVATION_SCALE_H);
}

export interface Urgency {
  needId: string;
  stillNeeded: number;
  perItem: number;
  total: number;
  waitedH: number;
  cold: ColdLevel | null;
}

/** Open requests, most urgent first. `lows` maps shelter id to tonight's low. */
export function rankNeeds(needs: Need[], bundles: Bundle[], lows: Record<string, number | undefined>, now = new Date()): Urgency[] {
  return needs
    .map((n) => {
      const stillNeeded = remainingNeed(n, bundles);
      const low = lows[n.shelterId];
      const perItem = urgencyPerItem(n, low, now);
      return {
        needId: n.id,
        stillNeeded,
        perItem,
        total: stillNeeded * perItem,
        waitedH: n.createdAt ? Math.max(0, (now.getTime() - Date.parse(n.createdAt)) / 3_600_000) : 0,
        cold: low === undefined ? null : coldLevel(low),
      };
    })
    .filter((u) => u.stillNeeded > 0)
    .sort((a, b) => b.total - a.total);
}

// ---------- Will there be a bed tonight ----------
//
// Tonight's occupancy from the shelter's last nights (the way shelters forecast
// from their own census), nudged up on cold nights: studies of Calgary's
// shelters find weather can raise use by 10 to 15%. The chance of a bed is the
// chance tonight's count stays under capacity.

/** Extra share of the usual guests on a cold-wave night (4 °C or colder), less on milder ones. */
const COLD_UPLIFT = 0.15;

export interface BedOdds {
  /** Chance at least one bed is free tonight, 0 to 1. */
  chance: number;
  /** Likely guests tonight. */
  expected: number;
  /** Likely free beds tonight. */
  free: number;
  /** Range of the nights seen. */
  low: number;
  high: number;
  nights: number;
}


export function bedOdds(capacity: number, nights: (number | null)[] | undefined, lastNight: number | null, tonightLow?: number): BedOdds | null {
  const seen = (nights ?? []).filter((n): n is number => n !== null && n >= 0);
  if (seen.length === 0 && lastNight === null) return null;
  const series = seen.length ? seen : [lastNight!];
  // Recent nights count more: weights double toward the latest.
  const weights = series.map((_, i) => 2 ** (i / 3));
  const wsum = weights.reduce((a, b) => a + b, 0);
  const mean = series.reduce((sum, v, i) => sum + v * weights[i], 0) / wsum;
  const variance = series.reduce((sum, v, i) => sum + weights[i] * (v - mean) ** 2, 0) / wsum;
  const uplift = tonightLow === undefined ? 0 : COLD_UPLIFT * Math.min(1, Math.max(0, (10 - tonightLow) / 6));
  const expected = mean * (1 + uplift);
  // At least a couple of people either way, more for big shelters, more with fewer nights to go on.
  const sd = Math.sqrt(variance + (2 + 0.05 * mean) ** 2 + (series.length < 4 ? (0.1 * mean) ** 2 : 0));
  // A bed is free if tonight's count stays at capacity minus one or below.
  const chance = phi((capacity - 0.5 - expected) / sd);
  return {
    chance,
    expected: Math.round(expected),
    free: Math.max(0, Math.round(capacity - expected)),
    low: Math.min(...series),
    high: Math.max(...series),
    nights: series.length,
  };
}

// ---------- Which pickups ----------

export interface Suggestion {
  bundleId: string;
  needId: string;
  pointName: string;
  shelterName: string;
  kind: ItemKind;
  quantity: number;
  distanceKm: number;
  /** Driving minutes, roughly. */
  minutes: number;
  /** Items of this bundle the request can use. */
  useful: number;
  /** Urgency per item at the shelter. */
  perItem: number;
}


/** Road distance is about 1.4 times the straight line in Delhi; city driving about 22 km/h. */
const DETOUR = 1.4;
const CITY_KMH = 22;
/** Loading, finding the caretaker, the donation slip. */
const HANDLING_MIN = 15;
/** How much driving one item of ordinary urgency is worth, in minutes. */
const MINUTES_PER_ITEM = 6;

export const drivingMinutes = (km: number) => Math.round(((km * DETOUR) / CITY_KMH) * 60);

/**
 * Solve the assignment of bundles to requests with the Hungarian algorithm
 * (Kuhn-Munkres; OR-Tools calls this linear sum assignment), maximising
 * deprivation relieved minus driving, the objective Holguín-Veras recommends.
 * A request can take several bundles, so it is solved in rounds until nothing
 * worthwhile is left.
 */
export function suggestPickups(
  bundles: Bundle[],
  needs: Need[],
  points: Place[],
  shelters: Place[],
  context: { lows?: Record<string, number | undefined>; now?: Date } = {},
): Suggestion[] {
  const now = context.now ?? new Date();
  const lows = context.lows ?? {};
  const pointById = new Map(points.map((p) => [p.id, p]));
  const shelterById = new Map(shelters.map((s) => [s.id, s]));
  const left = new Map(needs.map((n) => [n.id, remainingNeed(n, bundles)]));
  const open = needs.filter((n) => shelterById.has(n.shelterId));
  const available = bundles.filter((b) => b.status === 'AVAILABLE' && pointById.has(b.pointId));
  const out: Suggestion[] = [];
  const used = new Set<string>();

  for (let round = 0; round < 6; round++) {
    const rows = available.filter((b) => !used.has(b.id));
    const cols = open.filter((n) => (left.get(n.id) ?? 0) > 0);
    if (!rows.length || !cols.length) break;
    const pair = (b: Bundle, n: Need) => {
      if (b.kind !== n.kind) return null;
      const km = haversineKm(pointById.get(b.pointId)!, shelterById.get(n.shelterId)!);
      const minutes = drivingMinutes(km) + HANDLING_MIN;
      const useful = Math.min(b.quantity, left.get(n.id)!);
      const perItem = urgencyPerItem(n, lows[n.shelterId], now);
      const value = useful * perItem * MINUTES_PER_ITEM - minutes;
      return { km, minutes, useful, perItem, value };
    };
    const scores = rows.map((b) => cols.map((n) => pair(b, n)));
    const assignment = hungarianMax(scores.map((r) => r.map((p) => (p && p.value > 0 ? p.value : 0))));
    let progress = false;
    assignment.forEach((c, r) => {
      const p = c === -1 ? null : scores[r][c];
      if (!p || p.value <= 0) return;
      const b = rows[r];
      const n = cols[c];
      used.add(b.id);
      left.set(n.id, left.get(n.id)! - b.quantity);
      progress = true;
      out.push({
        bundleId: b.id,
        needId: n.id,
        pointName: pointById.get(b.pointId)!.name,
        shelterName: shelterById.get(n.shelterId)!.name,
        kind: b.kind,
        quantity: b.quantity,
        distanceKm: Math.round(p.km * 10) / 10,
        minutes: p.minutes - HANDLING_MIN,
        useful: p.useful,
        perItem: Math.round(p.perItem * 100) / 100,
      });
    });
    if (!progress) break;
  }
  // Most warmth per minute first.
  return out.sort((a, b) => (b.useful * b.perItem) / (b.minutes + HANDLING_MIN) - (a.useful * a.perItem) / (a.minutes + HANDLING_MIN));
}

/**
 * Hungarian algorithm for a rectangular matrix, maximising the total. Returns,
 * for each row, the column it gets, or -1. O(n^3); fine for dozens of items.
 */
export function hungarianMax(value: number[][]): number[] {
  const rows = value.length;
  const cols = rows ? value[0].length : 0;
  const n = Math.max(rows, cols);
  if (n === 0) return [];
  const max = Math.max(0, ...value.flat());
  // Square cost matrix: maximising value is minimising (max - value); padding costs max.
  const cost = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i < rows && j < cols ? max - value[i][j] : max)));
  const u = new Array(n + 1).fill(0);
  const v = new Array(n + 1).fill(0);
  const p = new Array(n + 1).fill(0);
  const way = new Array(n + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array(n + 1).fill(Infinity);
    const usedCol = new Array(n + 1).fill(false);
    do {
      usedCol[j0] = true;
      const i0 = p[j0];
      let delta = Infinity;
      let j1 = 0;
      for (let j = 1; j <= n; j++) {
        if (usedCol[j]) continue;
        const cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
        if (cur < minv[j]) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j] < delta) {
          delta = minv[j];
          j1 = j;
        }
      }
      for (let j = 0; j <= n; j++) {
        if (usedCol[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else minv[j] -= delta;
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0);
  }
  const result = new Array(rows).fill(-1);
  for (let j = 1; j <= n; j++) if (p[j] && p[j] <= rows && j <= cols) result[p[j] - 1] = j - 1;
  return result;
}

/** What has become of the request a claimed pickup is heading to. */
export type PickupCheck =
  | { state: 'open' }
  | { state: 'withdrawn' }
  | { state: 'covered' }
  | { state: 'partly'; stillNeeded: number };

/**
 * A request can change after a volunteer sets off: the shelter withdraws it, or
 * other donors cover it. Like a commitment against a request in Sahana Eden's
 * relief requests, a pickup is checked against what the request still needs
 * without counting the pickup itself.
 */
export function checkPickup(bundle: Bundle, needs: Need[], bundles: Bundle[]): PickupCheck {
  if (!bundle.needId) return { state: 'open' };
  const need = needs.find((n) => n.id === bundle.needId);
  if (!need) return { state: 'withdrawn' };
  const left = remainingNeed(
    need,
    bundles.filter((b) => b.id !== bundle.id),
  );
  if (left <= 0) return { state: 'covered' };
  // Only a change since the claim counts: a load bigger than the request was
  // known when it was taken, and the plan already said so.
  const expected = Math.min(bundle.quantity, bundle.claimedFor ?? bundle.quantity);
  if (left < expected) return { state: 'partly', stillNeeded: left };
  return { state: 'open' };
}

export interface Reroute {
  needId: string;
  shelter: Place;
  stillNeeded: number;
  distanceKm: number;
}

/** Other open requests for the same kind of clothes, nearest to `from` first. */
export function rerouteOptions(bundle: Bundle, needs: Need[], bundles: Bundle[], shelters: Place[], from: { lat: number; lon: number }, limit = 3): Reroute[] {
  const byId = new Map(shelters.map((s) => [s.id, s]));
  return needs
    .filter((n) => n.kind === bundle.kind && n.id !== bundle.needId)
    .map((n) => ({ n, shelter: byId.get(n.shelterId), stillNeeded: remainingNeed(n, bundles) }))
    .filter((x): x is { n: Need; shelter: Place; stillNeeded: number } => !!x.shelter && x.stillNeeded > 0)
    .map(({ n, shelter, stillNeeded }) => ({ needId: n.id, shelter, stillNeeded, distanceKm: Math.round(haversineKm(from, shelter) * 10) / 10 }))
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, limit);
}

// ---------- Claims that lapse ----------
//
// A claimed bundle is held for the volunteer who claimed it. One who forgets
// would otherwise keep blankets off everyone's list all night, so a claim not
// delivered within CLAIM_HOLD_H goes back for others, unless the volunteer
// says they're still on it, which holds it again from then.

export const CLAIM_HOLD_H = 3;

/** When a claim made (or last held) at this time lapses, in ms. */
export const heldUntil = (claimedAt: string) => Date.parse(claimedAt) + CLAIM_HOLD_H * 3_600_000;

/** Whether a claim's hold has run out. */
export const isLapsed = (status: unknown, claimedAt: unknown, now = Date.now()) => status === 'CLAIMED' && typeof claimedAt === 'string' && heldUntil(claimedAt) <= now;

/** Claimed bundles whose hold has run out. */
export function lapsedClaims<T extends { status?: string | null; claimedAt?: string | null }>(bundles: T[], now = Date.now()): T[] {
  return bundles.filter((b) => isLapsed(b.status, b.claimedAt, now));
}
