// Delay reports shared between riders: when anyone on a train reports how
// late it is, everyone tracking that train gets the newer figure.

import type { Leg } from './fog.ts';

export interface RiderReport {
  /** Hash of rider and train (see riderKey): one rider counts once. */
  rider?: string;
  delayMin: number;
  /** ISO time the rider reported it. */
  reportedAt: string;
  /** Worked out from the rider's phone on the train, checked against the route. */
  onboard?: boolean | null;
}

/** Reports older than this say little about where the train is now. */
export const CROWD_FRESH_H = 3;
/** Reports this close to the newest one are read together, so one wrong figure can't swing it. */
const TOGETHER_MIN = 20;
/** A daily train runs again a day later: only reports from this run count. */
const RUN_BEFORE_H = 8;
const RUN_AFTER_H = 1;
const MAX_DELAY_MIN = 12 * 60;
/** Riders within this of the figure count as agreeing with it. */
const AGREE_MIN = 10;

export interface CrowdDelay {
  delayMin: number;
  /** The newest report's time. */
  reportedAt: string;
  /** How many reports the figure is read from. */
  riders: number;
  /** How many of them are within AGREE_MIN of it. */
  agree: number;
  /** How many of them came from a phone on the train. */
  onboard: number;
}

/**
 * What riders say about this leg's train right now: the median of the newest
 * reports from this run, or null if there are none fresh enough. A report
 * worked out from a phone on the train counts twice: its place was checked.
 */
export function crowdDelay(leg: Pick<Leg, 'scheduledDep' | 'scheduledArr'>, reports: RiderReport[], nowMs = Date.now()): CrowdDelay | null {
  const H = 3_600_000;
  const from = Math.max(Date.parse(leg.scheduledDep) - RUN_BEFORE_H * H, nowMs - CROWD_FRESH_H * H);
  const to = Math.min(Date.parse(leg.scheduledArr) + RUN_AFTER_H * H, nowMs + 60_000);
  const usable = reports
    .filter((r) => Number.isFinite(r.delayMin) && r.delayMin >= 0 && r.delayMin <= MAX_DELAY_MIN)
    .map((r) => ({ ...r, at: Date.parse(r.reportedAt) }))
    .filter((r) => r.at >= from && r.at <= to)
    .sort((a, b) => b.at - a.at)
    // Each rider's newest report only.
    .filter((r, i, all) => !r.rider || all.findIndex((x) => x.rider === r.rider) === i);
  if (!usable.length) return null;
  const newest = usable[0].at;
  const together = usable.filter((r) => newest - r.at <= TOGETHER_MIN * 60_000);
  const votes = together.flatMap((r) => (r.onboard ? [r.delayMin, r.delayMin] : [r.delayMin])).sort((a, b) => a - b);
  const mid = votes.length >> 1;
  const median = votes.length % 2 ? votes[mid] : Math.round((votes[mid - 1] + votes[mid]) / 2);
  return {
    delayMin: median,
    reportedAt: usable[0].reportedAt,
    riders: together.length,
    agree: together.filter((r) => Math.abs(r.delayMin - median) <= AGREE_MIN).length,
    onboard: together.filter((r) => r.onboard).length,
  };
}

/**
 * Who a report is from, as a hash of rider and train: one report per rider
 * per train, and nothing that says who, or links one rider's trains.
 */
export async function riderKey(userId: string, trainNo: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${userId}:${trainNo}`)));
  return `r-${[...hash.slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** The leg with other riders' figure in place of its own, when theirs is newer. */
export function withCrowd(leg: Leg, crowd: CrowdDelay | null): Leg {
  if (!crowd) return leg;
  if (leg.delayUpdatedAt && Date.parse(leg.delayUpdatedAt) >= Date.parse(crowd.reportedAt)) return leg;
  return { ...leg, delayMin: crowd.delayMin, delayUpdatedAt: crowd.reportedAt };
}
