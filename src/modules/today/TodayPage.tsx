import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ChevronRight, CookingPot, HandHeart, TrainFront, Volume2, VolumeX, Wind, X, type LucideIcon } from 'lucide-react';
import { assessConnection, type ConnectionAssessment } from '../../../shared/fog';
import { categorise } from '../../../shared/air';
import { fogLevel, valueAt, type AirForecast, type HourValue } from '../../../shared/forecast';
import { rankGrounds, type GroundAssessment } from '../../../shared/air';
import { remainingNeed, type ItemKind } from '../../../shared/relief';
import { toInput, tripFog } from '../fog/tripInput';
import { FOG_COLOR, tripVerdict } from '../fog/FogPage';
import { BAND_COLOR, airVerdict, istClock } from '../air/bands';
import { client, localMode, parseJson, type Model } from '../../lib/amplify';
import { usePlaces } from '../../lib/geo';
import { Headline, MapSheet } from '../../lib/layout';
import { MapView, type Line, type Pin } from '../../lib/MapView';
import { HOURS, TimeSlider, slotLabel } from '../../lib/TimeSlider';
import { useVisibility } from '../../lib/visibility';
import type { PageProps, TabId } from '../../lib/nav';
import { Chip, SIGNAL, Signal, cx, type Tone } from '../../lib/ui';
import { FOG_HI, agoT, useLang } from '../../lib/i18n';

type Trip = Model<'Trip'>;
type Ground = Model<'Ground'>;
type Layer = 'trains' | 'air' | 'blankets';

function useWinter() {
  const [alerts, setAlerts] = useState<Model<'Alert'>[]>([]);
  const [trips, setTrips] = useState<Trip[]>([]);
  const [grounds, setGrounds] = useState<Ground[]>([]);
  const [recipes, setRecipes] = useState<Model<'Recipe'>[]>([]);
  const [relief, setRelief] = useState({
    points: [] as Model<'CollectionPoint'>[],
    shelters: [] as Model<'Shelter'>[],
    needs: [] as Model<'Need'>[],
    bundles: [] as Model<'Bundle'>[],
  });

  const loadRelief = useCallback(async () => {
    const [p, s, n, b] = await Promise.all([
      client.models.CollectionPoint.list({ limit: 500 }),
      client.models.Shelter.list({ limit: 500 }),
      client.models.Need.list({ limit: 500 }),
      client.models.Bundle.list({ limit: 1000 }),
    ]);
    setRelief({ points: p.data, shelters: s.data, needs: n.data, bundles: b.data });
  }, []);

  useEffect(() => {
    const subs = [
      client.models.Alert.observeQuery().subscribe({ next: ({ items }) => setAlerts([...items]) }),
      client.models.Trip.observeQuery().subscribe({ next: ({ items }) => setTrips([...items]) }),
      client.models.Ground.observeQuery().subscribe({ next: ({ items }) => setGrounds([...items]) }),
      client.models.Recipe.observeQuery().subscribe({ next: ({ items }) => setRecipes([...items]) }),
    ];
    void loadRelief();
    const t = setInterval(loadRelief, 15_000);
    return () => {
      subs.forEach((s) => s.unsubscribe());
      clearInterval(t);
    };
  }, [loadRelief]);

  return { alerts, trips, grounds, recipes, relief };
}

export function TodayPage({ goTo }: PageProps) {
  const { alerts, trips, grounds, recipes, relief } = useWinter();
  const { lang, t } = useLang();
  const slot = (h: number) => slotLabel(start, h, lang);
  const [layers, setLayers] = useState<Record<Layer, boolean>>({ trains: true, air: true, blankets: true });
  const [hour, setHour] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [start] = useState(() => Date.now());
  const atIso = (h: number) => new Date(start + h * 3_600_000).toISOString();

  // Trains
  const journeys = trips
    .filter((x) => x.active !== false)
    .map((trip) => ({ trip, live: assessConnection(toInput(trip)) }))
    .sort((a, b) => ({ missed: 0, tight: 1, safe: 2 })[a.live.level] - ({ missed: 0, tight: 1, safe: 2 })[b.live.level]);
  const places = usePlaces(journeys.flatMap(({ trip }) => [trip.first.from, trip.first.to, trip.second.to]));
  const topTrip = journeys[0];

  // Hourly visibility at every station on the user's journeys.
  const stations = [...new Set(journeys.flatMap(({ trip }) => [trip.first.from, trip.first.to, trip.second.to]))]
    .map((name) => (places[name] ? { name, ...places[name]! } : null))
    .filter((p): p is { name: string; lat: number; lon: number } => !!p);
  const visibility = useVisibility(stations, localMode ? topTrip?.trip.first.to : undefined);
  const visAt = (name: string, h: number) => {
    const series: HourValue[] | undefined = visibility[name];
    return series ? valueAt(series, atIso(h)) : undefined;
  };

  // Air
  const ranked = rankGrounds(
    grounds.map((g) => ({ g, assessment: parseJson<GroundAssessment>(g.latest), forecast: parseJson<AirForecast>(g.forecast) }))
      .filter((x): x is { g: Ground; assessment: GroundAssessment; forecast: AirForecast | null } => !!x.assessment),
  );
  const bestAir = ranked[0];
  const air = bestAir ? airVerdict(bestAir.assessment, bestAir.forecast, t) : null;
  const airEn = bestAir ? airVerdict(bestAir.assessment, bestAir.forecast) : null;

  // Blankets
  const plainBundles = relief.bundles.map((b) => ({ id: b.id, pointId: b.pointId, kind: b.kind as ItemKind, quantity: b.quantity, status: b.status ?? 'AVAILABLE', needId: b.needId }));
  const shortShelters = new Set(
    relief.needs
      .filter((n) => remainingNeed({ id: n.id, shelterId: n.shelterId, kind: n.kind as ItemKind, quantity: n.quantity, fulfilled: n.fulfilled ?? 0 }, plainBundles) > 0)
      .map((n) => n.shelterId),
  );
  const waiting = relief.bundles.filter((b) => b.status === 'AVAILABLE').reduce((n, b) => n + b.quantity, 0);

  // Kitchen
  const latestRecipe = [...recipes].filter((r) => r.status === 'READY').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  const cooking = recipes.filter((r) => r.status === 'TRANSCRIBING' || r.status === 'STRUCTURING').length;

  const { pins, lines } = useMemo(() => {
    const pins: Pin[] = [];
    const lines: Line[] = [];
    if (layers.trains) {
      for (const { trip, live } of journeys) {
        const [a, b, c] = [trip.first.from, trip.first.to, trip.second.to].map((n) => places[n]);
        if (a && b) lines.push({ id: `${trip.id}-1`, points: [[a.lat, a.lon], [b.lat, b.lon]], color: '#1f2a37', label: trip.first.trainNo });
        if (b && c) lines.push({ id: `${trip.id}-2`, points: [[b.lat, b.lon], [c.lat, c.lon]], color: '#1f2a37', dashed: true, label: trip.second.trainNo });
        const fog = tripFog(trip);
        const dense = (name: string) => fog.some((p) => p.place === name && ['dense', 'very dense'].includes(fogLevel(p.visibilityM)));
        // Now: the connection's risk. Ahead: what the fog will be like then.
        const station = (id: string, name: string, at: { lat: number; lon: number }, change: boolean) => {
          const vis = visAt(name, hour);
          const level = vis === undefined ? null : fogLevel(vis);
          const thick = level === 'dense' || level === 'very dense';
          if (hour === 0) {
            pins.push({
              id,
              lat: at.lat,
              lon: at.lon,
              label: change ? t(`Change at ${name}`, `${name} पर ट्रेन बदलें`) : name,
              color: change ? SIGNAL[live.level] : dense(name) ? SIGNAL.missed : '#5b6b7d',
              radius: change ? 8 : 6,
              glow: change && live.level !== 'safe',
            });
          } else {
            pins.push({
              id,
              lat: at.lat,
              lon: at.lon,
              label: `${name}, ${slot(hour)}: ${
                vis === undefined ? t('no forecast', 'पूर्वानुमान नहीं') : t(`${Math.round(vis)} m visibility`, `दृश्यता ${Math.round(vis)} मी`)
              }`,
              color: level ? FOG_COLOR[level] : '#5b6b7d',
              radius: change ? 8 : 6,
              glow: thick,
            });
          }
        };
        if (a) station(`${trip.id}-a`, trip.first.from, a, false);
        if (b) station(`${trip.id}-b`, trip.first.to, b, true);
        if (c) station(`${trip.id}-c`, trip.second.to, c, false);
      }
    }
    if (layers.air) {
      ranked.forEach(({ g, assessment, forecast }, i) => {
        const pm = hour === 0 ? assessment.pm25 : forecast ? valueAt(forecast.next24, atIso(hour)) ?? null : null;
        pins.push({
          id: g.id,
          lat: g.lat,
          lon: g.lon,
          label: `${g.name}${hour ? `, ${slot(hour)}` : ''}: PM2.5 ${pm ?? t('no forecast', 'पूर्वानुमान नहीं')}`,
          color: pm === null ? BAND_COLOR.unknown : BAND_COLOR[categorise(pm)],
          radius: hour === 0 && i === 0 ? 9 : 7,
          glow: hour === 0 && i === 0,
        });
      });
    }
    if (layers.blankets) {
      relief.points.forEach((p) => pins.push({ id: p.id, lat: p.lat, lon: p.lon, label: p.name, color: '#1f2a37', radius: 6 }));
      relief.shelters.forEach((s) =>
        pins.push({ id: s.id, lat: s.lat, lon: s.lon, label: s.name, color: shortShelters.has(s.id) ? SIGNAL.missed : SIGNAL.safe, radius: 7, glow: shortShelters.has(s.id) }),
      );
    }
    return { pins, lines };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layers, hour, lang, visibility, journeys.map((j) => j.trip.updatedAt + j.live.level).join(), places, ranked.map((r) => r.g.updatedAt).join(), relief, shortShelters.size]);

  // What a given hour looks like, in a line.
  const ahead = (h: number): { tone?: 'go' | 'stop' | 'sodium'; text: string } | null => {
    const worst = stations
      .map((p) => ({ name: p.name, vis: visAt(p.name, h) }))
      .filter((x): x is { name: string; vis: number } => x.vis !== undefined)
      .sort((a, b) => a.vis - b.vis)[0];
    const air = ranked
      .map(({ g, forecast }) => ({ g, pm: forecast ? valueAt(forecast.next24, atIso(h)) : undefined }))
      .filter((x): x is { g: Ground; pm: number } => x.pm !== undefined)
      .sort((a, b) => a.pm - b.pm)[0];
    const parts: string[] = [];
    let tone: 'go' | 'stop' | 'sodium' | undefined;
    if (worst) {
      const level = fogLevel(worst.vis);
      if (level === 'none') parts.push(t('clear along the route', 'रास्ते भर साफ़'));
      else parts.push(t(`${level} fog at ${worst.name}, ${Math.round(worst.vis)} m`, `${worst.name} पर ${FOG_HI[level]} कोहरा, ${Math.round(worst.vis)} मी`));
      tone = level === 'dense' || level === 'very dense' ? 'stop' : level === 'moderate' ? 'sodium' : 'go';
    }
    if (air) {
      const cat = categorise(air.pm);
      parts.push(t(`cleanest air at ${air.g.name}, about ${Math.round(air.pm)}`, `सबसे साफ़ हवा ${air.g.name} पर, लगभग ${Math.round(air.pm)}`));
      if (!tone || tone === 'go') tone = cat === 'Good' || cat === 'Satisfactory' ? 'go' : cat === 'Moderate' || cat === 'Poor' ? 'sodium' : 'stop';
    }
    return parts.length ? { tone, text: `${slot(h)}: ${parts.join('; ')}` } : null;
  };

  // Flag the hours that matter on the slider track.
  const marks: { at: number; color: string; label: string }[] = [];
  for (let h = 0; h <= HOURS; h++) {
    const thick = stations.some((p) => {
      const v = visAt(p.name, h);
      return v !== undefined && v < 200;
    });
    if (thick) marks.push({ at: h, color: SIGNAL.missed, label: `${slot(h)}: ${t('thick fog on the route', 'रास्ते पर घना कोहरा')}` });
  }
  const bestHour = ranked[0]?.forecast?.next24
    .map((v, i) => ({ i, v: v.value }))
    .sort((a, b) => a.v - b.v)[0];
  if (bestHour) marks.push({ at: bestHour.i, color: SIGNAL.safe, label: `${slot(bestHour.i)}: ${t('cleanest air', 'सबसे साफ़ हवा')}` });

  const unread = alerts.filter((a) => !a.read).sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const later = hour > 0 ? ahead(hour) : null;
  const headline: { tone?: 'go' | 'stop' | 'sodium'; text: ReactNode } = later
    ? later
    : topTrip && topTrip.live.level !== 'safe'
    ? { tone: topTrip.live.level === 'missed' ? 'stop' : 'sodium', text: tripVerdict(topTrip.trip, topTrip.live, t).title + `, ${topTrip.trip.first.to}` }
    : air && bestAir
      ? { tone: air.tone === 'safe' ? 'go' : air.tone === 'missed' ? 'stop' : 'sodium', text: `${air.title}, ${bestAir.g.name}` }
      : { text: t('Your winter, on one map.', 'आपकी सर्दी, एक मैप पर।') };

  return (
    <MapSheet
      initial="peek"
      map={(pad) => <MapView fill fit pins={pins} lines={lines} padBottom={pad + 90} zoom={6} center={[27.5, 79]} />}
      floor={
        (stations.length > 0 || ranked.some((r) => r.forecast)) && (
          <TimeSlider start={start} value={hour} onChange={setHour} playing={playing} setPlaying={setPlaying} marks={marks} />
        )
      }
      overlay={
        <div className="space-y-2">
          <Headline tone={headline.tone}>{headline.text}</Headline>
          <div className="pointer-events-auto flex gap-1.5 overflow-x-auto pb-1">
            {(
              [
                ['trains', t('Trains', 'ट्रेन'), TrainFront],
                ['air', t('Air', 'हवा'), Wind],
                ['blankets', t('Blankets', 'कंबल'), HandHeart],
              ] as const
            ).map(([k, label, Icon]) => (
              <Chip key={k} active={layers[k]} onClick={() => setLayers({ ...layers, [k]: !layers[k] })}>
                <Icon size={14} /> {label}
              </Chip>
            ))}
          </div>
        </div>
      }
    >
      <div className="flex items-center justify-between gap-3">
        <h1 className="board text-3xl">{t('Today', 'आज')}</h1>
        <Listen
          trip={topTrip}
          air={airEn && bestAir ? { ...airEn, ground: bestAir.g.name } : null}
          short={shortShelters.size}
          waiting={waiting}
        />
      </div>

      <div className="mt-4 divide-y divide-line rounded-2xl border border-line bg-card">
        <Row
          Icon={TrainFront}
          tab="fog"
          goTo={goTo}
          tone={topTrip?.live.level ?? 'neutral'}
          title={topTrip ? tripVerdict(topTrip.trip, topTrip.live, t).title : t('No journeys yet', 'अभी कोई यात्रा नहीं')}
          sub={topTrip ? tripVerdict(topTrip.trip, topTrip.live, t).sub : t('Add the two trains you are taking', 'अपनी दोनों ट्रेनें जोड़ें')}
        />
        <Row
          Icon={Wind}
          tab="air"
          goTo={goTo}
          tone={air?.tone ?? 'neutral'}
          title={air?.title ?? t('No grounds yet', 'अभी कोई ग्राउंड नहीं')}
          sub={air && bestAir ? `${bestAir.g.name}. ${air.sub}` : t('Add the places you play', 'जहाँ खेलते हैं वो जगह जोड़ें')}
        />
        <Row
          Icon={HandHeart}
          tab="relief"
          goTo={goTo}
          tone={relief.needs.length === 0 ? 'neutral' : shortShelters.size ? 'tight' : 'safe'}
          title={
            relief.needs.length === 0
              ? t('No requests yet', 'अभी कोई माँग नहीं')
              : shortShelters.size
                ? t(`${shortShelters.size} shelter${shortShelters.size > 1 ? 's' : ''} still short`, `${shortShelters.size} रैन बसेरों में अभी कमी`)
                : t('Every shelter covered', 'हर रैन बसेरे का इंतज़ाम')
          }
          sub={t(`${waiting} items waiting at collection points`, `संग्रह केंद्रों पर ${waiting} चीज़ें रखी हैं`)}
        />
        <Row
          Icon={CookingPot}
          tab="kitchen"
          goTo={goTo}
          tone="neutral"
          title={latestRecipe ? (parseJson<{ title?: string }>(latestRecipe.recipe)?.title ?? latestRecipe.title) : t('No recipes yet', 'अभी कोई रेसिपी नहीं')}
          sub={
            cooking
              ? t(`${cooking} more being written up`, `${cooking} और लिखी जा रही हैं`)
              : latestRecipe
                ? t(`Ready${latestRecipe.cook ? `, as ${latestRecipe.cook} makes it` : ''}`, `तैयार${latestRecipe.cook ? `, ${latestRecipe.cook} के तरीक़े से` : ''}`)
                : t('Record someone cooking', 'किसी को खाना बनाते रिकॉर्ड करें')
          }
        />
      </div>

      <section className="mt-7">
        <h2 className="mb-3 text-[17px] font-semibold">{t('Alerts', 'सूचनाएँ')}</h2>
        {unread.length === 0 ? (
          <p className="text-sm text-muted">{t('Nothing needs you right now.', 'अभी आपके लिए कुछ ज़रूरी नहीं।')}</p>
        ) : (
          <ul className="space-y-2">
            {unread.map((a) => (
              <li key={a.id} className="flex items-start gap-3 rounded-2xl border border-line bg-card p-4">
                <span className="mt-1.5">
                  <Signal tone="missed" size={9} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{a.title}</p>
                  <p className="text-sm">{a.body}</p>
                  <p className="mt-1 text-xs text-muted">{agoT(t, a.createdAt)}</p>
                </div>
                <button className="rounded-lg p-1 text-muted hover:text-ink"  aria-label={t('Dismiss', 'हटाएँ')} onClick={() => client.models.Alert.update({ id: a.id, read: true })}>
                  <X size={16} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </MapSheet>
  );
}

function Row({ Icon, tab, goTo, tone, title, sub }: { Icon: LucideIcon; tab: TabId; goTo: PageProps['goTo']; tone: Tone; title: string; sub: string }) {
  return (
    <button onClick={() => goTo(tab)} className="flex w-full items-center gap-3.5 p-4 text-left hover:bg-paper/60">
      <Icon size={20} className="shrink-0 text-muted" />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2">
          <Signal tone={tone} size={8} />
          <span className="board truncate text-[22px]">{title}</span>
        </p>
        <p className="mt-1 truncate text-sm text-muted">{sub}</p>
      </div>
      <ChevronRight size={18} className="shrink-0 text-muted" />
    </button>
  );
}

/** Reads the day out loud, in English or Hindi, with the browser's own voice. */
function Listen({
  trip,
  air,
  short,
  waiting,
}: {
  trip?: { trip: Trip; live: ConnectionAssessment };
  air: { tone: Tone; title: string; sub: string; ground: string } | null;
  short: number;
  waiting: number;
}) {
  const { lang: ui, t } = useLang();
  const [speaking, setSpeaking] = useState<string | null>(null);
  if (!('speechSynthesis' in window)) return null;

  const english = () => {
    const parts: string[] = [];
    if (trip) {
      const v = tripVerdict(trip.trip, trip.live);
      parts.push(`${v.title}. ${v.sub}.`);
    }
    if (air) parts.push(`Air: ${air.title} at ${air.ground}. ${air.sub}.`);
    if (short) parts.push(`${short} shelter${short > 1 ? 's are' : ' is'} still short of warm clothes, and ${waiting} items are waiting for pickup.`);
    return parts.join(' ') || 'Nothing needs you today.';
  };

  const hindi = () => {
    const parts: string[] = [];
    if (trip) {
      const { trip: x, live } = trip;
      if (live.level === 'missed') {
        parts.push(`${x.first.trainNo} ट्रेन ${x.first.delayMin ?? 0} मिनट लेट है, ${x.second.trainNo} छूट सकती है।`);
        if (live.nextOption) parts.push(`दूसरा विकल्प ${live.nextOption.trainNo} है, ${istClock(live.nextOption.scheduledDep)} पर।`);
      } else if (live.level === 'tight') {
        parts.push(`${x.first.to} पर ट्रेन बदलने का समय कम है।`);
      } else {
        parts.push(`${x.second.trainNo} पकड़ने के लिए काफ़ी समय है।`);
      }
    }
    if (air) {
      parts.push(
        air.tone === 'safe'
          ? `${air.ground} पर अभी खेल सकते हैं।`
          : air.title.startsWith('Wait')
            ? `${air.ground} पर खेलने का सबसे अच्छा समय ${air.title.replace('Wait till ', '')} के बाद है।`
            : 'आज बाहर प्रैक्टिस न करें, हवा बहुत ख़राब है।',
      );
    }
    if (short) parts.push(`${short} रैन बसेरों में अभी भी गरम कपड़े कम हैं, और ${waiting} चीज़ें पिकअप का इंतज़ार कर रही हैं।`);
    return parts.join(' ') || 'आज कोई ज़रूरी काम नहीं है।';
  };

  const lang = ui === 'hi' ? 'hi-IN' : 'en-IN';
  const say = () => {
    speechSynthesis.cancel();
    if (speaking === lang) return setSpeaking(null);
    const u = new SpeechSynthesisUtterance(lang === 'hi-IN' ? hindi() : english());
    u.lang = lang;
    u.rate = 0.95;
    u.onend = () => setSpeaking(null);
    setSpeaking(lang);
    speechSynthesis.speak(u);
  };

  return (
    <button
      onClick={say}
      className={cx(
        'inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-sm',
        speaking === lang ? 'border-ink bg-ink text-paper' : 'border-line bg-card text-ink hover:border-fog',
      )}
      aria-label={t('Hear the day read out', 'आज का हाल सुनें')}
    >
      {speaking === lang ? <VolumeX size={15} /> : <Volume2 size={15} />}
      {speaking === lang ? t('Stop', 'रोकें') : t('Listen', 'सुनें')}
    </button>
  );
}
