import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { CheckCircle2, MessageCircle, Plus, RefreshCw, X } from 'lucide-react';
import { assessConnection, type ConnectionAssessment, type RiskLevel } from '../../../shared/fog';
import { fogLevel, type FogPoint } from '../../../shared/forecast';
import { toInput, tripFog } from './tripInput';
import { client, errorText, type Model } from '../../lib/amplify';
import { usePlaces } from '../../lib/geo';
import { Headline, MapSheet } from '../../lib/layout';
import { MapView, type Line, type Pin } from '../../lib/MapView';
import type { PageProps } from '../../lib/nav';
import { Board, Button, Chip, Empty, ErrorNote, Field, Input, SIGNAL, ago, clock, cx, toLocalInput } from '../../lib/ui';

type Trip = Model<'Trip'>;

const RANK: Record<RiskLevel, number> = { missed: 0, tight: 1, safe: 2 };

/** Colour for a station by how thick the fog is forecast to be. */
export const FOG_COLOR = { none: '#5b6b7d', shallow: '#8a9bb0', moderate: SIGNAL.tight, dense: SIGNAL.missed, 'very dense': SIGNAL.missed } as const;

const metres = (m: number) => (m >= 10_000 ? '10 km+' : m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m} m`);

export function FogPage(_: PageProps) {
  const [trips, setTrips] = useState<Trip[]>([]);
  const [checking, setChecking] = useState(false);
  const [adding, setAdding] = useState(false);
  const [, tick] = useState(0);

  useEffect(() => {
    const sub = client.models.Trip.observeQuery().subscribe({ next: ({ items }) => setTrips([...items]) });
    const t = setInterval(() => tick((n) => n + 1), 30_000); // keep staleness honest
    return () => {
      sub.unsubscribe();
      clearInterval(t);
    };
  }, []);

  const active = trips
    .filter((t) => t.active !== false)
    .map((trip) => ({ trip, live: assessConnection(toInput(trip)) }))
    .sort((a, b) => RANK[a.live.level] - RANK[b.live.level]);

  const places = usePlaces(active.flatMap(({ trip }) => [trip.first.from, trip.first.to, trip.second.to]));

  const { pins, lines } = useMemo(() => {
    const pins: Pin[] = [];
    const lines: Line[] = [];
    for (const { trip, live } of active) {
      const [a, b, c] = [trip.first.from, trip.first.to, trip.second.to].map((n) => places[n]);
      const fog = tripFog(trip);
      const fogAt = (name: string) => fog.find((p) => p.place === name);
      if (a && b) lines.push({ id: `${trip.id}-1`, points: [[a.lat, a.lon], [b.lat, b.lon]], color: '#1f2a37', weight: 3, label: trip.first.trainNo });
      if (b && c) lines.push({ id: `${trip.id}-2`, points: [[b.lat, b.lon], [c.lat, c.lon]], color: '#1f2a37', weight: 3, dashed: true, label: trip.second.trainNo });
      const station = (name: string, coords: typeof a, role: 'from' | 'change' | 'to') => {
        if (!coords) return;
        const f = fogAt(name);
        const level = f ? fogLevel(f.visibilityM) : 'none';
        pins.push({
          id: `${trip.id}-${role}`,
          lat: coords.lat,
          lon: coords.lon,
          label: `${name}${f ? `: ${metres(f.visibilityM)} visibility around ${clock(f.at)}` : ''}`,
          color: role === 'change' ? SIGNAL[live.level] : FOG_COLOR[level],
          radius: role === 'change' ? 9 : 7,
          glow: role === 'change' ? live.level !== 'safe' : level === 'dense' || level === 'very dense',
        });
      };
      station(trip.first.from, a, 'from');
      station(trip.first.to, b, 'change');
      station(trip.second.to, c, 'to');
    }
    return { pins, lines };
  }, [active, places]);

  const checkNow = async () => {
    setChecking(true);
    await client.queries.checkTrips();
    setChecking(false);
  };

  const top = active[0];

  return (
    <MapSheet
      map={(pad) => <MapView fill fit pins={pins} lines={lines} padBottom={pad} center={[26.5, 80.3]} zoom={6} />}
      overlay={
        <Headline tone={top ? (top.live.level === 'safe' ? 'go' : top.live.level === 'tight' ? 'sodium' : 'stop') : undefined}>
          {top ? <TopLine trip={top.trip} live={top.live} /> : 'Add your two trains to watch the change.'}
        </Headline>
      }
    >
      <div className="flex items-center justify-between gap-3">
        <h1 className="board text-3xl">Fog Watch</h1>
        <Button variant="ghost" onClick={checkNow} disabled={checking || active.length === 0}>
          <RefreshCw size={16} className={cx(checking && 'animate-spin')} />
          {checking ? 'Checking' : 'Check now'}
        </Button>
      </div>
      <p className="mt-1.5 text-[15px] text-muted">Two trains, one change. Know early if fog will cost you the connection.</p>

      <div className="mt-5 divide-y divide-line">
        {active.length === 0 && !adding && <Empty>No journeys yet. Add the two trains you're taking.</Empty>}
        {active.map(({ trip, live }) => (
          <TripBoard key={trip.id} trip={trip} live={live} />
        ))}
      </div>

      <div className="mt-6">
        {adding ? (
          <NewTripForm onDone={() => setAdding(false)} />
        ) : (
          <Button variant="ghost" className="w-full" onClick={() => setAdding(true)}>
            <Plus size={16} /> Add a journey
          </Button>
        )}
      </div>

      <p className="mt-8 text-xs text-muted">
        Visibility forecasts from{' '}
        <a className="underline" href="https://open-meteo.com/" target="_blank" rel="noreferrer">
          Open-Meteo.com
        </a>{' '}
        (CC BY 4.0). Fog bands follow the India Meteorological Department.
      </p>
    </MapSheet>
  );
}

function TopLine({ trip, live }: { trip: Trip; live: ConnectionAssessment }) {
  const late = trip.first.delayMin ? `${trip.first.trainNo} is ${trip.first.delayMin} min late. ` : '';
  if (live.level === 'missed') return <>{late}You'll likely miss {trip.second.trainNo}.</>;
  if (live.level === 'tight') return <>{late}Tight change at {trip.first.to}.</>;
  return <>On track for {trip.second.trainNo} at {trip.first.to}.</>;
}

export function tripVerdict(trip: Trip, live: ConnectionAssessment) {
  const spare = Math.max(0, live.bufferMin);
  if (live.level === 'safe') return { title: "You'll make it", sub: `${spare} min to spare at ${trip.first.to}` };
  if (live.level === 'tight')
    return { title: 'Tight change', sub: `About ${spare} min to spare at ${trip.first.to}, give or take ${live.uncertaintyMin}` };
  const next = live.nextOption;
  return {
    title: `Likely to miss ${trip.second.trainNo}`,
    sub: next ? `Plan B: ${next.trainNo} at ${clock(next.scheduledDep)}, ${next.bufferMin} min to spare` : 'No later train saved for this route',
  };
}

function TripBoard({ trip, live }: { trip: Trip; live: ConnectionAssessment }) {
  const v = tripVerdict(trip, live);
  const fog = tripFog(trip);
  const [custom, setCustom] = useState('');
  const [error, setError] = useState<string | null>(null);

  const report = async (delayMin: number) => {
    const { errors } = await client.models.Trip.update({
      id: trip.id,
      first: { ...trip.first, delayMin, delayUpdatedAt: new Date().toISOString() },
    });
    setError(errors ? errorText(errors) : null);
    setCustom('');
  };
  const onCustom = (e: FormEvent) => {
    e.preventDefault();
    const n = Number(custom);
    if (Number.isFinite(n) && n >= 0) void report(n);
  };

  const shareText =
    live.level === 'missed' && live.nextOption
      ? `${trip.first.trainNo} is running ${trip.first.delayMin ?? 0} min late, so I'll likely miss ${trip.second.trainNo}. Taking ${live.nextOption.trainNo} at ${clock(live.nextOption.scheduledDep)} instead.`
      : `On ${trip.first.trainNo} to ${trip.first.to}${trip.first.delayMin ? `, running ${trip.first.delayMin} min late` : ''}. Connection: ${trip.second.trainNo} at ${clock(trip.second.scheduledDep)}.`;

  return (
    <article className="py-5 first:pt-0">
      <p className="mb-2 text-sm text-muted">{trip.label || `${trip.first.from} to ${trip.second.to}`}</p>
      <Board tone={live.level} sub={v.sub}>
        {v.title}
      </Board>

      <Timeline trip={trip} live={live} />

      {fog.length > 0 ? <FogStations fog={fog} /> : !trip.fogCheckedAt && <p className="mt-3 text-xs text-muted">Visibility forecast arrives with the next check.</p>}

      <div className="mt-4">
        <p className="mb-2 text-sm font-medium">
          {trip.first.trainNo} running late?
          {trip.first.delayUpdatedAt && <span className="font-normal text-muted"> Last report {ago(trip.first.delayUpdatedAt)}</span>}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {[0, 15, 30, 60].map((m) => (
            <Chip key={m} active={trip.first.delayMin === m && !!trip.first.delayUpdatedAt} onClick={() => report(m)}>
              {m === 0 ? 'On time' : `+${m} min`}
            </Chip>
          ))}
          <form onSubmit={onCustom} className="flex items-center gap-1.5">
            <Input
              type="number"
              min={0}
              inputMode="numeric"
              aria-label="Delay in minutes"
              placeholder="Other"
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
              className="!min-h-9 !w-20 !py-1"
            />
            {custom !== '' && (
              <Button type="submit" variant="ghost" className="!min-h-9">
                Set
              </Button>
            )}
          </form>
        </div>
        {live.uncertaintyMin > 0 && (
          <p className="mt-2 text-xs text-muted">
            Allowing ±{live.uncertaintyMin} min because {trip.first.delayUpdatedAt ? 'the last report is getting old' : 'no delay has been reported yet'}
            {live.worstFog ? ` and ${live.worstFog.level} fog is forecast` : ''}.
          </p>
        )}
        <ErrorNote message={error} />
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <a
          className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-line bg-card px-4 text-[15px] font-semibold hover:border-fog"
          href={`https://wa.me/?text=${encodeURIComponent(shareText)}`}
          target="_blank"
          rel="noreferrer"
        >
          <MessageCircle size={16} /> Tell family
        </a>
        <Button variant="quiet" onClick={() => client.models.Trip.update({ id: trip.id, active: false })}>
          <CheckCircle2 size={16} /> Done with trip
        </Button>
      </div>
    </article>
  );
}

/**
 * The change at the interchange, on a time line: when the first train gets
 * in (with its delay), the walk to the platform, the doubt, and when the
 * connection leaves. The gap that's left is the buffer.
 */
function Timeline({ trip, live }: { trip: Trip; live: ConnectionAssessment }) {
  const MIN = 60_000;
  const sched = Date.parse(trip.first.scheduledArr);
  const arr = sched + (trip.first.delayMin ?? 0) * MIN;
  const walked = arr + trip.transferMin * MIN;
  const doubt = walked + live.uncertaintyMin * MIN;
  const dep = Date.parse(trip.second.scheduledDep) + (trip.second.delayMin ?? 0) * MIN;

  const start = Math.min(sched, dep) - 10 * MIN;
  const end = Math.max(doubt, dep) + 10 * MIN;
  const x = (t: number) => `${((t - start) / (end - start)) * 100}%`;
  const w = (a: number, b: number) => `${(Math.max(0, b - a) / (end - start)) * 100}%`;
  const color = SIGNAL[live.level];
  // Stack the two time labels when they would collide.
  const close = Math.abs(arr - dep) / (end - start) < 0.2;

  return (
    <div className="mt-5" aria-label={`Arrives ${clock(new Date(arr).toISOString())}, connection leaves ${clock(new Date(dep).toISOString())}`}>
      <div className="relative h-9">
        {/* track */}
        <div className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-line" />
        {/* delay */}
        {arr > sched && <div className="absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-stop/70" style={{ left: x(sched), width: w(sched, arr) }} />}
        {/* platform change */}
        <div className="absolute top-1/2 h-3 -translate-y-1/2 rounded-full bg-ink/80" style={{ left: x(arr), width: w(arr, walked) }} />
        {/* doubt */}
        {live.uncertaintyMin > 0 && (
          <div
            className="absolute top-1/2 h-3 -translate-y-1/2 rounded-r-full"
            style={{
              left: x(walked),
              width: w(walked, doubt),
              background: 'repeating-linear-gradient(135deg, rgb(31 42 55 / 0.35) 0 3px, transparent 3px 6px)',
            }}
          />
        )}
        {/* buffer to departure */}
        {dep > walked && (
          <div className="absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full" style={{ left: x(walked), width: w(walked, dep), background: color, opacity: 0.85 }} />
        )}
        {/* departure of the connection */}
        <div className="absolute inset-y-0 w-0.5 rounded-full bg-ink" style={{ left: x(dep) }} />
      </div>
      <div className={cx('relative mt-1 text-[12px] leading-tight text-muted', close ? 'h-[72px]' : 'h-9')}>
        <span className="absolute -translate-x-1/2 text-center" style={{ left: x(arr), top: close && arr < dep ? 36 : 0 }}>
          <span className="block font-semibold text-ink">{clock(new Date(arr).toISOString())}</span>
          {trip.first.trainNo} in
        </span>
        <span className="absolute -translate-x-1/2 text-center" style={{ left: x(dep), top: close && dep <= arr ? 36 : 0 }}>
          <span className="block font-semibold text-ink">{clock(new Date(dep).toISOString())}</span>
          {trip.second.trainNo} out
        </span>
      </div>
      <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        <Key swatch="bg-stop/70">Delay</Key>
        <Key swatch="bg-ink/80">{trip.transferMin} min to change</Key>
        {live.uncertaintyMin > 0 && <Key swatch="bg-[repeating-linear-gradient(135deg,rgb(31_42_55/0.35)_0_3px,transparent_3px_6px)]">Doubt</Key>}
      </p>
    </div>
  );
}

function Key({ swatch, children }: { swatch: string; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cx('inline-block h-2 w-4 rounded-full', swatch)} />
      {children}
    </span>
  );
}

function FogStations({ fog }: { fog: FogPoint[] }) {
  return (
    <ul className="mt-4 space-y-1.5">
      {fog.map((p) => {
        const level = fogLevel(p.visibilityM);
        return (
          <li key={p.place + p.at} className="flex items-center gap-2.5 text-sm">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: FOG_COLOR[level] }} />
            <span className="min-w-0 flex-1 truncate">
              {p.place} <span className="text-muted">around {clock(p.at)}</span>
            </span>
            <span className={cx('tabular-nums', level === 'dense' || level === 'very dense' ? 'font-semibold text-stop' : 'text-muted')}>
              {metres(p.visibilityM)}
              {level !== 'none' && `, ${level} fog`}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function NewTripForm({ onDone }: { onDone: () => void }) {
  const base = new Date(Date.now() + 30 * 60_000);
  const at = (min: number) => toLocalInput(new Date(base.getTime() + min * 60_000));
  const [f, setF] = useState({
    label: '',
    t1: '',
    from1: '',
    to1: '',
    dep1: at(0),
    arr1: at(90),
    t2: '',
    dep2: at(120),
    arr2: at(240),
    to2: '',
    transfer: '10',
    alts: '',
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const iso = (v: string) => new Date(v).toISOString();

  // "12951 21:40, 12953 22:30" -> alternatives on the same day as leg 2.
  const parseAlts = () =>
    f.alts
      .split(',')
      .map((s) => s.trim().match(/^(\S+)\s+(\d{1,2}):(\d{2})$/))
      .filter((m): m is RegExpMatchArray => !!m)
      .map(([, trainNo, h, m]) => {
        const d = new Date(f.dep2);
        d.setHours(Number(h), Number(m), 0, 0);
        if (d < new Date(f.dep2)) d.setDate(d.getDate() + 1);
        return { trainNo, scheduledDep: d.toISOString() };
      });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const { errors } = await client.models.Trip.create({
      label: f.label || null,
      first: { trainNo: f.t1, from: f.from1, to: f.to1, scheduledDep: iso(f.dep1), scheduledArr: iso(f.arr1) },
      second: { trainNo: f.t2, from: f.to1, to: f.to2, scheduledDep: iso(f.dep2), scheduledArr: iso(f.arr2) },
      transferMin: Number(f.transfer),
      alternatives: parseAlts(),
      active: true,
    });
    setSaving(false);
    setError(errors ? errorText(errors) : null);
    if (!errors) onDone();
  };

  return (
    <form onSubmit={submit} className="space-y-4 rounded-2xl border border-line bg-card p-4">
      <div className="flex items-center justify-between">
        <h2 className="board text-2xl">New journey</h2>
        <button type="button" onClick={onDone} className="rounded-lg p-1.5 text-muted hover:text-ink" aria-label="Close">
          <X size={18} />
        </button>
      </div>
      <Field label="Name (optional)">
        <Input value={f.label} onChange={set('label')} placeholder="Home for the holidays" />
      </Field>
      <fieldset className="grid grid-cols-2 gap-2.5">
        <legend className="mb-2 text-[15px] font-semibold">First train</legend>
        <Field label="Train number">
          <Input required value={f.t1} onChange={set('t1')} placeholder="12560" />
        </Field>
        <span />
        <Field label="From">
          <Input required value={f.from1} onChange={set('from1')} placeholder="New Delhi" />
        </Field>
        <Field label="Change at">
          <Input required value={f.to1} onChange={set('to1')} placeholder="Kanpur Central" />
        </Field>
        <Field label="Leaves">
          <Input required type="datetime-local" value={f.dep1} onChange={set('dep1')} />
        </Field>
        <Field label="Gets in">
          <Input required type="datetime-local" value={f.arr1} onChange={set('arr1')} />
        </Field>
      </fieldset>
      <fieldset className="grid grid-cols-2 gap-2.5">
        <legend className="mb-2 text-[15px] font-semibold">Connecting train</legend>
        <Field label="Train number">
          <Input required value={f.t2} onChange={set('t2')} placeholder="15004" />
        </Field>
        <Field label="To">
          <Input required value={f.to2} onChange={set('to2')} placeholder="Gorakhpur" />
        </Field>
        <Field label="Leaves">
          <Input required type="datetime-local" value={f.dep2} onChange={set('dep2')} />
        </Field>
        <Field label="Gets in">
          <Input required type="datetime-local" value={f.arr2} onChange={set('arr2')} />
        </Field>
      </fieldset>
      <Field label="Minutes you need to change platforms">
        <Input type="number" min={0} value={f.transfer} onChange={set('transfer')} />
      </Field>
      <Field label="Later trains you could take instead" hint="Train number and time, e.g. 12553 12:40, 15708 14:10">
        <Input value={f.alts} onChange={set('alts')} />
      </Field>
      <ErrorNote message={error} />
      <Button type="submit" disabled={saving} className="w-full">
        {saving ? 'Saving' : 'Watch this journey'}
      </Button>
    </form>
  );
}
