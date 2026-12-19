import { useEffect, useMemo, useState } from 'react';
import { CROWD_FRESH_H, crowdDelay, riderKey, withCrowd, type CrowdDelay, type RiderReport } from '../../../shared/crowd';
import type { Leg } from '../../../shared/fog';
import { client, currentUserId } from '../../lib/amplify';

type Report = RiderReport & { id: string; rider: string };

const myKey = async (trainNo: string) => riderKey(await currentUserId(), trainNo);

// Never the owner: who reported stays with the rider.
const FIELDS = ['id', 'rider', 'delayMin', 'reportedAt', 'onboard'] as const;
type ByTrain = (
  key: { trainNo: string; reportedAt?: { gt: string } },
  opts: { selectionSet: typeof FIELDS; limit: number },
) => Promise<{ data: Report[] | null }>;
const byTrain = (key: Parameters<ByTrain>[0]) =>
  (client.models.DelayReport.delayReportsByTrain as unknown as ByTrain)(key, { selectionSet: FIELDS, limit: 500 });

/** Share a delay report with everyone tracking the same train, replacing this rider's last one. */
export async function shareReport(trainNo: string, delayMin: number, onboard = false): Promise<void> {
  const rider = await myKey(trainNo);
  const reportedAt = new Date().toISOString();
  const { data } = await byTrain({ trainNo });
  const last = (data ?? []).find((r) => r.rider === rider);
  if (last) {
    const { errors } = await client.models.DelayReport.update({ id: last.id, delayMin, reportedAt, onboard });
    if (!errors?.length) return;
  }
  await client.models.DelayReport.create({ trainNo, delayMin, reportedAt, rider, onboard });
}

async function fetchReports(trainNo: string): Promise<Report[]> {
  const since = new Date(Date.now() - CROWD_FRESH_H * 3_600_000).toISOString();
  const { data } = await byTrain({ trainNo, reportedAt: { gt: since } });
  return (data ?? []).map((r) => ({ id: r.id, rider: r.rider, delayMin: r.delayMin, reportedAt: r.reportedAt, onboard: r.onboard }));
}

/** Every report on a train over the last week, for how late it has run on recent nights. */
export async function weekReports(trainNo: string): Promise<{ delayMin: number; reportedAt: string }[]> {
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const { data } = await byTrain({ trainNo, reportedAt: { gt: since } });
  return (data ?? []).map((r) => ({ delayMin: r.delayMin, reportedAt: r.reportedAt }));
}

export interface Riders {
  /** Other riders' fresh reports on a train (this rider's own is on the trip already). */
  others: (trainNo: string) => RiderReport[];
  /** The leg as assessed: other riders' figure when it's newer than the trip's own. */
  apply: (leg: Leg) => Leg;
  /** What other riders say about a leg's train, read together. */
  crowd: (leg: Leg) => CrowdDelay | null;
  /** Reload now, after reporting. */
  reload: () => void;
}

/** Fresh delay reports for the given trains, refreshed every minute. */
export function useRiders(trainNos: string[]): Riders {
  const key = [...new Set(trainNos)].sort().join(',');
  const [reports, setReports] = useState<Record<string, Report[]>>({});
  const [mine, setMine] = useState<Set<string>>(new Set());
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!key) return;
    let alive = true;
    const trains = key.split(',');
    const load = async () => {
      const entries = await Promise.all(trains.map(async (n) => [n, await fetchReports(n).catch(() => [])] as const));
      const ids = await Promise.all(trains.map((n) => myKey(n).catch(() => '')));
      if (!alive) return;
      setReports(Object.fromEntries(entries));
      setMine(new Set(ids));
    };
    void load();
    const t = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [key, attempt]);

  return useMemo(() => {
    const others = (n: string) => (reports[n] ?? []).filter((r) => !mine.has(r.rider));
    const crowd = (leg: Leg) => crowdDelay(leg, others(leg.trainNo));
    return {
      others,
      crowd,
      apply: (leg) => withCrowd(leg, crowd(leg)),
      reload: () => setAttempt((a) => a + 1),
    };
  }, [reports, mine]);
}
