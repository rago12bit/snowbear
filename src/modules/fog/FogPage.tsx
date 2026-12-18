import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { assessConnection, type RiskLevel } from '../../../shared/fog';
import { fogLevel } from '../../../shared/forecast';
import { toInput, tripFog } from './tripInput';
import { client, errorText, type Model } from '../../lib/amplify';
import type { PageProps } from '../../lib/nav';
import { Badge, Button, Card, Empty, ErrorNote, Field, Input, PageHeader, ago, clock, toLocalInput } from '../../lib/ui';

type Trip = Model<'Trip'>;

const LEVEL_TEXT: Record<RiskLevel, string> = { safe: 'On track', tight: 'Tight', missed: 'At risk' };

export function FogPage(_: PageProps) {
  const [trips, setTrips] = useState<Trip[]>([]);
  const [checking, setChecking] = useState(false);
  const [, tick] = useState(0);

  useEffect(() => {
    const sub = client.models.Trip.observeQuery().subscribe({ next: ({ items }) => setTrips([...items]) });
    const t = setInterval(() => tick((n) => n + 1), 30_000); // keep staleness honest
    return () => {
      sub.unsubscribe();
      clearInterval(t);
    };
  }, []);

  const checkNow = async () => {
    setChecking(true);
    await client.queries.checkTrips();
    setChecking(false);
  };

  const active = trips.filter((t) => t.active !== false);

  return (
    <>
      <PageHeader
        title="Fog Watch"
        lede="Two trains, one change. Get warned early when fog delays put your connection at risk, with the next train you could take."
        action={
          <Button variant="ghost" onClick={checkNow} disabled={checking || active.length === 0}>
            {checking ? 'Checking…' : 'Check now'}
          </Button>
        }
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <div className="space-y-4">
          {active.length === 0 && <Empty>No journeys yet. Add your two legs on the right.</Empty>}
          {active.map((trip) => (
            <TripCard key={trip.id} trip={trip} />
          ))}
        </div>
        <NewTripForm />
      </div>
      <p className="mt-8 text-xs text-muted">
        Visibility forecasts:{' '}
        <a className="underline" href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo.com</a> (CC BY 4.0).
      </p>
    </>
  );
}

function TripCard({ trip }: { trip: Trip }) {
  const live = useMemo(() => assessConnection(toInput(trip)), [trip]);
  const [delay, setDelay] = useState('');
  const [error, setError] = useState<string | null>(null);

  const reportDelay = async (e: FormEvent) => {
    e.preventDefault();
    const n = Number(delay);
    if (!Number.isFinite(n)) return;
    const { errors } = await client.models.Trip.update({
      id: trip.id,
      first: { ...trip.first, delayMin: n, delayUpdatedAt: new Date().toISOString() },
    });
    setError(errors ? errorText(errors) : null);
    setDelay('');
  };

  const archive = () => client.models.Trip.update({ id: trip.id, active: false });

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-display text-lg">{trip.label || `${trip.first.from} → ${trip.second.to}`}</h3>
          <p className="text-sm text-muted">
            {trip.first.trainNo} {trip.first.from}→{trip.first.to} arr {clock(trip.first.scheduledArr)}
            {trip.first.delayMin ? ` (+${trip.first.delayMin}, reported ${ago(trip.first.delayUpdatedAt)})` : ''}
            {' · '}
            {trip.second.trainNo} dep {clock(trip.second.scheduledDep)} · {trip.transferMin} min to change
          </p>
        </div>
        <Badge tone={live.level}>{LEVEL_TEXT[live.level]}</Badge>
      </div>
      <p className="mt-3">{live.message}</p>
      {live.uncertaintyMin > 0 && (
        <p className="mt-1 text-xs text-muted">
          Includes ±{live.uncertaintyMin} min because the last delay report is old or missing
          {live.worstFog ? ', and fog is forecast' : ''}.
        </p>
      )}
      <FogLine trip={trip} />
      <form onSubmit={reportDelay} className="mt-4 flex flex-wrap items-end gap-2">
        <Field label={`Delay on ${trip.first.trainNo} (min)`}>
          <Input type="number" min={0} value={delay} onChange={(e) => setDelay(e.target.value)} className="w-28" />
        </Field>
        <Button type="submit" variant="ghost" disabled={delay === ''}>
          Report delay
        </Button>
        <Button type="button" variant="ghost" onClick={archive} className="ml-auto">
          Done with trip
        </Button>
      </form>
      <ErrorNote message={error} />
    </Card>
  );
}

const FOG_TONE = { none: 'safe', shallow: 'neutral', moderate: 'tight', dense: 'missed', 'very dense': 'missed' } as const;

function FogLine({ trip }: { trip: Trip }) {
  const fog = tripFog(trip);
  if (fog.length === 0) {
    return trip.fogCheckedAt ? null : <p className="mt-2 text-xs text-muted">Visibility forecast arrives with the next check.</p>;
  }
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted">Visibility forecast:</span>
      {fog.map((p) => {
        const level = fogLevel(p.visibilityM);
        const metres = p.visibilityM >= 10_000 ? '10 km+' : p.visibilityM >= 1000 ? `${(p.visibilityM / 1000).toFixed(1)} km` : `${p.visibilityM} m`;
        return (
          <Badge key={p.place + p.at} tone={FOG_TONE[level]}>
            {p.place} ~{clock(p.at)}: {metres}
            {level !== 'none' ? ` · ${level} fog` : ''}
          </Badge>
        );
      })}
    </div>
  );
}

function NewTripForm() {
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
    if (!errors) setF({ ...f, label: '', t1: '', t2: '', alts: '' });
  };

  return (
    <Card className="h-fit">
      <h2 className="font-display text-lg">New journey</h2>
      <form onSubmit={submit} className="mt-3 space-y-3">
        <Field label="Name (optional)">
          <Input value={f.label} onChange={set('label')} placeholder="Home for the holidays" />
        </Field>
        <fieldset className="grid grid-cols-2 gap-2">
          <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">First train</legend>
          <Field label="Train no.">
            <Input required value={f.t1} onChange={set('t1')} />
          </Field>
          <span />
          <Field label="From">
            <Input required value={f.from1} onChange={set('from1')} />
          </Field>
          <Field label="Change at">
            <Input required value={f.to1} onChange={set('to1')} />
          </Field>
          <Field label="Departs">
            <Input required type="datetime-local" value={f.dep1} onChange={set('dep1')} />
          </Field>
          <Field label="Arrives">
            <Input required type="datetime-local" value={f.arr1} onChange={set('arr1')} />
          </Field>
        </fieldset>
        <fieldset className="grid grid-cols-2 gap-2">
          <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Connecting train</legend>
          <Field label="Train no.">
            <Input required value={f.t2} onChange={set('t2')} />
          </Field>
          <Field label="To">
            <Input required value={f.to2} onChange={set('to2')} />
          </Field>
          <Field label="Departs">
            <Input required type="datetime-local" value={f.dep2} onChange={set('dep2')} />
          </Field>
          <Field label="Arrives">
            <Input required type="datetime-local" value={f.arr2} onChange={set('arr2')} />
          </Field>
        </fieldset>
        <Field label="Minutes to change platforms">
          <Input type="number" min={0} value={f.transfer} onChange={set('transfer')} />
        </Field>
        <Field label="Later trains you could take" hint="e.g. 12951 21:40, 12953 22:30">
          <Input value={f.alts} onChange={set('alts')} />
        </Field>
        <ErrorNote message={error} />
        <Button type="submit" disabled={saving} className="w-full">
          {saving ? 'Saving…' : 'Watch this journey'}
        </Button>
      </form>
    </Card>
  );
}
