import { CloudWatchClient, GetMetricDataCommand, type MetricDataQuery } from '@aws-sdk/client-cloudwatch';
import { STUCK_H, type Reading } from '../../../shared/air';
import { sumSeries, type JobRuns, type OpsReport } from '../../../shared/ops';
import { dataClient, listAll } from '../data-client';

const HOURS = 24;
const cw = new CloudWatchClient({});

/** Function names by role, set by the backend: { "fog-check": "...", ..., "chronos": "..." }. */
const names = (): Record<string, string> => JSON.parse(process.env.FUNCTIONS ?? '{}');

const SCHEDULE: Pick<JobRuns, 'id' | 'everyMin'>[] = [
  { id: 'fog-check', everyMin: 5 },
  { id: 'air-sync', everyMin: 30 },
  { id: 'shelter-sync', everyMin: 360 },
  { id: 'claim-sweep', everyMin: 15 },
  // 7 AM and 6 PM IST: the longer gap is 13 h.
  { id: 'air-report', everyMin: 780 },
];

const parse = <T>(v: unknown): T | null => {
  if (v == null) return null;
  if (typeof v !== 'string') return v as T;
  try {
    return JSON.parse(v) as T;
  } catch {
    return null;
  }
};

/** Runs and failures of each function over the last day, from AWS/Lambda metrics. */
async function lambdaRuns(fns: Record<string, string>, since: Date, until: Date) {
  const roles = Object.keys(fns);
  const queries: MetricDataQuery[] = roles.flatMap((role, i) =>
    (['Invocations', 'Errors'] as const).map((metric) => ({
      Id: `${metric === 'Invocations' ? 'r' : 'e'}${i}`,
      MetricStat: {
        Metric: { Namespace: 'AWS/Lambda', MetricName: metric, Dimensions: [{ Name: 'FunctionName', Value: fns[role] }] },
        Period: 300,
        Stat: 'Sum',
      },
    })),
  );
  const out: Record<string, { runs: number; failed: number; lastRun: string | null }> = {};
  roles.forEach((role) => (out[role] = { runs: 0, failed: 0, lastRun: null }));
  let token: string | undefined;
  do {
    const res = await cw.send(new GetMetricDataCommand({ MetricDataQueries: queries, StartTime: since, EndTime: until, NextToken: token }));
    for (const r of res.MetricDataResults ?? []) {
      const role = roles[Number(r.Id!.slice(1))];
      const { total, last } = sumSeries(r.Timestamps ?? [], r.Values ?? []);
      if (r.Id!.startsWith('r')) {
        out[role].runs += total;
        if (last && (!out[role].lastRun || last > out[role].lastRun!)) out[role].lastRun = last;
      } else out[role].failed += total;
    }
    token = res.NextToken;
  } while (token);
  return out;
}

/** The work the jobs did, counted from what they stored. Counts only: nothing about any person leaves. */
async function work(since: string): Promise<OpsReport['work']> {
  const client = await dataClient();
  const [trips, alerts, reports, grounds, claimed, shelter] = await Promise.all([
    listAll((nextToken) => client.models.Trip.list({ filter: { active: { eq: true } }, nextToken })),
    listAll((nextToken) => client.models.Alert.list({ filter: { createdAt: { gt: since } }, nextToken })),
    listAll((nextToken) => client.models.DelayReport.list({ filter: { reportedAt: { gt: since } }, nextToken })),
    listAll((nextToken) => client.models.Ground.list({ nextToken })),
    listAll((nextToken) => client.models.Bundle.list({ filter: { status: { eq: 'CLAIMED' } }, nextToken })),
    client.models.ShelterReport.get({ id: 'latest' }),
  ]);
  const monitors = new Map<string, Reading>();
  for (const g of grounds) for (const r of parse<Reading[]>(g.readings) ?? []) monitors.set(r.stationId, r);
  const stuck = [...monitors.values()].filter((r) => (r.stuckH ?? 0) >= STUCK_H);
  const report = parse<{ shelters?: unknown[] }>(shelter.data?.report);
  const by = (s: string) => alerts.filter((a) => a.source === s).length;
  return {
    tripsWatched: trips.length,
    alerts: { fog: by('fog'), air: by('air'), relief: by('relief') },
    riderReports: reports.length,
    grounds: grounds.length,
    monitors: monitors.size,
    stuckMonitors: stuck.map((r) => ({ name: r.stationName, pm25: Math.round(r.pm25), hours: r.stuckH! })),
    shelters: report?.shelters?.length ?? 0,
    sheltersUpdated: shelter.data?.reportUpdated ?? null,
    claimsHeld: claimed.length,
  };
}

// The panel is open to the sample day through the API key, so a burst of
// visitors reads one answer a minute rather than a CloudWatch call each.
let cached: { at: number; report: OpsReport } | null = null;

export const handler = async (): Promise<OpsReport> => {
  if (cached && Date.now() - cached.at < 60_000) return cached.report;
  const until = new Date();
  const since = new Date(until.getTime() - HOURS * 3_600_000);
  const fns = names();
  const [runs, done] = await Promise.all([lambdaRuns(fns, since, until), work(since.toISOString())]);
  const report: OpsReport = {
    at: until.toISOString(),
    hours: HOURS,
    jobs: SCHEDULE.map((j) => ({ ...j, ...(runs[j.id] ?? { runs: 0, failed: 0, lastRun: null }) })),
    calls: { chronos: runs.chronos?.runs ?? 0, assistant: runs.assistant?.runs ?? 0, roads: runs.roads?.runs ?? 0 },
    work: done,
  };
  cached = { at: Date.now(), report };
  return report;
};
