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
import { Board, Button, Chip, Empty, ErrorNote, Field, Input, SIGNAL, clock, cx, toLocalInput } from '../../lib/ui';
import { FOG_HI, agoT, useT, type T } from '../../lib/i18n';

type Trip = Model<'Trip'>;

const RANK: Record<RiskLevel, number> = { missed: 0, tight: 1, safe: 2 };

/** Colour for a station by how thick the fog is forecast to be. */
export const FOG_COLOR = { none: '#5b6b7d', shallow: '#8a9bb0', moderate: SIGNAL.tight, dense: SIGNAL.missed, 'very dense': SIGNAL.missed } as const;

const metres = (m: number) => (m >= 10_000 ? '10 km+' : m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m} m`);

export function FogPage(_: PageProps) {
  const t = useT();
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
          label: `${name}${f ? t(`: ${metres(f.visibilityM)} visibility around ${clock(f.at)}`, `: ${clock(f.at)} के आसपास दृश्यता ${metres(f.visibilityM)}`) : ''}`,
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
          {top ? <TopLine trip={top.trip} live={top.live} /> : t('Add your two trains to watch the change.', 'बदलाव पर नज़र रखने के लिए अपनी दोनों ट्रेनें जोड़ें।')}
        </Headline>
      }
    >
      <div className="flex items-center justify-between gap-3">
        <h1 className="board text-3xl">{t('Fog Watch', 'कोहरा निगरानी')}</h1>
        <Button variant="ghost" onClick={checkNow} disabled={checking || active.length === 0}>
          <RefreshCw size={16} className={cx(checking && 'animate-spin')} />
          {checking ? t('Checking', 'जाँच हो रही है') : t('Check now', 'अभी जाँचें')}
        </Button>
      </div>
      <p className="mt-1.5 text-[15px] text-muted">
        {t('Two trains, one change. Know early if fog will cost you the connection.', 'दो ट्रेनें, एक बदलाव। पहले से जानिए कि कोहरे से कनेक्शन तो नहीं छूटेगा।')}
      </p>

      <div className="mt-5 divide-y divide-line">
        {active.length === 0 && !adding && <Empty>{t("No journeys yet. Add the two trains you're taking.", 'अभी कोई यात्रा नहीं। अपनी दोनों ट्रेनें जोड़ें।')}</Empty>}
        {active.map(({ trip, live }) => (
          <TripBoard key={trip.id} trip={trip} live={live} />
        ))}
      </div>

      <div className="mt-6">
        {adding ? (
          <NewTripForm onDone={() => setAdding(false)} />
        ) : (
          <Button variant="ghost" className="w-full" onClick={() => setAdding(true)}>
            <Plus size={16} /> {t('Add a journey', 'यात्रा जोड़ें')}
          </Button>
        )}
      </div>

      <p className="mt-8 text-xs text-muted">
        {t('Visibility forecasts from', 'दृश्यता का पूर्वानुमान')}{' '}
        <a className="underline" href="https://open-meteo.com/" target="_blank" rel="noreferrer">
          Open-Meteo.com
        </a>{' '}
        (CC BY 4.0).{' '}
        {t('Fog bands follow the India Meteorological Department.', 'कोहरे के स्तर भारत मौसम विज्ञान विभाग के अनुसार।')}
      </p>
    </MapSheet>
  );
}

function TopLine({ trip, live }: { trip: Trip; live: ConnectionAssessment }) {
  const t = useT();
  const late = trip.first.delayMin
    ? t(`${trip.first.trainNo} is ${trip.first.delayMin} min late. `, `${trip.first.trainNo} ${trip.first.delayMin} मिनट लेट है। `)
    : '';
  if (live.level === 'missed') return <>{late}{t(`You'll likely miss ${trip.second.trainNo}.`, `${trip.second.trainNo} छूट सकती है।`)}</>;
  if (live.level === 'tight') return <>{late}{t(`Tight change at ${trip.first.to}.`, `${trip.first.to} पर बदलने का समय कम है।`)}</>;
  return <>{t(`On track for ${trip.second.trainNo} at ${trip.first.to}.`, `${trip.first.to} पर ${trip.second.trainNo} पकड़ लेंगे।`)}</>;
}

export function tripVerdict(trip: Trip, live: ConnectionAssessment, t: T = (en) => en) {
  const spare = Math.max(0, live.bufferMin);
  const to = trip.first.to;
  if (live.level === 'safe') return { title: t("You'll make it", 'आप पकड़ लेंगे'), sub: t(`${spare} min to spare at ${to}`, `${to} पर ${spare} मिनट बचेंगे`) };
  if (live.level === 'tight')
    return {
      title: t('Tight change', 'बदलने का समय कम'),
      sub: t(`About ${spare} min to spare at ${to}, give or take ${live.uncertaintyMin}`, `${to} पर लगभग ${spare} मिनट बचेंगे, ±${live.uncertaintyMin}`),
    };
  const next = live.nextOption;
  return {
    title: t(`Likely to miss ${trip.second.trainNo}`, `${trip.second.trainNo} छूट सकती है`),
    sub: next
      ? t(
          `Plan B: ${next.trainNo} at ${clock(next.scheduledDep)}, ${next.bufferMin} min to spare`,
          `दूसरा विकल्प: ${next.trainNo}, ${clock(next.scheduledDep)} पर, ${next.bufferMin} मिनट बचेंगे`,
        )
      : t('No later train saved for this route', 'इस रास्ते के लिए बाद की कोई ट्रेन सेव नहीं है'),
  };
}

function TripBoard({ trip, live }: { trip: Trip; live: ConnectionAssessment }) {
  const t = useT();
  const v = tripVerdict(trip, live, t);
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
      ? t(
          `${trip.first.trainNo} is running ${trip.first.delayMin ?? 0} min late, so I'll likely miss ${trip.second.trainNo}. Taking ${live.nextOption.trainNo} at ${clock(live.nextOption.scheduledDep)} instead.`,
          `${trip.first.trainNo} ${trip.first.delayMin ?? 0} मिनट लेट चल रही है, ${trip.second.trainNo} छूट सकती है। इसकी जगह ${live.nextOption.trainNo} लूँगा/लूँगी, ${clock(live.nextOption.scheduledDep)} पर।`,
        )
      : t(
          `On ${trip.first.trainNo} to ${trip.first.to}${trip.first.delayMin ? `, running ${trip.first.delayMin} min late` : ''}. Connection: ${trip.second.trainNo} at ${clock(trip.second.scheduledDep)}.`,
          `${trip.first.trainNo} से ${trip.first.to} जा रहा/रही हूँ${trip.first.delayMin ? `, ट्रेन ${trip.first.delayMin} मिनट लेट है` : ''}। आगे की ट्रेन: ${trip.second.trainNo}, ${clock(trip.second.scheduledDep)} पर।`,
        );

  return (
    <article className="py-5 first:pt-0">
      <p className="mb-2 text-sm text-muted">{trip.label || t(`${trip.first.from} to ${trip.second.to}`, `${trip.first.from} से ${trip.second.to}`)}</p>
      <Board tone={live.level} sub={v.sub}>
        {v.title}
      </Board>

      <Timeline trip={trip} live={live} />

      {fog.length > 0 ? <FogStations fog={fog} /> : !trip.fogCheckedAt && <p className="mt-3 text-xs text-muted">{t('Visibility forecast arrives with the next check.', 'दृश्यता का पूर्वानुमान अगली जाँच में आएगा।')}</p>}

      <div className="mt-4">
        <p className="mb-2 text-sm font-medium">
          {t(`${trip.first.trainNo} running late?`, `${trip.first.trainNo} लेट है?`)}
          {trip.first.delayUpdatedAt && (
            <span className="font-normal text-muted"> {t('Last report', 'पिछली सूचना')} {agoT(t, trip.first.delayUpdatedAt)}</span>
          )}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {[0, 15, 30, 60].map((m) => (
            <Chip key={m} active={trip.first.delayMin === m && !!trip.first.delayUpdatedAt} onClick={() => report(m)}>
              {m === 0 ? t('On time', 'समय पर') : t(`+${m} min`, `+${m} मिनट`)}
            </Chip>
          ))}
          <form onSubmit={onCustom} className="flex items-center gap-1.5">
            <Input
              type="number"
              min={0}
              inputMode="numeric"
              aria-label={t('Delay in minutes', 'देरी, मिनट में')}
              placeholder={t('Other', 'अन्य')}
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
              className="!min-h-9 !w-20 !py-1"
            />
            {custom !== '' && (
              <Button type="submit" variant="ghost" className="!min-h-9">
                {t('Set', 'लगाएँ')}
              </Button>
            )}
          </form>
        </div>
        {live.uncertaintyMin > 0 && (
          <p className="mt-2 text-xs text-muted">
            {t(
              `Allowing ±${live.uncertaintyMin} min because ${trip.first.delayUpdatedAt ? 'the last report is getting old' : 'no delay has been reported yet'}${live.worstFog ? ` and ${live.worstFog.level} fog is forecast` : ''}.`,
              `±${live.uncertaintyMin} मिनट जोड़े हैं, क्योंकि ${trip.first.delayUpdatedAt ? 'पिछली सूचना पुरानी हो रही है' : 'अभी तक देरी की कोई सूचना नहीं आई'}${live.worstFog ? ` और ${FOG_HI[live.worstFog.level]} कोहरे का अनुमान है` : ''}।`,
            )}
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
          <MessageCircle size={16} /> {t('Tell family', 'परिवार को बताएँ')}
        </a>
        <Button variant="quiet" onClick={() => client.models.Trip.update({ id: trip.id, active: false })}>
          <CheckCircle2 size={16} /> {t('Done with trip', 'यात्रा पूरी')}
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
  const t = useT();
  const MIN = 60_000;
  const sched = Date.parse(trip.first.scheduledArr);
  const arr = sched + (trip.first.delayMin ?? 0) * MIN;
  const walked = arr + trip.transferMin * MIN;
  const doubt = walked + live.uncertaintyMin * MIN;
  const dep = Date.parse(trip.second.scheduledDep) + (trip.second.delayMin ?? 0) * MIN;

  const start = Math.min(sched, dep) - 10 * MIN;
  const end = Math.max(doubt, dep) + 10 * MIN;
  const x = (at: number) => `${((at - start) / (end - start)) * 100}%`;
  const w = (a: number, b: number) => `${(Math.max(0, b - a) / (end - start)) * 100}%`;
  const color = SIGNAL[live.level];
  // Stack the two time labels when they would collide.
  const close = Math.abs(arr - dep) / (end - start) < 0.2;

  return (
    <div className="mt-5" aria-label={t(
        `Arrives ${clock(new Date(arr).toISOString())}, connection leaves ${clock(new Date(dep).toISOString())}`,
        `${clock(new Date(arr).toISOString())} पर पहुँचेगी, आगे की ट्रेन ${clock(new Date(dep).toISOString())} पर निकलेगी`,
      )}>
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
          {t(`${trip.first.trainNo} in`, `${trip.first.trainNo} आएगी`)}
        </span>
        <span className="absolute -translate-x-1/2 text-center" style={{ left: x(dep), top: close && dep <= arr ? 36 : 0 }}>
          <span className="block font-semibold text-ink">{clock(new Date(dep).toISOString())}</span>
          {t(`${trip.second.trainNo} out`, `${trip.second.trainNo} जाएगी`)}
        </span>
      </div>
      <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        <Key swatch="bg-stop/70">{t('Delay', 'देरी')}</Key>
        <Key swatch="bg-ink/80">{t(`${trip.transferMin} min to change`, `बदलने के ${trip.transferMin} मिनट`)}</Key>
        {live.uncertaintyMin > 0 && <Key swatch="bg-[repeating-linear-gradient(135deg,rgb(31_42_55/0.35)_0_3px,transparent_3px_6px)]">{t('Doubt', 'अनिश्चितता')}</Key>}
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
  const t = useT();
  return (
    <ul className="mt-4 space-y-1.5">
      {fog.map((p) => {
        const level = fogLevel(p.visibilityM);
        return (
          <li key={p.place + p.at} className="flex items-center gap-2.5 text-sm">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: FOG_COLOR[level] }} />
            <span className="min-w-0 flex-1 truncate">
              {p.place} <span className="text-muted">{t(`around ${clock(p.at)}`, `${clock(p.at)} के आसपास`)}</span>
            </span>
            <span className={cx('tabular-nums', level === 'dense' || level === 'very dense' ? 'font-semibold text-stop' : 'text-muted')}>
              {metres(p.visibilityM)}
              {level !== 'none' && t(`, ${level} fog`, `, ${FOG_HI[level]} कोहरा`)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function NewTripForm({ onDone }: { onDone: () => void }) {
  const t = useT();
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
        <h2 className="board text-2xl">{t('New journey', 'नई यात्रा')}</h2>
        <button type="button" onClick={onDone} className="rounded-lg p-1.5 text-muted hover:text-ink" aria-label={t('Close', 'बंद करें')}>
          <X size={18} />
        </button>
      </div>
      <Field label={t('Name (optional)', 'नाम (ज़रूरी नहीं)')}>
        <Input value={f.label} onChange={set('label')} placeholder={t('Home for the holidays', 'छुट्टियों में घर')} />
      </Field>
      <fieldset className="grid grid-cols-2 gap-2.5">
        <legend className="mb-2 text-[15px] font-semibold">{t('First train', 'पहली ट्रेन')}</legend>
        <Field label={t('Train number', 'ट्रेन नंबर')}>
          <Input required value={f.t1} onChange={set('t1')} placeholder="12560" />
        </Field>
        <span />
        <Field label={t('From', 'कहाँ से')}>
          <Input required value={f.from1} onChange={set('from1')} placeholder="New Delhi" />
        </Field>
        <Field label={t('Change at', 'कहाँ बदलेंगे')}>
          <Input required value={f.to1} onChange={set('to1')} placeholder="Kanpur Central" />
        </Field>
        <Field label={t('Leaves', 'निकलती है')}>
          <Input required type="datetime-local" value={f.dep1} onChange={set('dep1')} />
        </Field>
        <Field label={t('Gets in', 'पहुँचती है')}>
          <Input required type="datetime-local" value={f.arr1} onChange={set('arr1')} />
        </Field>
      </fieldset>
      <fieldset className="grid grid-cols-2 gap-2.5">
        <legend className="mb-2 text-[15px] font-semibold">{t('Connecting train', 'आगे की ट्रेन')}</legend>
        <Field label={t('Train number', 'ट्रेन नंबर')}>
          <Input required value={f.t2} onChange={set('t2')} placeholder="15004" />
        </Field>
        <Field label={t('To', 'कहाँ तक')}>
          <Input required value={f.to2} onChange={set('to2')} placeholder="Gorakhpur" />
        </Field>
        <Field label={t('Leaves', 'निकलती है')}>
          <Input required type="datetime-local" value={f.dep2} onChange={set('dep2')} />
        </Field>
        <Field label={t('Gets in', 'पहुँचती है')}>
          <Input required type="datetime-local" value={f.arr2} onChange={set('arr2')} />
        </Field>
      </fieldset>
      <Field label={t('Minutes you need to change platforms', 'प्लेटफ़ॉर्म बदलने में कितने मिनट लगेंगे')}>
        <Input type="number" min={0} value={f.transfer} onChange={set('transfer')} />
      </Field>
      <Field
        label={t('Later trains you could take instead', 'बाद की ट्रेनें जो आप ले सकते हैं')}
        hint={t('Train number and time, e.g. 12553 12:40, 15708 14:10', 'ट्रेन नंबर और समय, जैसे 12553 12:40, 15708 14:10')}
      >
        <Input value={f.alts} onChange={set('alts')} />
      </Field>
      <ErrorNote message={error} />
      <Button type="submit" disabled={saving} className="w-full">
        {saving ? t('Saving', 'सेव हो रहा है') : t('Watch this journey', 'इस यात्रा पर नज़र रखें')}
      </Button>
    </form>
  );
}
