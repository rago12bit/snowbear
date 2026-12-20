// What Snowbear's own services did in the last day, for the "Behind Snowbear"
// panel: each background job's runs, and the work those runs did.

export interface JobRuns {
  id: 'fog-check' | 'air-sync' | 'shelter-sync' | 'claim-sweep' | 'air-report';
  /** Minutes between scheduled runs. */
  everyMin: number;
  runs: number;
  failed: number;
  /** ISO time of the latest run CloudWatch has seen, if any. */
  lastRun: string | null;
}

export interface OpsReport {
  at: string;
  hours: number;
  jobs: JobRuns[];
  /** On-demand calls in the same hours. */
  calls: { chronos: number; assistant: number; roads: number };
  work: {
    tripsWatched: number;
    alerts: { fog: number; air: number; relief: number };
    riderReports: number;
    grounds: number;
    /** Distinct air monitors the latest assessments read, and those left out as stuck. */
    monitors: number;
    stuckMonitors: { name: string; pm25: number; hours: number }[];
    shelters: number;
    sheltersUpdated: string | null;
    claimsHeld: number;
  };
}

/** One series of datapoints (as CloudWatch returns them) as a total and the newest time with a non-zero value. */
export function sumSeries(timestamps: (Date | string)[], values: number[]): { total: number; last: string | null } {
  let total = 0;
  let last: number | null = null;
  values.forEach((v, i) => {
    total += v;
    const t = new Date(timestamps[i]).getTime();
    if (v > 0 && (last === null || t > last)) last = t;
  });
  return { total: Math.round(total), last: last === null ? null : new Date(last).toISOString() };
}

/** Whether a job is keeping to its schedule: it ran within two of its intervals, plus CloudWatch's few minutes of lag. */
export function onSchedule(job: Pick<JobRuns, 'everyMin' | 'lastRun'>, now = Date.now()): boolean {
  return !!job.lastRun && now - Date.parse(job.lastRun) <= (job.everyMin * 2 + 10) * 60_000;
}
