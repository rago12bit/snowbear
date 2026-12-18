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
