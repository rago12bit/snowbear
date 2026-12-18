// Matching donated warm clothing to what shelters have asked for.

export type ItemKind = 'blanket' | 'jacket' | 'sweater' | 'socks' | 'cap' | 'other';

export interface Bundle {
  id: string;
  pointId: string;
  kind: ItemKind;
  quantity: number;
  status: 'AVAILABLE' | 'CLAIMED' | 'DELIVERED';
  /** Set when claimed for a specific shelter need. */
  needId?: string | null;
}

export interface Need {
  id: string;
  shelterId: string;
  kind: ItemKind;
  quantity: number;
  fulfilled: number;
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

export interface Suggestion {
  bundleId: string;
  needId: string;
  pointName: string;
  shelterName: string;
  kind: ItemKind;
  quantity: number;
  distanceKm: number;
}

import { haversineKm } from './air.ts';

/**
 * Greedy pickup suggestions: for each open need, nearest available bundles of
 * the same kind until the need is covered. Each bundle is used once.
 */
export function suggestPickups(
  bundles: Bundle[],
  needs: Need[],
  points: Place[],
  shelters: Place[],
): Suggestion[] {
  const pointById = new Map(points.map((p) => [p.id, p]));
  const shelterById = new Map(shelters.map((s) => [s.id, s]));
  const used = new Set<string>();
  const out: Suggestion[] = [];

  for (const need of needs) {
    const shelter = shelterById.get(need.shelterId);
    if (!shelter) continue;
    let remaining = remainingNeed(need, bundles);

    const candidates = bundles
      .filter((b) => b.status === 'AVAILABLE' && b.kind === need.kind && !used.has(b.id))
      .map((b) => ({ b, point: pointById.get(b.pointId) }))
      .filter((c): c is { b: Bundle; point: Place } => !!c.point)
      .map((c) => ({ ...c, distanceKm: haversineKm(c.point, shelter) }))
      .sort((a, b) => a.distanceKm - b.distanceKm);

    for (const { b, point, distanceKm } of candidates) {
      if (remaining <= 0) break;
      used.add(b.id);
      remaining -= b.quantity;
      out.push({
        bundleId: b.id,
        needId: need.id,
        pointName: point.name,
        shelterName: shelter.name,
        kind: b.kind,
        quantity: b.quantity,
        distanceKm: Math.round(distanceKm * 10) / 10,
      });
    }
  }
  return out;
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
  if (left < bundle.quantity) return { state: 'partly', stillNeeded: left };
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
