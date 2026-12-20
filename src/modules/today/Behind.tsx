import { useEffect, useState } from 'react';
import { CloudCog, HandHeart, Moon, Sunrise, TrainFront, Wind, type LucideIcon } from 'lucide-react';
import { remote } from '../../lib/amplify';
import { agoT, useLang } from '../../lib/i18n';
import { Signal, type Tone } from '../../lib/ui';
import { onSchedule, type JobRuns, type OpsReport } from '../../../shared/ops';

const n = (x: number) => x.toLocaleString('en-IN');
const count = (x: number, one: string) => `${n(x)} ${one}${x === 1 ? '' : 's'}`;
/** DUSIB's "Sat, 19 Dec, 2026 at 02:51:22 pm" as "19 Dec, 2:51 PM". */
const reportTime = (s: string) => {
  const m = s.match(/(\d{1,2}) (\w{3}),? \d{4} at (\d{1,2}):(\d{2})(?::\d{2})? ([ap]m)/i);
  return m ? `${Number(m[1])} ${m[2]}, ${Number(m[3])}:${m[4]} ${m[5].toUpperCase()}` : s;
};
const every = (min: number) => (min >= 60 ? `every ${min / 60} h` : `every ${min} min`);

/** What the AWS side of Snowbear did in the last day, read live from CloudWatch and the tables. */
export function BehindSnowbear() {
  const { t } = useLang();
  const [report, setReport] = useState<OpsReport | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!remote) return;
    let alive = true;
    const load = async () => {
      try {
        const { data, errors } = await remote!.queries.ops();
        if (errors || !data) throw new Error('ops');
        if (alive) setReport((typeof data === 'string' ? JSON.parse(data) : data) as OpsReport);
      } catch {
        if (alive) setFailed(true);
      }
    };
    void load();
    const id = setInterval(load, 5 * 60_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  if (!remote || (failed && !report)) return null;

  const job = (id: JobRuns['id']) => report?.jobs.find((j) => j.id === id);
  const w = report?.work;
  const rows: { id: JobRuns['id']; Icon: LucideIcon; title: string; did: string }[] = w
    ? [
        {
          id: 'fog-check',
          Icon: TrainFront,
          title: t('Fog check', 'कोहरा जाँच'),
          did: `${count(w.tripsWatched, 'journey')} watched, ${count(w.riderReports, 'rider report')}, ${count(w.alerts.fog, 'alert')} sent`,
        },
        {
          id: 'air-sync',
          Icon: Wind,
          title: t('Air sync', 'हवा की जाँच'),
          did:
            `${n(w.monitors)} monitors read for ${n(w.grounds)} grounds, ${n(report!.calls.chronos)} Chronos-Bolt forecast runs` +
            (w.stuckMonitors.length ? `, ${w.stuckMonitors.length} left out as stuck` : ''),
        },
        {
          id: 'shelter-sync',
          Icon: Moon,
          title: t('Night shelters', 'रैन बसेरे'),
          did: `${n(w.shelters)} DUSIB shelters` + (w.sheltersUpdated ? `, report of ${reportTime(w.sheltersUpdated)}` : ''),
        },
        {
          id: 'claim-sweep',
          Icon: HandHeart,
          title: t('Pickup holds', 'पिकअप होल्ड'),
          did: `${count(w.claimsHeld, 'pickup')} held now, ${count(w.alerts.relief, 'Blanket Run alert')}`,
        },
        {
          id: 'air-report',
          Icon: Sunrise,
          title: t('Air report', 'हवा की रिपोर्ट'),
          did: `Today's best hour to play at 7 AM, tomorrow's at 6 PM, on EventBridge Scheduler`,
        },
      ]
    : [];

  return (
    <section className="mt-7" aria-labelledby="behind-title">
      <div className="mb-3">
        <h2 id="behind-title" className="flex items-center gap-2 text-lg font-semibold">
          <CloudCog size={18} className="text-ice-deep" aria-hidden /> {t('Behind Snowbear', 'स्नोबेयर के पीछे')}
        </h2>
        <p className="text-sm text-muted">
          {report
            ? t(`Live from AWS, the last ${report.hours} hours. Updated ${agoT(t, report.at)}.`, `AWS से, पिछले ${report.hours} घंटे। ${agoT(t, report.at)} अपडेट हुआ।`)
            : t('Reading the last day from AWS…', 'AWS से पिछला दिन पढ़ रहे हैं…')}
        </p>
      </div>
      {report && (
        <>
          <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card">
            {rows.map(({ id, Icon, title, did }) => {
              const j = job(id)!;
              const ok = onSchedule(j);
              const tone: Tone = !ok ? 'missed' : j.failed ? 'tight' : 'safe';
              return (
                <li key={id} className="flex items-start gap-3 px-4 py-3">
                  <Icon size={18} className="mt-0.5 shrink-0 text-ice-deep" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-baseline gap-x-2">
                      <span className="font-semibold">{title}</span>
                      <span className="text-sm tabular-nums">
                        {n(j.runs)} runs, {id === 'air-report' ? 'at 7 AM and 6 PM' : every(j.everyMin)}
                      </span>
                    </p>
                    <p className="text-sm text-muted">{did}</p>
                  </div>
                  <span className="mt-1 flex shrink-0 items-center gap-1.5 text-xs text-muted" title={j.failed ? `${j.failed} failed runs` : undefined}>
                    <Signal tone={tone} size={8} />
                    {j.lastRun ? agoT(t, j.lastRun) : t('not run', 'नहीं चला')}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="mt-2 text-xs text-muted">
            {`On request: ${n(report.calls.assistant)} Ask Snowbear and voice calls, ${n(report.calls.roads)} road-time lookups from Amazon Location. `}
            {t(
              'Jobs run on AWS Lambda from EventBridge Scheduler and store to DynamoDB through AppSync; counts come from CloudWatch.',
              'काम AWS Lambda पर EventBridge Scheduler से चलते हैं और AppSync से DynamoDB में रखे जाते हैं; गिनती CloudWatch से।',
            )}
          </p>
        </>
      )}
    </section>
  );
}
