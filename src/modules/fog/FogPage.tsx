import { useScrub } from '../../lib/scrub';
import { AlertSwitch } from '../../lib/AlertSwitch';
import { Loading, OfflineNote, useLive } from '../../lib/live';
import { Suspense, lazy, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Bell, BellOff, Check, CheckCircle2, ChevronDown, ExternalLink, LocateFixed, MessageCircle, Plus, RefreshCw, Trash2, Users, X } from 'lucide-react';
import { delayFromPosition, positionAt, timeStops, OFF_LINE_KM } from '../../../shared/onboard';
import { assessConnection, type ConnectionAssessment, type RiskLevel } from '../../../shared/fog';
import { fogLevel, type FogPoint } from '../../../shared/forecast';
import { finalStop, toInput, tripFog } from './tripInput';

// The journey form and its pickers load when someone adds a journey.
const NewTripForm = lazy(() => import('./NewTripForm').then((m) => ({ default: m.NewTripForm })));
import { shareReport, useRiders, type Riders } from './riders';
import type { CrowdDelay } from '../../../shared/crowd';
import { client, errorText, localMode, type Model } from '../../lib/amplify';
import { usePlaces } from '../../lib/geo';
import { legRows, useRailPaths } from '../../lib/rail';
import { Headline, MapSheet, useIsDesktop } from '../../lib/layout';
import { MapView, type Line, type Mover, type Pin } from '../../lib/MapView';
import { trainAt, tripRoute } from './tripRoute';
import type { PageProps } from '../../lib/nav';
import { Button, Chip, Empty, ErrorNote, Field, Input, SIGNAL, clock, cx, toLocalInput } from '../../lib/ui';
import { FOG_HI, agoT, useT, type T } from '../../lib/i18n';

type Trip = Model<'Trip'>;

const RANK: Record<RiskLevel, number> = { missed: 0, tight: 1, safe: 2 };

/** Colour for a station by how thick the fog is forecast to be. */
export const FOG_COLOR = {
  none: '#5b6b7d',
  shallow: '#8a9bb0',
  moderate: SIGNAL.tight,
  dense: SIGNAL.missed,
  'very dense': SIGNAL.missed,
} as const;

const metres = (m: number) => (m >= 10_000 ? '10 km+' : m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m} m`);

export function FogPage(_: PageProps) {
  const t = useT();
  const { items: trips, status, retry, savedAt } = useLive<Trip>(() => client.models.Trip.observeQuery(), () => client.models.Trip.list({ limit: 1 }), 'trips');
  const [checking, setChecking] = useState(false);
  const [adding, setAdding] = useState(false);
  const [, tick] = useState(0);

  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000); // keep staleness honest
    return () => clearInterval(t);
  }, []);

  const current = trips.filter((t) => t.active !== false);
  // What other riders on the same trains reported.
  const riders = useRiders(current.flatMap((t) => [t.first.trainNo, ...(t.second ? [t.second.trainNo] : [])]));
  const active = current
    .map((trip) => ({ trip, live: assessConnection(toInput(trip, riders.apply)) }))
    .sort((a, b) => RANK[a.live.level] - RANK[b.live.level]);

  const rail = useRailPaths(active.map(({ trip }) => trip));
  const geocoded = usePlaces(active.flatMap(({ trip }) => [trip.first.from, trip.first.to, finalStop(trip)]));
  const places = { ...geocoded, ...rail.places };

  const { pins, lines } = useMemo(() => {
    const pins: Pin[] = [];
    const lines: Line[] = [];
    for (const { trip, live } of active) {
      const [a, b] = [trip.first.from, trip.first.to].map((n) => places[n]);
      const c = trip.second ? places[trip.second.to] : null;
      const fog = tripFog(trip);
      const fogAt = (name: string) => fog.find((p) => p.place === name);
      const route = tripRoute(trip, live, places, rail.paths[trip.id]);
      route?.legs.forEach((points, i) => {
        const timed = route.timed[i];
        const now = Date.now();
        const running = !!timed && now >= timed.dep && now <= timed.arr;
        lines.push({
          id: `${trip.id}-${i}`,
          points,
          color: '#0f2140',
          weight: running ? 4 : 3,
          dashed: i === 1 && !running,
          flow: running,
          label: timed?.trainNo ?? (i === 0 ? trip.first.trainNo : (trip.second?.trainNo ?? '')),
        });
      });
      const station = (name: string, coords: typeof a, role: 'from' | 'change' | 'to') => {
        if (!coords) return;
        const f = fogAt(name);
        const level = f ? fogLevel(f.visibilityM) : 'none';
        pins.push({
          id: `${trip.id}-${role}`,
          lat: coords.lat,
          lon: coords.lon,
          name,
          label: `${name}${f ? t(`: ${metres(f.visibilityM)} visibility around ${clock(f.at)}`, `: ${clock(f.at)} के आसपास दृश्यता ${metres(f.visibilityM)}`) : ''}`,
          color: role === 'change' ? SIGNAL[live.level] : FOG_COLOR[level],
          radius: role === 'change' ? 9 : 7,
          glow: role === 'change' ? live.level !== 'safe' : level === 'dense' || level === 'very dense',
        });
      };
      station(trip.first.from, a, 'from');
      station(trip.first.to, b, trip.second ? 'change' : 'to');
      if (trip.second) station(trip.second.to, c, 'to');
    }
    return { pins, lines };
  }, [active, places]);

  const movers: Mover[] = active.flatMap(({ trip, live }) => {
    const route = tripRoute(trip, live, places, rail.paths[trip.id]);
    if (!route) return [];
    const at = trainAt(route, live, Date.now());
    return [
      {
        id: `${trip.id}-train`,
        lat: at.lat,
        lon: at.lon,
        label: at.trainNo,
        color: at.color,
        idle: !at.moving,
        rank: { missed: 0, tight: 1, safe: 2 }[live.level],
      },
    ];
  });

  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const checkNow = async () => {
    setChecking(true);
    const [{ errors }] = await Promise.all([client.queries.checkTrips(), new Promise((r) => setTimeout(r, 600))]);
    setChecking(false);
    // Say it happened: a check that finds nothing new changes nothing on screen.
    setCheckedAt(errors ? null : Date.now());
  };

  const top = active[0];

  return (
    <MapSheet
      map={(pad) => <MapView fill fit pins={pins} lines={lines} movers={movers} padBottom={pad} padTop={100} center={[26.5, 80.3]} zoom={6} />}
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
      {checkedAt && (
        <p className="mt-1 text-right text-xs text-muted" role="status">
          {t(`Checked ${agoT(t, new Date(checkedAt).toISOString())}: delays, riders' reports and the fog forecast`, `${agoT(t, new Date(checkedAt).toISOString())} जाँचा: देरी, यात्रियों की सूचना और कोहरे का पूर्वानुमान`)}
        </p>
      )}
      <p className="mt-1.5 text-base text-muted">
        {t('Two trains, one change. Know early if fog will cost you the connection.', 'दो ट्रेनें, एक बदलाव। पहले से जानिए कि कोहरे से कनेक्शन तो नहीं छूटेगा।')}
      </p>

      {!localMode && active.length > 0 && (
        <AlertSwitch about={t("A notification when a connection gets tight, even with the app closed. Checked every 5 minutes; a blip doesn't count.", 'कनेक्शन तंग होने पर नोटिफ़िकेशन, ऐप बंद होने पर भी।')} />
      )}

      <div className="mt-5 divide-y divide-line">
        {status === 'offline' && <OfflineNote what="journeys" onRetry={retry} savedAt={savedAt} />}
        {status === 'loading' && active.length === 0 && <Loading what="journeys" />}
        {status === 'ready' && active.length === 0 && !adding && <Empty>{t("No journeys yet. Add the two trains you're taking.", 'अभी कोई यात्रा नहीं। अपनी दोनों ट्रेनें जोड़ें।')}</Empty>}
        {active.map(({ trip, live }) => (
          <TripBoard key={trip.id} trip={trip} live={live} riders={riders} />
        ))}
      </div>

      <div className="mt-6">
        {adding ? (
          <Suspense fallback={<Loading what="journey form" />}>
            <NewTripForm onDone={() => setAdding(false)} />
          </Suspense>
        ) : (
          <Button variant="ghost" className="w-full" onClick={() => setAdding(true)}>
            <Plus size={16} /> {t('Add a journey', 'यात्रा जोड़ें')}
          </Button>
        )}
      </div>

      <p className="mt-8 text-xs text-muted">
        {localMode && (
          <>
            {t(
              'Sample day: the trains, delays and fog here are made up to show how it works. Signed in, fog comes from the live forecast below.',
              'नमूना दिन: यहाँ की ट्रेनें, देरी और कोहरा दिखाने के लिए बनाए गए हैं। साइन इन करने पर कोहरा नीचे दिए असली पूर्वानुमान से आता है।',
            )}{' '}
          </>
        )}
        {t('Visibility forecasts from', 'दृश्यता का पूर्वानुमान')}{' '}
        <a className="underline" href="https://open-meteo.com/" target="_blank" rel="noreferrer">
          Open-Meteo.com
        </a>{' '}
        (CC BY 4.0). {t('Fog bands follow the India Meteorological Department.', 'कोहरे के स्तर भारत मौसम विज्ञान विभाग के अनुसार।')}
      </p>
    </MapSheet>
  );
}

function TopLine({ trip, live }: { trip: Trip; live: ConnectionAssessment }) {
  const t = useT();
  const late = trip.first.delayMin ? t(`${trip.first.trainNo} is ${trip.first.delayMin} min late. `, `${trip.first.trainNo} ${trip.first.delayMin} मिनट लेट है। `) : '';
  if (!trip.second) {
    if (live.level === 'safe' && (live.lateMin ?? 0) < 5) return <>{t(`${trip.first.trainNo} should reach ${trip.first.to} on time.`, `${trip.first.trainNo} समय पर ${trip.first.to} पहुँचेगी।`)}</>;
    const likely = clock(expectedArr(trip, live));
    return (
      <>
        {live.lateMin
          ? t(`${trip.first.trainNo} likely reaches ${trip.first.to} around ${likely}, about ${live.lateMin} min late.`, `${trip.first.trainNo} लगभग ${likely} पर ${trip.first.to} पहुँचेगी, करीब ${live.lateMin} मिनट लेट।`)
          : t(`${trip.first.trainNo} may run late. Likely ${trip.first.to} around ${likely}.`, `${trip.first.trainNo} लेट हो सकती है। लगभग ${likely} पर ${trip.first.to}।`)}
      </>
    );
  }
  if (live.level === 'missed')
    return (
      <>
        {late}
        {t(`You'll likely miss ${trip.second.trainNo}.`, `${trip.second.trainNo} छूट सकती है।`)}
      </>
    );
  if (live.level === 'tight')
    return (
      <>
        {late}
        {t(`Tight change at ${trip.first.to}.`, `${trip.first.to} पर बदलने का समय कम है।`)}
      </>
    );
  return <>{t(`On track for ${trip.second.trainNo} at ${trip.first.to}.`, `${trip.first.to} पर ${trip.second.trainNo} पकड़ लेंगे।`)}</>;
}

/** When the first train is most likely to get in. */
export const expectedArr = (trip: Trip, live?: ConnectionAssessment) =>
  new Date(Date.parse(trip.first.scheduledArr) + (live?.arrival.p50 ?? trip.first.delayMin ?? 0) * MIN).toISOString();

const arrivalAt = (trip: Trip, delay: number) => clock(new Date(Date.parse(trip.first.scheduledArr) + delay * MIN).toISOString());
// A model is never certain: say "over 99%" or "under 1%" rather than 100% or 0%.
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const pct = (chance: number) => (chance > 0.99 ? 'over 99%' : chance < 0.01 ? 'under 1%' : `${Math.round(chance * 100)}%`);

export function tripVerdict(trip: Trip, live: ConnectionAssessment, t: T = (en) => en) {
  if (!trip.second) {
    const { p10, p50, p90 } = live.arrival;
    const at = arrivalAt(trip, p50);
    const range = p90 - p10 >= 5 ? t(`, likely ${arrivalAt(trip, p10)} to ${arrivalAt(trip, p90)}`, `, संभवतः ${arrivalAt(trip, p10)} से ${arrivalAt(trip, p90)}`) : '';
    const late = live.lateMin ?? 0;
    const sub = t(`At ${trip.first.to} around ${at}${range}`, `${trip.first.to} लगभग ${at}${range}`);
    if (live.level === 'missed')
      return {
        title: t(`Running ${late} min late`, `${late} मिनट लेट चल रही है`),
        sub,
      };
    if (live.level === 'tight')
      return {
        title: late ? t(`About ${late} min late`, `लगभग ${late} मिनट लेट`) : t('May run late', 'लेट हो सकती है'),
        sub,
      };
    return {
      title: late ? t(`Only ${late} min late`, `सिर्फ़ ${late} मिनट लेट`) : t('On time', 'समय पर'),
      sub,
    };
  }
  const chance = pct(live.makeChance ?? 0);
  const spare = Math.max(0, live.bufferMin);
  const to = trip.first.to;
  if (live.level === 'safe')
    return {
      title: t("You'll make it", 'आप पकड़ लेंगे'),
      sub: t(`${chance} likely, about ${spare} min to spare at ${to}`, `${chance} संभावना, ${to} पर लगभग ${spare} मिनट बचेंगे`),
    };
  if (live.level === 'tight')
    return {
      title: t('Tight change', 'बदलने का समय कम'),
      sub: t(`${chance} chance of making ${trip.second.trainNo} at ${to}`, `${to} पर ${trip.second.trainNo} पकड़ने की ${chance} संभावना`),
    };
  const next = live.nextOption;
  return {
    title: t(`Likely to miss ${trip.second.trainNo}`, `${trip.second.trainNo} छूट सकती है`),
    sub: next
      ? t(
          `Plan B: ${next.trainNo} at ${clock(next.scheduledDep)}, ${pct(next.makeChance)} likely`,
          `दूसरा विकल्प: ${next.trainNo}, ${clock(next.scheduledDep)} पर, ${pct(next.makeChance)} संभावना`,
        )
      : t(`Only ${chance} chance, and no later train saved for this route`, `सिर्फ़ ${chance} संभावना, और इस रास्ते के लिए बाद की कोई ट्रेन सेव नहीं है`),
  };
}


const MIN = 60_000;
const PRESETS = [0, 15, 30, 60];

const DAY = 86_400_000;
/** "+1" when a time falls on a later day than the journey's start, as timetables print it. */
function dayPlus(ms: number, startMs: number) {
  const d = Math.round((new Date(ms).setHours(0, 0, 0, 0) - new Date(startMs).setHours(0, 0, 0, 0)) / DAY);
  return d > 0 ? `+${d}` : '';
}
const clockMs = (ms: number) => clock(new Date(ms).toISOString());

/** The verdict as a station-board card: what happens, and for a connection, the chance of making it. */
function TripHero({ trip, live, label, title, sub }: { trip: Trip; live: ConnectionAssessment; label: string; title: string; sub: string }) {
  const t = useT();
  const chance = live.makeChance;
  return (
    <div className="departures rounded-3xl px-5 py-5 sm:px-6">
      <p className="departures-dim text-sm">{label}</p>
      <p className="mt-1 flex items-center gap-3">
        <span className={cx('departures-lamp !size-3', `tone-${live.level}`)} aria-hidden />
        <span className="board text-[32px] sm:text-[38px]">{title}</span>
      </p>
      <p className="departures-lede mt-1.5 text-base">{sub}</p>
      {trip.second && chance !== undefined && (
        <div className="mt-4">
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="departures-dim">{t(`Chance of making ${trip.second.trainNo}`, `${trip.second.trainNo} पकड़ने की संभावना`)}</span>
            <span className={cx('board text-base', `tone-${live.level}`)}>{cap(pct(chance))}</span>
          </div>
          <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-white/10" role="img" aria-label={t(`${pct(chance)} chance`, `${pct(chance)} संभावना`)}>
            <div className={cx('h-full rounded-full', `tone-${live.level}`)} style={{ width: `${Math.max(3, Math.round(chance * 100))}%`, background: 'currentColor' }} />
          </div>
        </div>
      )}
    </div>
  );
}

/** The journey as a line of stops: when each train leaves and gets in, and where the change breaks. */
function JourneySpine({ trip, live }: { trip: Trip; live: ConnectionAssessment }) {
  const t = useT();
  const start = Date.parse(trip.first.scheduledDep);
  const inAt = Date.parse(expectedArr(trip, live));
  const late = Math.round(live.arrival.p50);
  const second = trip.second;
  type Stop = { key: string; place?: string; what: string; at: number | null; tone: RiskLevel | 'neutral'; struck?: boolean; minor?: boolean };
  const stops: Stop[] = [
    { key: 'from', place: trip.first.from, what: t(`${trip.first.trainNo} leaves`, `${trip.first.trainNo} रवाना`), at: start, tone: 'neutral' },
    {
      key: 'change',
      place: trip.first.to,
      what: late >= 5 ? t(`${trip.first.trainNo} likely in, ${late} min late`, `${trip.first.trainNo} संभवतः ${late} मिनट लेट`) : t(`${trip.first.trainNo} due in`, `${trip.first.trainNo} पहुँचेगी`),
      at: inAt,
      tone: second ? live.level : late >= 30 ? 'tight' : 'safe',
    },
  ];
  if (second) {
    const dep = Date.parse(second.scheduledDep) + (second.delayMin ?? 0) * MIN;
    const arr = Date.parse(second.scheduledArr) + (second.delayMin ?? 0) * MIN;
    const spare = Math.max(0, Math.round(live.bufferMin));
    stops.push({
      key: 'connect',
      what:
        live.level === 'missed'
          ? t(`${second.trainNo} leaves before you get in`, `${second.trainNo} आपके पहुँचने से पहले निकल जाएगी`)
          : live.level === 'tight'
            ? t(`${second.trainNo} leaves: tight change`, `${second.trainNo} रवाना: कम समय`)
            : t(`${second.trainNo} leaves, about ${spare} min to spare`, `${second.trainNo} रवाना, लगभग ${spare} मिनट बचेंगे`),
      at: dep,
      tone: live.level,
      struck: live.level === 'missed',
      minor: true,
    });
    const b = live.level === 'missed' ? live.nextOption : undefined;
    if (b) {
      const bDep = Date.parse(b.scheduledDep) + (b.delayMin ?? 0) * MIN;
      stops.push({ key: 'planb', what: t(`Plan B: ${b.trainNo}, ${pct(b.makeChance)} likely`, `दूसरा विकल्प: ${b.trainNo}, ${pct(b.makeChance)} संभावना`), at: bDep, tone: b.makeChance >= 0.8 ? 'safe' : 'tight', minor: true });
      stops.push({ key: 'to', place: second.to, what: t(`On ${b.trainNo}`, `${b.trainNo} से`), at: bDep + (arr - dep), tone: 'neutral' });
    } else {
      stops.push({ key: 'to', place: second.to, what: live.level === 'missed' ? t('No later train found yet', 'अभी कोई बाद की ट्रेन नहीं मिली') : t(`On ${second.trainNo}`, `${second.trainNo} से`), at: live.level === 'missed' ? null : arr, tone: 'neutral' });
    }
  }
  const color = (tone: Stop['tone']) => (tone === 'neutral' ? '#8a9bb0' : SIGNAL[tone]);
  return (
    <ol className="fog-spine mt-3 rounded-2xl border border-line bg-card/90 px-4 py-2 backdrop-blur" aria-label={t('Your journey, stop by stop', 'आपकी यात्रा, स्टेशन दर स्टेशन')}>
      {stops.map((s) => (
        <li key={s.key} className={cx('grid grid-cols-[1.25rem_minmax(0,1fr)_auto] items-start gap-x-3', s.minor ? 'py-1.5' : 'py-2.5')}>
          <span className="flex h-6 items-center justify-center">
            <span
              className={cx('relative z-10 rounded-full ring-4 ring-card', s.minor ? 'size-2' : 'size-3')}
              style={{ background: color(s.tone), boxShadow: s.tone !== 'neutral' && !s.minor ? `0 0 8px ${color(s.tone)}` : undefined }}
            />
          </span>
          <span className="min-w-0">
            {s.place && <span className="board block text-lg text-ink">{s.place}</span>}
            <span className={cx('block text-sm', s.minor ? 'leading-6' : '', s.struck && 'line-through decoration-1')} style={{ color: s.tone === 'neutral' ? undefined : color(s.tone) }}>
              <span className={s.tone === 'neutral' ? 'text-muted' : ''}>{s.what}</span>
            </span>
          </span>
          <span className={cx('board text-right tabular-nums', s.minor ? 'text-base leading-6' : 'text-lg leading-6', s.struck && 'line-through decoration-1')} style={{ color: s.tone === 'neutral' ? undefined : color(s.tone) }}>
            {s.at === null ? '—' : clockMs(s.at)}
            {s.at !== null && dayPlus(s.at, start) && <sup className="ml-0.5 text-[10px] font-semibold">{dayPlus(s.at, start)}</sup>}
          </span>
        </li>
      ))}
    </ol>
  );
}

function TripBoard({ trip, live, riders }: { trip: Trip; live: ConnectionAssessment; riders: Riders }) {
  const t = useT();
  const [preview, setPreview] = useState<number | null>(null);
  const [ntesCopied, setNtesCopied] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // While dragging "what if", everything on the card answers for that delay.
  const shown = useMemo(() => {
    if (preview === null) return live;
    const input = toInput(trip, riders.apply);
    return assessConnection({
      ...input,
      first: {
        ...input.first,
        delayMin: preview,
        delayUpdatedAt: new Date().toISOString(),
      },
    });
  }, [preview, live, trip, riders]);
  // The first train's delay as assessed, and whether that's other riders' figure rather than this rider's.
  const assessedFirst = riders.apply(toInput(trip).first);
  const othersFirst = riders.crowd(toInput(trip).first);
  const fromRiders = assessedFirst.delayUpdatedAt !== (trip.first.delayUpdatedAt ?? undefined) ? othersFirst : null;
  const othersSecond = trip.second ? riders.crowd(toInput(trip).second!) : null;
  const delay = preview ?? trip.first.delayMin ?? 0;
  const v = tripVerdict(trip, shown, t);
  const fog = tripFog(trip);

  const report = async (delayMin: number, onboard = false) => {
    const { errors } = await client.models.Trip.update({
      id: trip.id,
      first: {
        ...trip.first,
        delayMin,
        delayUpdatedAt: new Date().toISOString(),
      },
    });
    setError(errors ? errorText(errors) : null);
    setPreview(null);
    if (!errors) {
      // Everyone else tracking this train gets it too.
      await shareReport(trip.first.trainNo, delayMin, onboard).catch(() => undefined);
      riders.reload();
    }
  };

  const second = trip.second;
  const lateNote = trip.first.delayMin ? t(`, running ${trip.first.delayMin} min late`, `, ट्रेन ${trip.first.delayMin} मिनट लेट है`) : '';
  const shareText = !second
    ? t(
        `On ${trip.first.trainNo} to ${trip.first.to}${lateNote}. Should get in around ${clock(expectedArr(trip, live))}.`,
        `${trip.first.trainNo} से ${trip.first.to} जा रहा/रही हूँ${lateNote}। लगभग ${clock(expectedArr(trip, live))} पर पहुँचूँगा/पहुँचूँगी।`,
      )
    : live.level === 'missed' && live.nextOption
      ? t(
          `${trip.first.trainNo} is running ${trip.first.delayMin ?? 0} min late, so I'll likely miss ${second.trainNo}. Taking ${live.nextOption.trainNo} at ${clock(live.nextOption.scheduledDep)} instead.`,
          `${trip.first.trainNo} ${trip.first.delayMin ?? 0} मिनट लेट चल रही है, ${second.trainNo} छूट सकती है। इसकी जगह ${live.nextOption.trainNo} लूँगा/लूँगी, ${clock(live.nextOption.scheduledDep)} पर।`,
        )
      : t(
          `On ${trip.first.trainNo} to ${trip.first.to}${lateNote}. Connection: ${second.trainNo} at ${clock(second.scheduledDep)}.`,
          `${trip.first.trainNo} से ${trip.first.to} जा रहा/रही हूँ${lateNote}। आगे की ट्रेन: ${second.trainNo}, ${clock(second.scheduledDep)} पर।`,
        );

  const remove = async () => {
    const { errors } = await client.models.Trip.delete({ id: trip.id });
    if (errors) return setError(errorText(errors));
    // Its alerts would point at nothing now.
    const { data: alerts } = await client.models.Alert.list({
      filter: { refId: { eq: trip.id } },
    });
    await Promise.all((alerts ?? []).map((a) => client.models.Alert.delete({ id: a.id })));
  };

  return (
    <article className="py-5 first:pt-0">
      <TripHero
        trip={trip}
        live={shown}
        label={(trip.label || t(`${trip.first.from} to ${finalStop(trip)}`, `${trip.first.from} से ${finalStop(trip)}`)) + (second ? '' : t(', direct train', ', सीधी ट्रेन'))}
        title={v.title}
        sub={v.sub}
      />
      <JourneySpine trip={trip} live={shown} />

      {/* The thing a rider does most, so it sits right under the verdict. */}
      <div className="mt-4">
        <p className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
          <span className="font-medium">{t(`${trip.first.trainNo} running late?`, `${trip.first.trainNo} लेट है?`)}</span>
          {trip.first.delayUpdatedAt && (
            <span className="text-xs text-muted">
              {t('Last report', 'पिछली सूचना')} {agoT(t, trip.first.delayUpdatedAt)}
            </span>
          )}
        </p>
        <DelayPicker current={trip.first.delayUpdatedAt ? (trip.first.delayMin ?? 0) : null} onPick={report} />
        <OnTrain trip={trip} onFix={(late) => report(late, true)} />
        <RidersNote
          trainNo={trip.first.trainNo}
          others={othersFirst}
          inUse={!!fromRiders}
          // Already said the same, and said it last: nothing to confirm.
          onConfirm={fromRiders || trip.first.delayMin !== othersFirst?.delayMin ? (m) => report(m) : undefined}
        />
        {second && othersSecond && (
          <RidersNote trainNo={second.trainNo} others={othersSecond} inUse={toInput(trip, riders.apply).second?.delayUpdatedAt !== (second.delayUpdatedAt ?? undefined)} connection />
        )}
        <p className="mt-1.5 text-xs text-muted">
          {t(
            'Indian Railways has no public live feed, so riders keep each other posted: your report reaches everyone tracking this train.',
            'रेलवे का कोई सार्वजनिक लाइव फ़ीड नहीं है, इसलिए देरी यहाँ बताइए: ट्रेन, प्लैटफ़ॉर्म डिस्प्ले या NTES से। बाकी हिसाब स्नोबेयर करेगा।',
          )}
        </p>
        <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <a
            className="inline-flex min-h-9 items-center gap-1.5 font-medium underline decoration-line underline-offset-4 hover:decoration-ink"
            href={NTES_URL}
            target="_blank"
            rel="noreferrer"
            onClick={() => {
              navigator.clipboard?.writeText(trip.first.trainNo).then(
                () => setNtesCopied(true),
                () => {},
              );
            }}
          >
            {t(`Check ${trip.first.trainNo} on NTES`, `NTES पर ${trip.first.trainNo} देखें`)}
            <ExternalLink size={14} aria-hidden />
          </a>
          <span className="text-xs text-muted" aria-live="polite">
            {ntesCopied
              ? t(`${trip.first.trainNo} copied. Paste it into NTES, then tap the delay above.`, `${trip.first.trainNo} कॉपी हो गया। NTES में पेस्ट करें, फिर ऊपर देरी चुनें।`)
              : t("Indian Railways' official live running status", 'भारतीय रेल की आधिकारिक लाइव स्थिति')}
          </span>
        </p>
        <ErrorNote message={error} />
      </div>

      <Timeline trip={trip} live={shown} delay={delay} previewing={preview !== null} onPreview={setPreview} />
      <Workings trip={trip} live={shown} previewing={preview !== null} reportedAt={assessedFirst.delayUpdatedAt} byRiders={fromRiders?.riders ?? 0} />

      {preview !== null && preview !== trip.first.delayMin && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-sodium/40 bg-sodium/10 px-3 py-2.5 text-sm">
          <span className="min-w-0 flex-1">
            {preview === 0
              ? t(`What if ${trip.first.trainNo} is on time?`, `अगर ${trip.first.trainNo} समय पर हो तो?`)
              : t(`What if ${trip.first.trainNo} is ${preview} min late?`, `अगर ${trip.first.trainNo} ${preview} मिनट लेट हो तो?`)}
          </span>
          <Button className="!min-h-9" onClick={() => report(preview)}>
            {preview === 0 ? t('Report on time', 'समय पर दर्ज करें') : t(`Report ${preview} min late`, `${preview} मिनट लेट दर्ज करें`)}
          </Button>
          <Button variant="quiet" className="!min-h-9" onClick={() => setPreview(null)}>
            {t('Reset', 'वापस')}
          </Button>
        </div>
      )}

      {fog.length > 0 ? (
        <FogStations fog={fog} />
      ) : (
        !trip.fogCheckedAt && <p className="mt-3 text-xs text-muted">{t('Visibility forecast arrives with the next check.', 'दृश्यता का पूर्वानुमान अगली जाँच में आएगा।')}</p>
      )}


      <div className="mt-4 flex flex-wrap gap-2">
        <a
          className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-line bg-card px-4 text-base font-semibold hover:border-fog"
          href={`https://wa.me/?text=${encodeURIComponent(shareText)}`}
          target="_blank"
          rel="noreferrer"
        >
          <MessageCircle size={16} /> {t('Tell family', 'परिवार को बताएँ')}
        </a>
        <Button variant="quiet" onClick={() => client.models.Trip.update({ id: trip.id, active: false })}>
          <CheckCircle2 size={16} /> {t('Done with trip', 'यात्रा पूरी')}
        </Button>
        {confirming ? (
          <span className="ml-auto inline-flex items-center gap-1 rounded-xl bg-stop/10 py-1 pr-1 pl-3 text-sm">
            {t('Delete this trip?', 'यह यात्रा हटाएँ?')}
            <Button variant="quiet" className="!min-h-8 !text-stop" onClick={remove}>
              {t('Delete', 'हटाएँ')}
            </Button>
            <Button variant="quiet" className="!min-h-8" onClick={() => setConfirming(false)}>
              {t('Keep', 'रखें')}
            </Button>
          </span>
        ) : (
          <Button variant="quiet" className="ml-auto" onClick={() => setConfirming(true)}>
            <Trash2 size={16} /> {t('Delete', 'हटाएँ')}
          </Button>
        )}
      </div>
    </article>
  );
}

/** On time, +15, +30, +60 or any number: one row, one height, one border. */
/** Indian Railways' official running status. It has no link to a single train, so we copy the number. */
const NTES_URL = 'https://enquiry.indianrail.gov.in/mntes/';

/** Where the phone is, once. */
const locate = () =>
  new Promise<{ lat: number; lon: number }>((ok, fail) => {
    if (!navigator.geolocation) return fail(new Error('no-geo'));
    navigator.geolocation.getCurrentPosition(
      (p) => ok({ lat: p.coords.latitude, lon: p.coords.longitude }),
      (e) => fail(new Error(e.code === e.PERMISSION_DENIED ? 'denied' : 'no-fix')),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 },
    );
  });

/**
 * "I'm on this train": one tap reads the phone's position against the
 * timetable and shares the delay it implies with everyone on the train.
 */
function OnTrain({ trip, onFix }: { trip: Trip; onFix: (delayMin: number) => Promise<void> }) {
  const t = useT();
  const [state, setState] = useState<{ busy?: boolean; done?: string; error?: string }>({});
  const no = trip.first.trainNo;
  const go = async () => {
    setState({ busy: true });
    try {
      const rows = await legRows(no, trip.first.from, trip.first.to);
      const stops = rows ? timeStops(rows, trip.first.scheduledDep) : [];
      if (stops.length < 2) throw new Error(t(`The timetable doesn't have ${no}'s stops from ${trip.first.from} to ${trip.first.to}. Pick the delay above instead.`, `टाइमटेबल में ${trip.first.from} से ${trip.first.to} तक ${no} के स्टॉप नहीं हैं। ऊपर से देरी चुनें।`));
      // On the sample day the phone is put on the train, a little behind its last report, as fog would.
      const here = localMode ? positionAt(stops, Date.now() - ((trip.first.delayMin ?? 0) + 6) * 60_000) : await locate();
      const fix = delayFromPosition(stops, here, Date.now());
      if (!fix)
        throw new Error(
          t(
            `You're more than ${OFF_LINE_KM} km from ${no}'s line between ${trip.first.from} and ${trip.first.to}, so this can't tell its delay. Pick it above instead.`,
            `आप ${trip.first.from} और ${trip.first.to} के बीच ${no} की लाइन से ${OFF_LINE_KM} किमी से ज़्यादा दूर हैं। ऊपर से देरी चुनें।`,
          ),
        );
      const late = Math.max(0, fix.delayMin);
      await onFix(late);
      setState({
        done: late
          ? t(`Near ${fix.near}, ${late} min behind the timetable. Shared with everyone tracking ${no}.`, `${fix.near} के पास, टाइमटेबल से ${late} मिनट पीछे। ${no} देख रहे सभी को भेजा।`)
          : t(`Near ${fix.near}, on time. Shared with everyone tracking ${no}.`, `${fix.near} के पास, समय पर। ${no} देख रहे सभी को भेजा।`),
      });
    } catch (e) {
      const m = (e as Error).message;
      setState({
        error:
          m === 'denied'
            ? t('Location is turned off for Snowbear. Allow it in the browser, or pick the delay above.', 'Snowbear के लिए लोकेशन बंद है। ब्राउज़र में अनुमति दें, या ऊपर से देरी चुनें।')
            : m === 'no-fix' || m === 'no-geo'
              ? t("Couldn't get a location fix. Try again by a window, or pick the delay above.", 'लोकेशन नहीं मिली। खिड़की के पास फिर कोशिश करें, या ऊपर से देरी चुनें।')
              : m,
      });
    }
  };
  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={go}
        disabled={state.busy}
        className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-xl border border-line bg-card px-3 text-sm font-medium transition-colors hover:border-ink disabled:opacity-60"
      >
        <LocateFixed size={16} className={cx(state.busy && 'animate-pulse')} aria-hidden />
        {state.busy ? t('Finding where the train is…', 'ट्रेन कहाँ है, देख रहे हैं…') : t(`I'm on ${no}: work out the delay from where I am`, `मैं ${no} में हूँ: मेरी जगह से देरी निकालें`)}
      </button>
      {(state.done || state.error) && (
        <p role="status" className={cx('mt-1.5 text-sm', state.error ? 'text-stop' : 'text-ink')}>
          {state.done ?? state.error}
        </p>
      )}
    </div>
  );
}

function DelayPicker({ current, onPick }: { current: number | null; onPick: (m: number) => void }) {
  const t = useT();
  const [editing, setEditing] = useState<string | null>(null);
  const custom = current !== null && !PRESETS.includes(current);
  const commit = () => {
    const n = Math.round(Number(editing));
    if (editing !== null && editing.trim() !== '' && Number.isFinite(n) && n >= 0 && n <= 600) onPick(n);
    setEditing(null);
  };
  const cell = 'flex h-11 min-w-0 items-center justify-center px-1 text-sm font-medium tabular-nums transition-colors';
  return (
    <div role="radiogroup" aria-label={t('Delay', 'देरी')} className="grid grid-cols-5 divide-x divide-line overflow-hidden rounded-xl border border-line bg-card">
      {PRESETS.map((m) => {
        const on = current === m;
        return (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onPick(m)}
            className={cx(cell, on ? 'bg-ink text-paper' : 'text-ink hover:bg-paper')}
          >
            {m === 0 ? t('On time', 'समय पर') : `+${m}`}
          </button>
        );
      })}
      <input
        type="text"
        inputMode="numeric"
        aria-label={t('Other delay, in minutes', 'अन्य देरी, मिनट में')}
        placeholder={t('Other', 'अन्य')}
        value={editing ?? (custom ? `+${current}` : '')}
        onFocus={() => setEditing(custom ? String(current) : '')}
        onChange={(e) => setEditing(e.target.value.replace(/[^0-9]/g, ''))}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') {
            setEditing(null);
            (e.target as HTMLInputElement).blur();
          }
        }}
        className={cx(cell, 'w-full bg-transparent text-center outline-none placeholder:text-muted focus:bg-paper', custom && editing === null && '!bg-ink !text-paper')}
      />
    </div>
  );
}

const shortClock = (ms: number) => {
  const d = new Date(ms);
  return `${((d.getHours() + 11) % 12) + 1}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/**
 * The arrival on a time line. With a connection: when the first train gets
 * in (with its delay), the walk to the platform, the doubt, and when the
 * connection leaves. A direct train: the timetable time, the delay and the
 * doubt. Drag anywhere on the track to ask "what if it's later?".
 */
function Timeline({
  trip,
  live,
  delay,
  previewing,
  onPreview,
}: {
  trip: Trip;
  live: ConnectionAssessment;
  delay: number;
  previewing: boolean;
  onPreview: (m: number | null) => void;
}) {
  const t = useT();
  const track = useRef<HTMLDivElement>(null);
  const second = trip.second;
  const sched = Date.parse(trip.first.scheduledArr);
  // The handle is how late it is now; the band is where the arrival will likely land.
  const arr = sched + delay * MIN;
  const { p10, p50, p90 } = live.arrival;
  const likely = sched + p50 * MIN;
  const lo = sched + p10 * MIN;
  const hi = sched + p90 * MIN;
  const walked = likely + (second ? (trip.transferMin ?? 0) : 0) * MIN;
  const dep = second ? Date.parse(second.scheduledDep) + (second.delayMin ?? 0) * MIN : sched;
  const now = Date.now();

  // Hold the scale still while dragging, or the track would slide under the finger;
  // it only grows when the finger reaches the end.
  const live_range = {
    start: Math.min(sched, dep, lo) - 15 * MIN,
    end: Math.max(hi, walked, arr, dep, sched + 30 * MIN) + 20 * MIN,
  };
  const frozen = useRef<typeof live_range | null>(null);
  const [, redraw] = useState(0);
  const { start, end } = frozen.current ?? live_range;
  // Glide on taps and presets; follow the finger exactly while dragging.
  const dragging = frozen.current !== null;
  const m = dragging ? '' : 'tl-move';
  const frac = (at: number) => Math.min(1, Math.max(0, (at - start) / (end - start)));
  const x = (at: number) => `${frac(at) * 100}%`;
  const w = (a: number, b: number) => `${Math.max(0, frac(b) - frac(a)) * 100}%`;

  const tone = SIGNAL[live.level];
  const verdict = second
    ? t(`${pct(live.makeChance ?? 0)} chance`, `${pct(live.makeChance ?? 0)} संभावना`)
    : p50 <= 0
      ? t('On time', 'समय पर')
      : t(`${p50} min late`, `${p50} मिनट लेट`);
  const bandMid = hi > lo ? ((likely - lo) / (hi - lo)) * 100 : 50;

  // Ticks every 10, 15, 30 or 60 minutes, whichever gives four to seven.
  const spanMin = (end - start) / MIN;
  const step = [10, 15, 30, 60, 120].find((m) => spanMin / m <= 7) ?? 120;
  const ticks: number[] = [];
  for (let at = Math.ceil(start / (step * MIN)) * step * MIN; at <= end; at += step * MIN) ticks.push(at);

  // Minute by minute while dragging, at most one update a frame.
  const pending = useRef<number | null>(null);
  const setFromPointer = (clientX: number) => {
    const box = track.current!.getBoundingClientRect();
    const range = frozen.current ?? { start, end };
    const at = range.start + ((clientX - box.left) / box.width) * (range.end - range.start);
    if (frozen.current && at > range.end - 5 * MIN && at - sched < 300 * MIN) {
      frozen.current = { ...range, end: range.end + 3 * MIN };
      redraw((n) => n + 1);
    }
    const next = Math.max(0, Math.min(300, Math.round((at - sched) / MIN)));
    if (pending.current === null) {
      requestAnimationFrame(() => {
        if (pending.current !== null) onPreview(pending.current);
        pending.current = null;
      });
    }
    pending.current = next;
  };
  const release = () => {
    frozen.current = null;
    redraw((n) => n + 1);
  };
  const scrub = useScrub({
    onStart: () => {
      frozen.current = { start, end };
    },
    onPick: setFromPointer,
    onEnd: release,
  });

  const flag = (at: number, top: boolean, time: string, label: string, strong?: boolean) => (
    <div
      className={cx('absolute', m)}
      style={{
        left: x(at),
        transform: `translateX(-${frac(at) * 100}%)`,
        [top ? 'bottom' : 'top']: 0,
      }}
    >
      <div className={cx('rounded-lg border bg-card px-2 py-1 text-left leading-tight shadow-sm', strong ? 'border-ink/40' : 'border-line')}>
        <span className="board block text-lg">{time}</span>
        <span className="block whitespace-nowrap text-xs text-muted">{label}</span>
      </div>
    </div>
  );

  return (
    <div className="mt-5 rounded-2xl border border-line bg-card px-4 pt-3 pb-3">
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 truncate text-sm text-muted">
          {second ? t(`Change at ${trip.first.to}`, `${trip.first.to} पर बदलाव`) : t(`Arriving at ${trip.first.to}`, `${trip.first.to} पहुँचना`)}
        </p>
        <span
          className="board shrink-0 rounded-full px-3 py-1 text-lg"
          style={{
            color: live.level === 'tight' ? 'var(--color-sodium-ink)' : tone,
            background: `color-mix(in srgb, ${tone} 14%, transparent)`,
          }}
        >
          {verdict}
        </span>
      </div>

      <div
        className="relative mt-3 select-none"
        aria-label={
          second
            ? t(
                `Likely in ${clock(new Date(likely).toISOString())}, connection leaves ${clock(new Date(dep).toISOString())}`,
                `संभवतः ${clock(new Date(likely).toISOString())} पर पहुँचेगी, आगे की ट्रेन ${clock(new Date(dep).toISOString())} पर निकलेगी`,
              )
            : t(
                `Due ${clock(trip.first.scheduledArr)}, likely ${clock(new Date(likely).toISOString())}`,
                `समय ${clock(trip.first.scheduledArr)}, अनुमान ${clock(new Date(likely).toISOString())}`,
              )
        }
      >
        {/* arriving train, above the track */}
        <div className="relative h-[46px]">
          {flag(
            likely,
            true,
            clock(new Date(likely).toISOString()),
            t(`${trip.first.trainNo} likely in${p50 > 0 ? `, +${p50}` : ''}`, `${trip.first.trainNo} संभवतः${p50 > 0 ? `, +${p50}` : ''}`),
            previewing,
          )}
        </div>
        <div
          ref={track}
          className="relative h-10 cursor-pointer touch-pan-y"
          {...scrub}
        >
          {/* stems from the flags to the track */}
          <div className={cx('absolute top-0 h-1/2 w-px bg-ink/30', m)} style={{ left: x(likely) }} />
          <div className={cx('absolute bottom-0 h-1/2 w-px bg-ink/30', m)} style={{ left: x(dep) }} />
          <div className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-line" />
          {now >= start && now <= end && <div className={cx('absolute inset-y-1 w-0 border-l border-dashed border-ink/50', m)} style={{ left: x(now) }} title={t('Now', 'अभी')} />}
          <div className={cx('absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-stop/60', m)} style={{ left: x(sched), width: w(sched, Math.max(sched, arr)) }} />
          {second && <div className={cx('absolute top-1/2 h-2.5 -translate-y-1/2 rounded-full bg-ink/80', m)} style={{ left: x(likely), width: w(likely, walked) }} />}
          {/* the gap that decides it: spare time in the verdict colour, or the shortfall in red */}
          {second &&
            (dep > walked ? (
              <div
                className={cx('absolute top-1/2 h-2.5 -translate-y-1/2 rounded-full', m)}
                style={{
                  left: x(walked),
                  width: w(walked, dep),
                  background: tone,
                }}
              />
            ) : (
              <div
                className={cx('absolute top-1/2 h-2.5 -translate-y-1/2 rounded-full', m)}
                style={{
                  left: x(dep),
                  width: w(dep, walked),
                  background: 'repeating-linear-gradient(135deg, rgb(207 74 60 / 0.6) 0 3px, transparent 3px 6px)',
                }}
              />
            ))}
          {/* where the arrival will land 8 times in 10, darkest where it's most likely */}
          {hi > lo && (
            <div
              className={cx('absolute top-1/2 h-4 -translate-y-1/2 rounded-full', m)}
              style={{
                left: x(lo),
                width: w(lo, hi),
                background: `linear-gradient(90deg, rgb(42 111 211 / 0.1) 0%, rgb(42 111 211 / 0.5) ${bandMid}%, rgb(42 111 211 / 0.1) 100%)`,
              }}
            />
          )}
          <div className={cx('absolute top-1/2 h-5 w-0.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-ice-deep', m)} style={{ left: x(likely) }} />
          {/* the connection leaves, or the timetable arrival */}
          <div className={cx('absolute top-1 bottom-1 -translate-x-1/2 rounded-full', m, second ? 'w-0.5 bg-ink' : 'w-px bg-ink/60')} style={{ left: x(dep) }} />
          {/* the arrival: drag it, or use the arrow keys */}
          <button
            type="button"
            role="slider"
            aria-label={t(`What if ${trip.first.trainNo} is later?`, `अगर ${trip.first.trainNo} और लेट हो?`)}
            aria-valuemin={0}
            aria-valuemax={300}
            aria-valuenow={delay}
            aria-valuetext={t(`${delay} min late`, `${delay} मिनट लेट`)}
            className={cx(
              'absolute top-1/2 h-7 w-7 -translate-x-1/2 -translate-y-1/2 cursor-grab rounded-full border-[3px] border-card shadow-md active:scale-110 active:cursor-grabbing',
              m || 'transition-[scale,background-color] duration-150',
              previewing ? 'bg-sodium' : 'bg-ink',
            )}
            style={{ left: x(arr) }}
            onKeyDown={(e) => {
              const d = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 5 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -5 : 0;
              if (!d) return;
              e.preventDefault();
              onPreview(Math.max(0, Math.min(300, delay + d)));
            }}
          />
        </div>
        {/* below the track: the connection, or the timetable time */}
        <div className="relative h-[46px]">
          {second
            ? flag(dep, false, clock(new Date(dep).toISOString()), t(`${second.trainNo} leaves`, `${second.trainNo} छूटे`), true)
            : flag(sched, false, clock(trip.first.scheduledArr), t('Timetable', 'समय सारणी'))}
        </div>
        {/* time axis */}
        <div className="relative mt-2 h-4 border-t border-line text-xs text-muted tabular-nums">
          {ticks.map((at) => (
            <span key={at} className={cx('tl-tick absolute top-0.5 -translate-x-1/2', m)} style={{ left: x(at) }}>
              {shortClock(at)}
            </span>
          ))}
        </div>
      </div>

      <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
        <Key swatch="bg-stop/60">{t('Late now', 'अभी की देरी')}</Key>
        <Key swatch="bg-[linear-gradient(90deg,rgb(42_111_211/0.1),rgb(42_111_211/0.5),rgb(42_111_211/0.1))]">{t('Likely arrival, 8 in 10', 'संभावित पहुँच, 10 में 8 बार')}</Key>
        {second && <Key swatch="bg-ink/80">{t(`${trip.transferMin ?? 0} to ${(trip.transferMin ?? 0) + (live.transferDoubtMin ?? 0)} min to change`, `बदलने के ${trip.transferMin ?? 0} से ${(trip.transferMin ?? 0) + (live.transferDoubtMin ?? 0)} मिनट`)}</Key>}
        {now >= start && now <= end && (
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-3 w-0 border-l border-dashed border-ink/60" />
            {t(`Now, ${shortClock(now)}`, `अभी, ${shortClock(now)}`)}
          </span>
        )}
        <span className="ml-auto">{t('Drag the dot to try how late it is now', 'अभी की देरी आज़माने के लिए बिंदु खिसकाएँ')}</span>
      </p>
    </div>
  );
}

const hoursText = (h: number) => (h < 1 ? `${Math.round(h * 60)} min` : `${Math.round(h * 10) / 10} h`);

/** How the estimate was reached, one factor per line, with what each adds. */
function Workings({
  trip,
  live,
  previewing,
  reportedAt,
  byRiders,
}: {
  trip: Trip;
  live: ConnectionAssessment;
  previewing: boolean;
  /** When the delay used was reported. */
  reportedAt?: string;
  /** How many other riders the figure comes from; 0 when it's this rider's own. */
  byRiders: number;
}) {
  const desktop = useIsDesktop();
  const t = useT();
  const { p10, p50, p90 } = live.arrival;
  const rows: { label: string; value?: string; tone?: 'later' | 'sooner' }[] = [];
  for (const f of live.factors) {
    if (f.kind === 'report')
      rows.push({
        label: previewing
          ? t(`If it's ${f.minutes ? `${f.minutes} min late` : 'on time'} right now`, `अगर अभी ${f.minutes ? `${f.minutes} मिनट लेट` : 'समय पर'} हो`)
          : byRiders
            ? t(
                `${byRiders} other rider${byRiders > 1 ? 's' : ''} reported ${f.minutes ? `${f.minutes} min late` : 'on time'}, ${agoT(t, reportedAt!)}`,
                `${byRiders} और यात्रियों ने ${f.minutes ? `${f.minutes} मिनट लेट` : 'समय पर'} बताया, ${agoT(t, reportedAt!)}`,
              )
            : t(`Reported ${f.minutes ? `${f.minutes} min late` : 'on time'}, ${agoT(t, reportedAt ?? trip.first.delayUpdatedAt!)}`, `${f.minutes ? `${f.minutes} मिनट लेट` : 'समय पर'} की सूचना, ${agoT(t, reportedAt ?? trip.first.delayUpdatedAt!)}`),
        value: f.minutes ? `+${f.minutes}` : '0',
        tone: f.minutes ? 'later' : undefined,
      });
    if (f.kind === 'no-report') rows.push({ label: t('No delay reported yet, so starting from on time', 'अभी तक देरी की सूचना नहीं, इसलिए समय पर मानकर'), value: '0' });
    if (f.kind === 'fog')
      rows.push({
        label: t(
          `${f.level![0].toUpperCase()}${f.level!.slice(1)} fog near ${f.place}: about ${hoursText(f.hours!)} under the fog speed limit of 75 km/h`,
          `${f.place} के पास ${FOG_HI[f.level as keyof typeof FOG_HI] ?? f.level} कोहरा: लगभग ${hoursText(f.hours!)} 75 किमी/घंटा की सीमा में`,
        ),
        value: `+${f.minutes}`,
        tone: 'later',
      });
    if (f.kind === 'recovery')
      rows.push({ label: t(`Made back from timetable slack over ${hoursText(f.hours!)} of clear running`, `${hoursText(f.hours!)} साफ़ रास्ते पर समय की भरपाई`), value: `−${-f.minutes}`, tone: 'sooner' });
    if (f.kind === 'unseen')
      rows.push({ label: t(`${hoursText(f.hours!)} of running not yet reported on, so the range widens`, `${hoursText(f.hours!)} का सफ़र जिसकी सूचना नहीं, इसलिए दायरा बढ़ता है`) });
    if (f.kind === 'transfer')
      rows.push({
        label: t(
          `Changing platforms at ${f.place}: ${f.minutes} to ${f.minutes + Math.round(f.hours! * 60)} min, longer at big junctions`,
          `${f.place} पर प्लेटफ़ॉर्म बदलना: ${f.minutes} से ${f.minutes + Math.round(f.hours! * 60)} मिनट`,
        ),
      });
  }
  const at = (d: number) => arrivalAt(trip, d);
  const result = trip.second
    ? t(
        `${cap(pct(live.makeChance ?? 0))} chance of making ${trip.second.trainNo}. Arrival most likely ${at(p50)}, 8 times in 10 between ${at(p10)} and ${at(p90)}.`,
        `${trip.second.trainNo} पकड़ने की ${pct(live.makeChance ?? 0)} संभावना। सबसे संभावित पहुँच ${at(p50)}, 10 में 8 बार ${at(p10)} से ${at(p90)} के बीच।`,
      )
    : t(`Most likely ${at(p50)}, 8 times in 10 between ${at(p10)} and ${at(p90)}.`, `सबसे संभावित ${at(p50)}, 10 में 8 बार ${at(p10)} से ${at(p90)} के बीच।`);
  return (
    // Open on desktop; on a phone it starts closed so the trip itself fits on screen.
    <details className="group mt-3 rounded-2xl border border-line bg-card/70 px-4 py-3" open={desktop}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-medium">
        {t('How this is worked out', 'यह कैसे निकाला')}
        <ChevronDown size={16} className="shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <ul className="mt-2 divide-y divide-line/70 text-sm">
        {rows.map((r, i) => (
          <li key={i} className="flex items-baseline justify-between gap-4 py-1.5">
            <span className="text-muted">{r.label}</span>
            {r.value && (
              <span className={cx('shrink-0 font-semibold tabular-nums', r.tone === 'later' ? 'text-stop' : r.tone === 'sooner' ? 'text-go' : 'text-ink')}>{r.value}</span>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-2 border-t border-line pt-2 text-sm font-semibold">{result}</p>
    </details>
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

/** What other riders on a train reported, and whether the estimate is using it. */
/** What other riders on a train say, how far they agree, and a tap to confirm it. */
function RidersNote({
  trainNo,
  others,
  inUse,
  connection,
  onConfirm,
}: {
  trainNo: string;
  others: CrowdDelay | null;
  inUse: boolean;
  connection?: boolean;
  onConfirm?: (delayMin: number) => Promise<void>;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  if (!others) return null;
  const { riders, agree, onboard, delayMin } = others;
  const late = delayMin ? `${delayMin} min late` : 'on time';
  const about = delayMin ? `about ${late}` : late;
  const when = agoT(t, others.reportedAt);
  const said =
    riders === 1
      ? `1 other rider on this train reported ${late}, ${when}.`
      : agree === riders
        ? `${riders} other riders on this train agree: ${about}, newest ${when}.`
        : agree >= 2
          ? `${agree} of ${riders} other riders on this train agree: ${about}, newest ${when}.`
          : `${riders} other riders on this train differ; read together, ${about}, newest ${when}.`;
  const placed = onboard ? (riders === 1 ? ' Their phone placed them on the line.' : ` ${onboard} of them placed on the line by their phone.`) : '';
  return (
    <div className="mt-2 flex items-start gap-2 rounded-xl bg-frost px-3 py-2 text-sm">
      <Users size={15} className="mt-0.5 shrink-0 text-ice-deep" aria-hidden />
      <div className="min-w-0 flex-1">
        <p>
          {connection ? `Your connection ${trainNo}: ` : ''}
          {said}
          {placed}{' '}
          <span className="text-muted">
            {inUse
              ? t('Newer than yours, so the estimate uses it.', 'आपकी सूचना से नई है, इसलिए अनुमान इसी से है।')
              : t('Your own report is newer, so the estimate uses yours.', 'आपकी सूचना नई है, इसलिए अनुमान उसी से है।')}
          </span>
        </p>
        {onConfirm && !connection && (
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await onConfirm(delayMin);
              setBusy(false);
            }}
            className="mt-1.5 inline-flex min-h-9 items-center gap-1.5 rounded-full border border-line bg-card px-3 text-sm font-medium hover:border-ink disabled:opacity-60"
          >
            <Check size={14} aria-hidden /> {delayMin ? `Same for me: ${delayMin} min late` : 'Same for me: on time'}
          </button>
        )}
      </div>
    </div>
  );
}
