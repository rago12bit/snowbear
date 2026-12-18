import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { CheckCircle2, ExternalLink, MessageCircle, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { assessConnection, type ConnectionAssessment, type RiskLevel } from '../../../shared/fog';
import { fogLevel, type FogPoint } from '../../../shared/forecast';
import { finalStop, toInput, tripFog } from './tripInput';
import { client, errorText, localMode, type Model } from '../../lib/amplify';
import { usePlaces } from '../../lib/geo';
import { Headline, MapSheet } from '../../lib/layout';
import { MapView, type Line, type Mover, type Pin } from '../../lib/MapView';
import { trainAt, tripRoute } from './tripRoute';
import type { PageProps } from '../../lib/nav';
import { Board, Button, Chip, Empty, ErrorNote, Field, Input, SIGNAL, clock, cx, toLocalInput } from '../../lib/ui';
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
  const [trips, setTrips] = useState<Trip[]>([]);
  const [checking, setChecking] = useState(false);
  const [adding, setAdding] = useState(false);
  const [, tick] = useState(0);

  useEffect(() => {
    const sub = client.models.Trip.observeQuery().subscribe({
      next: ({ items }) => setTrips([...items]),
    });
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

  const places = usePlaces(active.flatMap(({ trip }) => [trip.first.from, trip.first.to, finalStop(trip)]));

  const { pins, lines } = useMemo(() => {
    const pins: Pin[] = [];
    const lines: Line[] = [];
    for (const { trip, live } of active) {
      const [a, b] = [trip.first.from, trip.first.to].map((n) => places[n]);
      const c = trip.second ? places[trip.second.to] : null;
      const fog = tripFog(trip);
      const fogAt = (name: string) => fog.find((p) => p.place === name);
      const route = tripRoute(trip, live, places);
      route?.legs.forEach((points, i) => {
        const timed = route.timed[i];
        const now = Date.now();
        const running = !!timed && now >= timed.dep && now <= timed.arr;
        lines.push({
          id: `${trip.id}-${i}`,
          points,
          color: '#1f2a37',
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
    const route = tripRoute(trip, live, places);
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
      },
    ];
  });

  const checkNow = async () => {
    setChecking(true);
    await client.queries.checkTrips();
    setChecking(false);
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
    if (live.level === 'safe') return <>{t(`${trip.first.trainNo} should reach ${trip.first.to} on time.`, `${trip.first.trainNo} समय पर ${trip.first.to} पहुँचेगी।`)}</>;
    return (
      <>
        {late || t(`${trip.first.trainNo} may run late. `, `${trip.first.trainNo} लेट हो सकती है। `)}
        {t(`Expect ${trip.first.to} around ${clock(expectedArr(trip, live))}.`, `${trip.first.to} लगभग ${clock(expectedArr(trip, live))} पर।`)}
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

/** When the first train should really get in, with its reported delay. */
export const expectedArr = (trip: Trip, live?: ConnectionAssessment) =>
  new Date(Date.parse(trip.first.scheduledArr) + (live?.lateMin ?? trip.first.delayMin ?? 0) * MIN).toISOString();

export function tripVerdict(trip: Trip, live: ConnectionAssessment, t: T = (en) => en) {
  if (!trip.second) {
    const at = clock(expectedArr(trip, live));
    const late = live.lateMin ?? 0;
    const doubt = live.uncertaintyMin ? t(`, give or take ${live.uncertaintyMin} min`, `, ±${live.uncertaintyMin} मिनट`) : '';
    const sub = t(`At ${trip.first.to} around ${at}${doubt}`, `${trip.first.to} लगभग ${at}${doubt}`);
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
  const spare = Math.max(0, live.bufferMin);
  const to = trip.first.to;
  if (live.level === 'safe')
    return {
      title: t("You'll make it", 'आप पकड़ लेंगे'),
      sub: t(`${spare} min to spare at ${to}`, `${to} पर ${spare} मिनट बचेंगे`),
    };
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

const MIN = 60_000;
const PRESETS = [0, 15, 30, 60];

function TripBoard({ trip, live }: { trip: Trip; live: ConnectionAssessment }) {
  const t = useT();
  const [preview, setPreview] = useState<number | null>(null);
  const [ntesCopied, setNtesCopied] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // While dragging "what if", everything on the card answers for that delay.
  const shown = useMemo(() => {
    if (preview === null) return live;
    const input = toInput(trip);
    return assessConnection({
      ...input,
      first: {
        ...input.first,
        delayMin: preview,
        delayUpdatedAt: new Date().toISOString(),
      },
    });
  }, [preview, live, trip]);
  const delay = preview ?? trip.first.delayMin ?? 0;
  const v = tripVerdict(trip, shown, t);
  const fog = tripFog(trip);

  const report = async (delayMin: number) => {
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
      <p className="mb-2 text-sm text-muted">
        {trip.label || t(`${trip.first.from} to ${finalStop(trip)}`, `${trip.first.from} से ${finalStop(trip)}`)}
        {second ? '' : t(', direct train', ', सीधी ट्रेन')}
      </p>
      <Board tone={shown.level} sub={v.sub}>
        {v.title}
      </Board>

      <Timeline trip={trip} live={shown} delay={delay} previewing={preview !== null} onPreview={setPreview} />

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

      <div className="mt-5">
        <p className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
          <span className="font-medium">{t(`${trip.first.trainNo} running late?`, `${trip.first.trainNo} लेट है?`)}</span>
          {trip.first.delayUpdatedAt && (
            <span className="text-xs text-muted">
              {t('Last report', 'पिछली सूचना')} {agoT(t, trip.first.delayUpdatedAt)}
            </span>
          )}
        </p>
        <DelayPicker current={trip.first.delayUpdatedAt ? (trip.first.delayMin ?? 0) : null} onPick={report} />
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
        {shown.uncertaintyMin > 0 && preview === null && (
          <p className="mt-2 text-xs text-muted">
            {t(
              `Allowing ±${shown.uncertaintyMin} min because ${trip.first.delayUpdatedAt ? 'the last report is getting old' : 'no delay has been reported yet'}${shown.worstFog ? ` and ${shown.worstFog.level} fog is forecast` : ''}.`,
              `±${shown.uncertaintyMin} मिनट जोड़े हैं, क्योंकि ${trip.first.delayUpdatedAt ? 'पिछली सूचना पुरानी हो रही है' : 'अभी तक देरी की कोई सूचना नहीं आई'}${shown.worstFog ? ` और ${FOG_HI[shown.worstFog.level]} कोहरे का अनुमान है` : ''}।`,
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

function DelayPicker({ current, onPick }: { current: number | null; onPick: (m: number) => void }) {
  const t = useT();
  const [editing, setEditing] = useState<string | null>(null);
  const custom = current !== null && !PRESETS.includes(current);
  const commit = () => {
    const n = Math.round(Number(editing));
    if (editing !== null && editing.trim() !== '' && Number.isFinite(n) && n >= 0 && n <= 600) onPick(n);
    setEditing(null);
  };
  const cell = 'flex h-11 min-w-0 items-center justify-center px-1 text-[14px] font-medium tabular-nums transition-colors';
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
  const arr = sched + delay * MIN;
  const walked = arr + (second ? (trip.transferMin ?? 0) : 0) * MIN;
  const doubt = walked + live.uncertaintyMin * MIN;
  const dep = second ? Date.parse(second.scheduledDep) + (second.delayMin ?? 0) * MIN : sched;
  const now = Date.now();

  // Hold the scale still while dragging, or the track would slide under the finger;
  // it only grows when the finger reaches the end.
  const live_range = {
    start: Math.min(sched, dep) - 15 * MIN,
    end: Math.max(doubt, dep, sched + 30 * MIN) + 20 * MIN,
  };
  const frozen = useRef<typeof live_range | null>(null);
  const [, redraw] = useState(0);
  const { start, end } = frozen.current ?? live_range;
  const frac = (at: number) => Math.min(1, Math.max(0, (at - start) / (end - start)));
  const x = (at: number) => `${frac(at) * 100}%`;
  const w = (a: number, b: number) => `${Math.max(0, frac(b) - frac(a)) * 100}%`;

  const spare = Math.round((dep - walked) / MIN);
  const tone = SIGNAL[live.level];
  const verdict = !second
    ? delay === 0
      ? live.uncertaintyMin
        ? t(`On time, ±${live.uncertaintyMin}`, `समय पर, ±${live.uncertaintyMin}`)
        : t('On time', 'समय पर')
      : t(`${delay} min late${live.uncertaintyMin ? `, ±${live.uncertaintyMin}` : ''}`, `${delay} मिनट लेट${live.uncertaintyMin ? `, ±${live.uncertaintyMin}` : ''}`)
    : spare < 0
      ? t(`Short by ${-spare} min`, `${-spare} मिनट कम`)
      : live.level === 'tight'
        ? t(`${spare} min spare, ±${live.uncertaintyMin}`, `${spare} मिनट बचे, ±${live.uncertaintyMin}`)
        : t(`${spare} min to spare`, `${spare} मिनट बचेंगे`);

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

  const flag = (at: number, top: boolean, time: string, label: string, strong?: boolean) => (
    <div
      className="absolute"
      style={{
        left: x(at),
        transform: `translateX(-${frac(at) * 100}%)`,
        [top ? 'bottom' : 'top']: 0,
      }}
    >
      <div className={cx('rounded-lg border bg-card px-2 py-1 text-left leading-tight shadow-sm', strong ? 'border-ink/40' : 'border-line')}>
        <span className="board block text-[17px]">{time}</span>
        <span className="block whitespace-nowrap text-[11px] text-muted">{label}</span>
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
          className="board shrink-0 rounded-full px-3 py-1 text-[18px]"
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
                `Arrives ${clock(new Date(arr).toISOString())}, connection leaves ${clock(new Date(dep).toISOString())}`,
                `${clock(new Date(arr).toISOString())} पर पहुँचेगी, आगे की ट्रेन ${clock(new Date(dep).toISOString())} पर निकलेगी`,
              )
            : t(
                `Due ${clock(trip.first.scheduledArr)}, expected ${clock(new Date(arr).toISOString())}`,
                `समय ${clock(trip.first.scheduledArr)}, अनुमान ${clock(new Date(arr).toISOString())}`,
              )
        }
      >
        {/* arriving train, above the track */}
        <div className="relative h-[46px]">
          {flag(
            arr,
            true,
            clock(new Date(arr).toISOString()),
            t(`${trip.first.trainNo} gets in${delay ? `, +${delay}` : ''}`, `${trip.first.trainNo} पहुँचे${delay ? `, +${delay}` : ''}`),
            previewing,
          )}
        </div>
        <div
          ref={track}
          className="relative h-10 cursor-pointer touch-none"
          onPointerDown={(e) => {
            frozen.current = { start, end };
            e.currentTarget.setPointerCapture(e.pointerId);
            setFromPointer(e.clientX);
          }}
          onPointerMove={(e) => {
            if (frozen.current) setFromPointer(e.clientX);
          }}
          onPointerUp={release}
          onPointerCancel={release}
        >
          {/* stems from the flags to the track */}
          <div className="absolute top-0 h-1/2 w-px bg-ink/30" style={{ left: x(arr) }} />
          <div className="absolute bottom-0 h-1/2 w-px bg-ink/30" style={{ left: x(dep) }} />
          <div className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-line" />
          {now >= start && now <= end && <div className="absolute inset-y-1 w-0 border-l border-dashed border-ink/50" style={{ left: x(now) }} title={t('Now', 'अभी')} />}
          {arr > sched && <div className="absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-stop/60" style={{ left: x(sched), width: w(sched, arr) }} />}
          {second && <div className="absolute top-1/2 h-2.5 -translate-y-1/2 rounded-full bg-ink/80" style={{ left: x(arr), width: w(arr, walked) }} />}
          {live.uncertaintyMin > 0 && (
            <div
              className="absolute top-1/2 h-2.5 -translate-y-1/2 rounded-r-full"
              style={{
                left: x(walked),
                width: w(walked, doubt),
                background: 'repeating-linear-gradient(135deg, rgb(31 42 55 / 0.35) 0 3px, transparent 3px 6px)',
              }}
            />
          )}
          {/* the gap that decides it: spare time in the verdict colour, or the shortfall in red */}
          {second &&
            (dep > walked ? (
              <div
                className="absolute top-1/2 h-2.5 -translate-y-1/2 rounded-full"
                style={{
                  left: x(walked),
                  width: w(walked, dep),
                  background: tone,
                }}
              />
            ) : (
              <div
                className="absolute top-1/2 h-4 -translate-y-1/2 rounded-md ring-2 ring-stop"
                style={{
                  left: x(dep),
                  width: w(dep, walked),
                  background: 'repeating-linear-gradient(135deg, rgb(207 74 60 / 0.55) 0 3px, transparent 3px 6px)',
                }}
              />
            ))}
          {/* the connection leaves, or the timetable arrival */}
          <div className={cx('absolute top-1 bottom-1 -translate-x-1/2 rounded-full', second ? 'w-0.5 bg-ink' : 'w-px bg-ink/60')} style={{ left: x(dep) }} />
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
              'absolute top-1/2 h-7 w-7 -translate-x-1/2 -translate-y-1/2 cursor-grab rounded-full border-[3px] border-card shadow-md transition-transform active:scale-110 active:cursor-grabbing',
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
        <div className="relative mt-2 h-4 border-t border-line text-[10px] text-muted tabular-nums">
          {ticks.map((at) => (
            <span key={at} className="absolute top-0.5 -translate-x-1/2" style={{ left: x(at) }}>
              {shortClock(at)}
            </span>
          ))}
        </div>
      </div>

      <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
        <Key swatch="bg-stop/60">{t('Delay', 'देरी')}</Key>
        {second && <Key swatch="bg-ink/80">{t(`${trip.transferMin ?? 0} min to change`, `बदलने के ${trip.transferMin ?? 0} मिनट`)}</Key>}
        {live.uncertaintyMin > 0 && <Key swatch="bg-[repeating-linear-gradient(135deg,rgb(31_42_55/0.35)_0_3px,transparent_3px_6px)]">{t('Doubt', 'अनिश्चितता')}</Key>}
        {now >= start && now <= end && (
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-3 w-0 border-l border-dashed border-ink/60" />
            {t(`Now, ${shortClock(now)}`, `अभी, ${shortClock(now)}`)}
          </span>
        )}
        <span className="ml-auto">{t('Drag along the line to try a delay', 'देरी आज़माने के लिए लाइन पर खिसकाएँ')}</span>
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
  const [direct, setDirect] = useState<boolean | null>(null);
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
      first: {
        trainNo: f.t1,
        from: f.from1,
        to: f.to1,
        scheduledDep: iso(f.dep1),
        scheduledArr: iso(f.arr1),
      },
      second: direct
        ? null
        : {
            trainNo: f.t2,
            from: f.to1,
            to: f.to2,
            scheduledDep: iso(f.dep2),
            scheduledArr: iso(f.arr2),
          },
      transferMin: direct ? null : Number(f.transfer),
      alternatives: direct ? [] : parseAlts(),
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
      <fieldset>
        <legend className="mb-2 text-[15px] font-semibold">{t('Is it one train, or do you change?', 'एक ही ट्रेन है, या बीच में बदलनी है?')}</legend>
        <div role="radiogroup" className="grid grid-cols-2 divide-x divide-line overflow-hidden rounded-xl border border-line">
          {[
            {
              v: true,
              en: 'Direct train',
              hi: 'सीधी ट्रेन',
              subEn: 'One train all the way',
              subHi: 'एक ही ट्रेन से पूरी यात्रा',
            },
            {
              v: false,
              en: 'With a change',
              hi: 'बीच में बदलाव',
              subEn: 'Two trains, one change',
              subHi: 'दो ट्रेनें, एक बदलाव',
            },
          ].map((o) => (
            <button
              key={String(o.v)}
              type="button"
              role="radio"
              aria-checked={direct === o.v}
              onClick={() => setDirect(o.v)}
              className={cx('px-3 py-2.5 text-left transition-colors', direct === o.v ? 'bg-ink text-paper' : 'bg-card hover:bg-paper')}
            >
              <span className="block text-[15px] font-semibold">{t(o.en, o.hi)}</span>
              <span className={cx('block text-xs', direct === o.v ? 'text-paper/70' : 'text-muted')}>{t(o.subEn, o.subHi)}</span>
            </button>
          ))}
        </div>
      </fieldset>
      {direct !== null && (
        <>
          <Field label={t('Name (optional)', 'नाम (ज़रूरी नहीं)')}>
            <Input value={f.label} onChange={set('label')} placeholder={t('Home for the holidays', 'छुट्टियों में घर')} />
          </Field>
          <fieldset className="grid grid-cols-2 gap-2.5">
            <legend className="mb-2 text-[15px] font-semibold">{direct ? t('Your train', 'आपकी ट्रेन') : t('First train', 'पहली ट्रेन')}</legend>
            <Field label={t('Train number', 'ट्रेन नंबर')}>
              <Input required value={f.t1} onChange={set('t1')} placeholder="12560" />
            </Field>
            <span />
            <Field label={t('From', 'कहाँ से')}>
              <Input required value={f.from1} onChange={set('from1')} placeholder="New Delhi" />
            </Field>
            <Field label={direct ? t('To', 'कहाँ तक') : t('Change at', 'कहाँ बदलेंगे')}>
              <Input required value={f.to1} onChange={set('to1')} placeholder={direct ? 'Indore' : 'Kanpur Central'} />
            </Field>
            <Field label={t('Leaves', 'निकलती है')}>
              <Input required type="datetime-local" value={f.dep1} onChange={set('dep1')} />
            </Field>
            <Field label={t('Gets in', 'पहुँचती है')}>
              <Input required type="datetime-local" value={f.arr1} onChange={set('arr1')} />
            </Field>
          </fieldset>
          {!direct && (
            <>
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
            </>
          )}
          <ErrorNote message={error} />
          <Button type="submit" disabled={saving} className="w-full">
            {saving ? t('Saving', 'सेव हो रहा है') : t('Watch this journey', 'इस यात्रा पर नज़र रखें')}
          </Button>
        </>
      )}
    </form>
  );
}
