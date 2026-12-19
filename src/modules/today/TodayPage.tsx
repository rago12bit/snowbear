import { useRiders } from '../fog/riders';
import { OfflineNote, save, saved, useLive, type LiveStatus } from '../../lib/live';
import { KIND_LABEL, useOfficialShelters } from '../relief/data';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronRight, HandHeart, Layers, Loader2, TrainFront, Volume2, VolumeX, Wind, X, type LucideIcon } from 'lucide-react';
import { assessConnection, type ConnectionAssessment } from '../../../shared/fog';
import { categorise } from '../../../shared/air';
import { fogLevel, correctedSeries, valueAtSmooth, type AirForecast, type HourValue } from '../../../shared/forecast';
import { rankGrounds, type GroundAssessment } from '../../../shared/air';
import { remainingNeed, type ItemKind } from '../../../shared/relief';
import { finalStop, toInput, tripFog } from '../fog/tripInput';
import { FOG_COLOR, tripVerdict } from '../fog/FogPage';
import { BAND_COLOR, airVerdict, bandTone, istClock } from '../air/bands';
import { client, localMode, parseJson, type Model } from '../../lib/amplify';
import { usePlaces } from '../../lib/geo';
import { useRailPaths } from '../../lib/rail';
import { Headline, MapSheet } from '../../lib/layout';
import { MapView, type Line, type Mover, type Pin } from '../../lib/MapView';
import { airField, useAirSpan, useWind, windFrom } from '../../lib/airflow';
import { trainAt, tripRoute } from '../fog/tripRoute';
import { HOURS, TimeSlider, slotLabel, type TrackMark } from '../../lib/TimeSlider';
import { useVisibility } from '../../lib/visibility';
import type { PageProps, TabId } from '../../lib/nav';
import { Chip, SIGNAL, Signal, cx, type Tone } from '../../lib/ui';
import { BAND_HI, FOG_HI, agoT, useLang } from '../../lib/i18n';
import { useSpeech } from '../../lib/speech';
import { AskSnowbear } from './Ask';
import { BehindSnowbear } from './Behind';
import type { Fact } from '../../../shared/assistant';

type Trip = Model<'Trip'>;
type Ground = Model<'Ground'>;
type Layer = 'trains' | 'air' | 'blankets';
type Focus = Layer | 'all';

export function useWinter() {
  const alertsLive = useLive<Model<'Alert'>>(() => client.models.Alert.observeQuery(), () => client.models.Alert.list({ limit: 1 }), 'alerts');
  const tripsLive = useLive<Trip>(() => client.models.Trip.observeQuery(), () => client.models.Trip.list({ limit: 1 }), 'trips');
  const groundsLive = useLive<Ground>(() => client.models.Ground.observeQuery(), () => client.models.Ground.list({ limit: 1 }), 'grounds');
  const [reliefStatus, setReliefStatus] = useState<LiveStatus>('loading');
  const [reliefSavedAt, setReliefSavedAt] = useState<string | null>(null);
  const reliefLoaded = useRef(false);
  const [relief, setRelief] = useState({
    points: [] as Model<'CollectionPoint'>[],
    shelters: [] as Model<'Shelter'>[],
    needs: [] as Model<'Need'>[],
    bundles: [] as Model<'Bundle'>[],
  });

  const loadRelief = useCallback(async () => {
    const all = Promise.all([
      client.models.CollectionPoint.list({ limit: 500 }),
      client.models.Shelter.list({ limit: 500 }),
      client.models.Need.list({ limit: 500 }),
      client.models.Bundle.list({ limit: 1000 }),
    ]);
    try {
      const [p, s, n, b] = await all;
      if ([p, s, n, b].some((r) => r.errors?.length)) throw new Error('relief lists failed');
      const next = { points: p.data, shelters: s.data, needs: n.data, bundles: b.data };
      setRelief(next);
      setReliefSavedAt(null);
      save('relief', next);
      reliefLoaded.current = true;
      setReliefStatus('ready');
    } catch {
      if (reliefLoaded.current) return;
      // No connection: the last good copy, if there is one.
      const copy = saved<typeof relief>('relief');
      if (copy) {
        setRelief(copy.items);
        setReliefSavedAt(copy.at);
      }
      setReliefStatus('offline');
    }
  }, []);

  useEffect(() => {
    void loadRelief();
    const t = setInterval(loadRelief, 15_000);
    return () => clearInterval(t);
  }, [loadRelief]);

  // Other riders' delay reports on these trains, so every screen judges a trip the same way.
  const riders = useRiders(tripsLive.items.filter((x) => x.active !== false).flatMap((x) => [x.first.trainNo, ...(x.second ? [x.second.trainNo] : [])]));
  const statuses = [alertsLive.status, tripsLive.status, groundsLive.status, reliefStatus];
  // Offline if anything couldn't be reached; ready once everything has answered.
  const status: LiveStatus = statuses.includes('offline') ? 'offline' : statuses.includes('loading') ? 'loading' : 'ready';
  const retry = () => {
    alertsLive.retry();
    tripsLive.retry();
    groundsLive.retry();
    setReliefStatus('loading');
    void loadRelief();
  };
  // The oldest of the copies shown, when any list is one.
  const savedAt = [alertsLive.savedAt, tripsLive.savedAt, groundsLive.savedAt, reliefSavedAt].filter((x): x is string => !!x).sort()[0] ?? null;
  return { alerts: alertsLive.items, trips: tripsLive.items, grounds: groundsLive.items, relief, status, retry, savedAt, shared: riders.apply, crowd: riders.crowd };
}

export function TodayPage({ goTo }: PageProps) {
  const { alerts, trips, grounds, relief, status, retry, savedAt, shared, crowd } = useWinter();
  const { lang, t } = useLang();
  const notYet = status === 'offline' ? t("Couldn't load", 'लोड नहीं हुआ') : t('Loading…', 'लोड हो रहा है…');
  const [focus, setFocus] = useState<Focus>('all');
  const show = (k: Layer) => focus === 'all' || focus === k;
  const [hour, setHour] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [start] = useState(() => Date.now());
  const atMs = (h: number) => start + h * 3_600_000;
  // Colours and lines change by the quarter hour; trains and wind move every frame.
  const hq = Math.round(hour * 4) / 4;
  const slot = (h: number) => slotLabel(start, h, lang);
  const minHour = focus === 'air' ? -48 : 0;
  useEffect(() => {
    if (hour < minHour) setHour(0);
  }, [minHour]); // eslint-disable-line react-hooks/exhaustive-deps
  const timeRef = useRef(atMs(hour));
  timeRef.current = atMs(hour);

  // Trains
  const journeys = trips
    .filter((x) => x.active !== false)
    .map((trip) => ({ trip, live: assessConnection(toInput(trip, shared)) }))
    .sort((a, b) => ({ missed: 0, tight: 1, safe: 2 })[a.live.level] - ({ missed: 0, tight: 1, safe: 2 })[b.live.level]);
  const rail = useRailPaths(journeys.map(({ trip }) => trip));
  const geocoded = usePlaces(journeys.flatMap(({ trip }) => [trip.first.from, trip.first.to, finalStop(trip)]));
  const places = { ...geocoded, ...rail.places };
  const topTrip = journeys[0];
  const routes = journeys.map((j) => ({ ...j, route: tripRoute(j.trip, j.live, places, rail.paths[j.trip.id]) }));

  // Hourly visibility at every station on the user's journeys.
  const stations = [...new Set(journeys.flatMap(({ trip }) => [trip.first.from, trip.first.to, finalStop(trip)]))]
    .map((name) => (places[name] ? { name, ...places[name]! } : null))
    .filter((p): p is { name: string; lat: number; lon: number } => !!p);
  const visibility = useVisibility(stations);
  const visAt = (name: string, h: number) => {
    const series: HourValue[] | undefined = visibility[name];
    return series ? valueAtSmooth(series, atMs(h)) : undefined;
  };

  // Air
  const ranked = rankGrounds(
    grounds.map((g) => ({ g, assessment: parseJson<GroundAssessment>(g.latest), forecast: parseJson<AirForecast>(g.forecast) }))
      .filter((x): x is { g: Ground; assessment: GroundAssessment; forecast: AirForecast | null } => !!x.assessment),
  );
  const bestAir = ranked[0];
  const air = bestAir ? airVerdict(bestAir.assessment, bestAir.forecast, t) : null;
  const airEn = bestAir ? airVerdict(bestAir.assessment, bestAir.forecast) : null;
  const spots = ranked.map(({ g }) => ({ id: g.id, lat: g.lat, lon: g.lon }));
  const rawSpan = useAirSpan(spots, show('air'));
  // Scale each ground's model series to its station reading now, as the backend does for the forecast.
  const span = useMemo(() => {
    const out: Record<string, HourValue[]> = {};
    for (const r of ranked) {
      const series = rawSpan[r.g.id];
      if (!series) continue;
      out[r.g.id] = correctedSeries(r.assessment, r.forecast, series, start);
    }
    return out;
  }, [rawSpan, ranked.map((r) => r.g.updatedAt).join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const wind = useWind(spots, focus === 'air');
  /** PM2.5 at a ground: the station-corrected reading now, the model's hour-by-hour otherwise. */
  const pmAt = (r: (typeof ranked)[number], h: number): number | null => {
    if (Math.abs(h) < 5 / 60 && r.assessment.pm25 !== null) return r.assessment.pm25;
    const series = span[r.g.id] ?? r.forecast?.next24;
    const v = series ? valueAtSmooth(series, atMs(h)) : undefined;
    return v === undefined ? null : Math.round(v);
  };
  const smog = useMemo(() => airField(spots, span), [span, spots.map((x) => x.id).join()]); // eslint-disable-line react-hooks/exhaustive-deps

  // Blankets
  const officialShelters = useOfficialShelters();
  const plainBundles = relief.bundles.map((b) => ({ id: b.id, pointId: b.pointId, kind: b.kind as ItemKind, quantity: b.quantity, status: b.status ?? 'AVAILABLE', needId: b.needId }));
  const shortShelters = new Set(
    relief.needs
      .filter((n) => remainingNeed({ id: n.id, shelterId: n.shelterId, kind: n.kind as ItemKind, quantity: n.quantity, fulfilled: n.fulfilled ?? 0 }, plainBundles) > 0)
      .map((n) => n.shelterId),
  );
  const waiting = relief.bundles.filter((b) => b.status === 'AVAILABLE').reduce((n, b) => n + b.quantity, 0);

  // What Ask Snowbear may answer from: the page's own verdicts, in plain sentences.
  const facts: Fact[] = [];
  {
    const now = new Date(start);
    facts.push({ topic: 'day', text: `It is ${istClock(now.toISOString())} on ${now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}` });
    for (const { trip, live } of journeys) {
      const v = tripVerdict(trip, live);
      const what = trip.second
        ? `Your journey on ${trip.first.trainNo} from ${trip.first.from} to ${trip.first.to}, changing to ${trip.second.trainNo} for ${trip.second.to}`
        : `Your train ${trip.first.trainNo} from ${trip.first.from} to ${trip.first.to}`;
      facts.push({ topic: 'trains', text: `${what}: ${v.title}. ${v.sub}` });
      if (trip.first.delayMin) facts.push({ topic: 'trains', text: `${trip.first.trainNo} is running ${trip.first.delayMin} min late` });
      for (const leg of [toInput(trip).first, ...(trip.second ? [toInput(trip).second!] : [])]) {
        const c = crowd(leg);
        if (!c) continue;
        const ago = Math.max(1, Math.round((start - Date.parse(c.reportedAt)) / 60_000));
        const late = c.delayMin ? `${c.delayMin} min late` : 'on time';
        facts.push({
          topic: 'trains',
          text:
            c.riders === 1
              ? `1 other rider on ${leg.trainNo} reported it ${late}, ${ago} min ago`
              : `${c.agree} of ${c.riders} other riders on ${leg.trainNo} agree it is about ${late}, newest report ${ago} min ago${c.onboard ? `; ${c.onboard} placed on the line by their phone` : ''}`,
        });
      }
    }
    const foggiest = stations
      .map((p) => ({ name: p.name, vis: visAt(p.name, 0) }))
      .filter((x): x is { name: string; vis: number } => x.vis !== undefined)
      .sort((a, b) => a.vis - b.vis)[0];
    if (foggiest) {
      const level = fogLevel(foggiest.vis);
      facts.push({
        topic: 'trains',
        text: level === 'none' ? 'No fog along your route right now' : `Fog now: ${level} at ${foggiest.name}, ${Math.round(foggiest.vis)} m visibility`,
      });
    }
    for (const r of ranked) {
      const v = airVerdict(r.assessment, r.forecast);
      facts.push({ topic: 'air', text: `${r.g.name}: ${v.title}. ${v.sub}` });
    }
    const names = new Map<string, string>([...(officialShelters?.shelters ?? []), ...relief.shelters].map((x) => [x.id, x.name]));
    const short = new Map<string, string[]>();
    for (const n of relief.needs) {
      const left = remainingNeed({ id: n.id, shelterId: n.shelterId, kind: n.kind as ItemKind, quantity: n.quantity, fulfilled: n.fulfilled ?? 0 }, plainBundles);
      if (left > 0) short.set(n.shelterId, [...(short.get(n.shelterId) ?? []), `${left} ${KIND_LABEL[n.kind as ItemKind].toLowerCase()}`]);
    }
    for (const [id, list] of short) facts.push({ topic: 'blankets', text: `${names.get(id) ?? 'A night shelter'} still needs ${list.join(', ')}` });
    if (relief.needs.length && !short.size) facts.push({ topic: 'blankets', text: 'Every night shelter that asked for warm clothes is covered' });
    const atPoint = new Map<string, number>();
    for (const b of relief.bundles) if (b.status === 'AVAILABLE') atPoint.set(b.pointId, (atPoint.get(b.pointId) ?? 0) + b.quantity);
    for (const [id, n] of atPoint) facts.push({ topic: 'blankets', text: `${n} items are waiting for pickup at ${relief.points.find((x) => x.id === id)?.name ?? 'a collection point'}` });
  }
  const suggestions = [
    journeys.length ? (journeys.some((j) => j.trip.second) ? 'Will I make my connection?' : 'Is my train late?') : null,
    ranked.length ? 'When can the kids play outside?' : null,
    relief.needs.length ? 'Which shelters need clothes?' : null,
    "How's my day?",
  ].filter((x): x is string => !!x);


  const { pins, lines } = useMemo(() => {
    const pins: Pin[] = [];
    const lines: Line[] = [];
    if (show('trains')) {
      for (const { trip, live, route } of routes) {
        if (route) {
          const at = atMs(hq);
          route.legs.forEach((points, i) => {
            const timed = route.timed[i];
            const running = !!timed && at >= timed.dep && at <= timed.arr;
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
        }
        const [a, b] = [trip.first.from, trip.first.to].map((n) => places[n]);
        const c = trip.second ? places[trip.second.to] : null;
        const fog = tripFog(trip);
        const dense = (name: string) => fog.some((p) => p.place === name && ['dense', 'very dense'].includes(fogLevel(p.visibilityM)));
        // Now: the connection's risk. Ahead: what the fog will be like then.
        const station = (id: string, name: string, at: { lat: number; lon: number }, change: boolean) => {
          const vis = visAt(name, hq);
          const level = vis === undefined ? null : fogLevel(vis);
          const thick = level === 'dense' || level === 'very dense';
          if (hq === 0) {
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
              label: `${name}, ${slot(hq)}: ${
                vis === undefined ? t('no forecast', 'पूर्वानुमान नहीं') : t(`${Math.round(vis)} m visibility`, `दृश्यता ${Math.round(vis)} मी`)
              }`,
              color: level ? FOG_COLOR[level] : '#5b6b7d',
              radius: change ? 8 : 6,
              glow: thick,
            });
          }
        };
        if (a) station(`${trip.id}-a`, trip.first.from, a, false);
        if (b) station(`${trip.id}-b`, trip.first.to, b, !!trip.second);
        if (c && trip.second) station(`${trip.id}-c`, trip.second.to, c, false);
      }
    }
    if (show('air')) {
      ranked.forEach((r, i) => {
        const pm = pmAt(r, hq);
        pins.push({
          id: r.g.id,
          lat: r.g.lat,
          lon: r.g.lon,
          label: `${r.g.name}${hq ? `, ${slot(hq)}` : ''}: PM2.5 ${pm ?? t('no forecast', 'पूर्वानुमान नहीं')}`,
          color: pm === null ? BAND_COLOR.unknown : BAND_COLOR[categorise(pm)],
          radius: focus === 'air' ? 10 : hq === 0 && i === 0 ? 9 : 7,
          glow: focus === 'air' || (hq === 0 && i === 0),
        });
      });
    }
    if (show('blankets')) {
      relief.points.forEach((p) => pins.push({ id: p.id, lat: p.lat, lon: p.lon, label: p.name, color: '#0f2140', radius: 6 }));
      relief.shelters.forEach((s) =>
        pins.push({ id: s.id, lat: s.lat, lon: s.lon, label: s.name, color: shortShelters.has(s.id) ? SIGNAL.missed : SIGNAL.safe, radius: 7, glow: shortShelters.has(s.id) }),
      );
      // Government night shelters that have asked for clothes.
      officialShelters?.shelters
        .filter((s) => shortShelters.has(s.id))
        .forEach((s) => pins.push({ id: s.id, lat: s.lat, lon: s.lon, label: `${s.name}: asking for warm clothes`, color: SIGNAL.missed, radius: 7, glow: true }));
    }
    return { pins, lines };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus, hq, lang, visibility, span, journeys.map((j) => j.trip.updatedAt + j.live.level).join(), places, ranked.map((r) => r.g.updatedAt).join(), relief, shortShelters.size, officialShelters]);

  // Trains glide every frame.
  const movers: Mover[] = show('trains')
    ? routes.flatMap(({ trip, live, route }) => {
        if (!route) return [];
        const at = trainAt(route, live, atMs(hour));
        const late = at.leg === 0 && trip.first.delayMin ? t(`, ${trip.first.delayMin} min late`, `, ${trip.first.delayMin} मिनट लेट`) : '';
        return [
          {
            id: `${trip.id}-train`,
            lat: at.lat,
            lon: at.lon,
            label: at.trainNo,
            color: at.color,
            idle: !at.moving,
            rank: { missed: 0, tight: 1, safe: 2 }[live.level],
            title: at.moving
              ? t(`${at.trainNo} on the way${late}`, `${at.trainNo} रास्ते में${late}`)
              : t(`Waiting for ${at.trainNo}`, `${at.trainNo} का इंतज़ार`),
          },
        ];
      })
    : [];

  // What a given moment looks like, in a line.
  const ahead = (h: number): { tone?: 'go' | 'stop' | 'sodium'; text: string } | null => {
    const worst = show('trains')
      ? stations
          .map((p) => ({ name: p.name, vis: visAt(p.name, h) }))
          .filter((x): x is { name: string; vis: number } => x.vis !== undefined)
          .sort((a, b) => a.vis - b.vis)[0]
      : undefined;
    const cleanest = show('air')
      ? ranked
          .map((r) => ({ g: r.g, pm: pmAt(r, h) }))
          .filter((x): x is { g: Ground; pm: number } => x.pm !== null)
          .sort((a, b) => a.pm - b.pm)[0]
      : undefined;
    const parts: string[] = [];
    let tone: 'go' | 'stop' | 'sodium' | undefined;
    if (worst) {
      const level = fogLevel(worst.vis);
      if (level === 'none') parts.push(t('clear along the route', 'रास्ते भर साफ़'));
      else parts.push(t(`${level} fog at ${worst.name}, ${Math.round(worst.vis)} m`, `${worst.name} पर ${FOG_HI[level]} कोहरा, ${Math.round(worst.vis)} मी`));
      tone = level === 'dense' || level === 'very dense' ? 'stop' : level === 'moderate' ? 'sodium' : 'go';
    }
    if (cleanest) {
      const cat = categorise(cleanest.pm);
      parts.push(
        focus === 'air'
          ? t(`${cleanest.g.name} ${cleanest.pm}, ${cat.toLowerCase()}`, `${cleanest.g.name} ${cleanest.pm}, ${BAND_HI[cat]}`)
          : t(`cleanest air at ${cleanest.g.name}, about ${cleanest.pm}`, `सबसे साफ़ हवा ${cleanest.g.name} पर, लगभग ${cleanest.pm}`),
      );
      if (!tone || tone === 'go') tone = cat === 'Good' || cat === 'Satisfactory' ? 'go' : cat === 'Moderate' || cat === 'Poor' ? 'sodium' : 'stop';
      if (focus === 'air' && wind) {
        const uv = wind(atMs(h))(cleanest.g.lat, cleanest.g.lon);
        const speed = Math.hypot(uv[0], uv[1]);
        parts.push(
          speed < 0.8
            ? t('air nearly still, smog sits', 'हवा लगभग थमी, धुंध टिकी रहेगी')
            : t(`wind ${speed.toFixed(1)} m/s from the ${windFrom(uv)}`, `${windFrom(uv, true)} से ${speed.toFixed(1)} मी/से हवा`),
        );
      }
    }
    return parts.length ? { tone, text: `${slot(h)}: ${parts.join('; ')}` } : null;
  };

  // Flag the hours that matter on the slider track.
  const marks: TrackMark[] = [];
  if (show('trains'))
    for (let h = 0; h <= HOURS; h++) {
      const thick = stations.some((p) => {
        const v = visAt(p.name, h);
        return v !== undefined && v < 200;
      });
      if (thick) marks.push({ at: h, color: SIGNAL.missed, label: `${slot(h)}: ${t('thick fog on the route', 'रास्ते पर घना कोहरा')}` });
    }
  let profile: { at: number; value: number; color: string }[] | undefined;
  if (show('air') && bestAir) {
    const hours = Array.from({ length: HOURS - minHour + 1 }, (_, i) => minHour + i);
    const values = hours.map((h) => ({ h, pm: pmAt(bestAir, h === 0 ? 0.01 : h) }));
    const ahead24 = values.filter((v) => v.h > 0 && v.pm !== null).sort((a, b) => a.pm! - b.pm!)[0];
    if (ahead24) marks.push({ at: ahead24.h, color: SIGNAL.safe, label: `${slot(ahead24.h)}: ${t('cleanest air', 'सबसे साफ़ हवा')}` });
    if (focus === 'air') {
      const top = Math.max(...values.map((v) => v.pm ?? 0), 1);
      profile = values.map((v) => ({
        at: v.h,
        value: (v.pm ?? 0) / top,
        color: v.pm === null ? BAND_COLOR.unknown : BAND_COLOR[categorise(v.pm)],
      }));
    }
  }

  const unread = alerts.filter((a) => !a.read).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const alertTone = (a: Model<'Alert'>): Tone =>
    a.source === 'fog'
      ? ((trips.find((tr) => tr.id === a.refId)?.lastLevel as Tone | undefined) ?? 'missed')
      : a.source === 'air'
        ? (() => {
            const pm = parseJson<GroundAssessment>(grounds.find((g) => g.id === a.refId)?.latest)?.pm25;
            return pm == null ? 'tight' : bandTone(categorise(pm));
          })()
        : 'tight';

  const later = hq !== 0 || focus === 'air' ? ahead(hq) : null;
  const headline: { tone?: 'go' | 'stop' | 'sodium'; text: ReactNode } = later
    ? later
    : topTrip && topTrip.live.level !== 'safe'
      ? { tone: topTrip.live.level === 'missed' ? 'stop' : 'sodium', text: tripVerdict(topTrip.trip, topTrip.live, t).title + `, ${topTrip.trip.first.to}` }
      : air && bestAir
        ? { tone: air.tone === 'safe' ? 'go' : air.tone === 'missed' ? 'stop' : 'sodium', text: `${air.title}, ${bestAir.g.name}` }
        : { text: t('Your winter, on one map.', 'आपकी सर्दी, एक मैप पर।') };

  const hasTime = (show('trains') && stations.length > 0) || (show('air') && ranked.length > 0);
  const chips = [
    ['all', t('All', 'सब'), Layers],
    ['trains', t('Trains', 'ट्रेन'), TrainFront],
    ['air', t('Air', 'हवा'), Wind],
    ['blankets', t('Blankets', 'कंबल'), HandHeart],
  ] as const;

  return (
    <MapSheet
      initial="peek"
      map={(pad) => (
        <MapView
          fill
          fit
          pins={pins}
          lines={lines}
          movers={movers}
          wind={
            wind && focus === 'air'
              ? {
                  field: wind,
                  getTime: () => timeRef.current,
                  colorAt: (ms) => {
                    const at = smog(ms);
                    return (lat, lon) => {
                      const pm = at(lat, lon);
                      return pm === null ? '#0f2140' : BAND_COLOR[categorise(pm)];
                    };
                  },
                }
              : null
          }
          padBottom={pad + (hasTime ? 110 : 20)}
          padTop={focus === 'air' ? 175 : 140}
          zoom={6}
          center={[27.5, 79]}
        />
      )}
      floor={
        hasTime && (
          <TimeSlider
            start={start}
            value={hour}
            onChange={setHour}
            playing={playing}
            setPlaying={setPlaying}
            min={minHour}
            max={HOURS}
            marks={marks}
            profile={profile}
          />
        )
      }
      overlay={
        <div className="space-y-2">
          <Headline tone={headline.tone}>{headline.text}</Headline>
          <div className="chip-row pointer-events-auto flex gap-1.5 overflow-x-auto pb-1 pr-6" role="radiogroup" aria-label={t('Show on the map', 'मैप पर दिखाएँ')}>
            {chips.map(([k, label, Icon]) => (
              <Chip
                key={k}
                active={focus === k}
                role="radio"
                aria-checked={focus === k}
                onClick={() => setFocus(focus === k ? 'all' : k)}
              >
                <Icon size={14} /> {label}
              </Chip>
            ))}
          </div>
          {focus === 'air' && (
            <p className="pointer-events-auto w-fit rounded-full bg-card/90 px-3 py-1 text-xs text-muted shadow-sm backdrop-blur">
              {wind
                ? t('Streaks show the wind, coloured by PM2.5 where they pass', 'लकीरें हवा दिखाती हैं, रंग उस जगह का PM2.5')
                : t('Loading the wind…', 'हवा का डेटा आ रहा है…')}
            </p>
          )}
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

      {status === 'offline' && (
        <div className="mt-4">
          <OfflineNote what="journeys, grounds and alerts" onRetry={retry} savedAt={savedAt} />
        </div>
      )}
      <div className="mt-4 divide-y divide-line rounded-2xl border border-line bg-card">
        <Row
          Icon={TrainFront}
          tab="fog"
          goTo={goTo}
          tone={topTrip?.live.level ?? 'neutral'}
          title={topTrip ? tripVerdict(topTrip.trip, topTrip.live, t).title : status !== 'ready' ? notYet : t('No journeys yet', 'अभी कोई यात्रा नहीं')}
          sub={topTrip ? tripVerdict(topTrip.trip, topTrip.live, t).sub : status === 'ready' ? t('Add the two trains you are taking', 'अपनी दोनों ट्रेनें जोड़ें') : ''}
        />
        <Row
          Icon={Wind}
          tab="air"
          goTo={goTo}
          tone={air?.tone ?? 'neutral'}
          title={air?.title ?? (status !== 'ready' ? notYet : t('No grounds yet', 'अभी कोई ग्राउंड नहीं'))}
          sub={air && bestAir ? `${bestAir.g.name}. ${air.sub}` : status === 'ready' ? t('Add the places you play', 'जहाँ खेलते हैं वो जगह जोड़ें') : ''}
        />
        <Row
          Icon={HandHeart}
          tab="relief"
          goTo={goTo}
          tone={relief.needs.length === 0 ? 'neutral' : shortShelters.size ? 'tight' : 'safe'}
          title={
            status !== 'ready' && relief.needs.length === 0
              ? notYet
              : relief.needs.length === 0
              ? t('No requests yet', 'अभी कोई माँग नहीं')
              : shortShelters.size
                ? t(`${shortShelters.size} shelter${shortShelters.size > 1 ? 's' : ''} still short`, `${shortShelters.size} रैन बसेरों में अभी कमी`)
                : t('Every shelter covered', 'हर रैन बसेरे का इंतज़ाम')
          }
          sub={status !== 'ready' && !waiting ? '' : waiting ? t(`${waiting} items waiting at collection points`, `संग्रह केंद्रों पर ${waiting} चीज़ें रखी हैं`) : t('Nothing waiting at collection points yet', 'संग्रह केंद्रों पर अभी कुछ नहीं')}
        />
      </div>

      {status !== 'loading' && <AskSnowbear facts={facts} suggestions={suggestions} />}

      <section className="mt-7">
        <div className="mb-3 flex items-baseline justify-between gap-3">
          <h2 className="text-lg font-semibold">{t('Alerts', 'सूचनाएँ')}</h2>
          {unread.length >= 3 && (
            <button
              type="button"
              className="text-sm font-medium text-muted underline-offset-4 hover:text-ink hover:underline"
              onClick={() => unread.forEach((a) => client.models.Alert.update({ id: a.id, read: true }))}
            >
              {t('Clear all', 'सब हटाएँ')}
            </button>
          )}
        </div>
        {unread.length === 0 ? (
          <p className="text-sm text-muted">{status === 'ready' ? t('Nothing needs you right now.', 'अभी आपके लिए कुछ ज़रूरी नहीं।') : notYet}</p>
        ) : (
          <ul className="space-y-2">
            {unread.map((a) => (
              <li key={a.id} className="flex items-start gap-3 rounded-2xl border border-line bg-card p-4">
                <span className="mt-1.5">
                  <Signal tone={alertTone(a)} size={9} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{a.title}</p>
                  <p className="text-sm">{a.body}</p>
                  <p className="mt-1 text-xs text-muted">{raisedAt(t, a.createdAt)}</p>
                </div>
                <button className="rounded-lg p-1 text-muted hover:text-ink"  aria-label={t('Dismiss', 'हटाएँ')} onClick={() => client.models.Alert.update({ id: a.id, read: true })}>
                  <X size={16} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <BehindSnowbear />
    </MapSheet>
  );
}

/** When an alert was raised: the clock time, the day if it wasn't today, and how long ago while it's fresh. */
function raisedAt(t: (en: string, hi: string) => string, iso: string) {
  const at = new Date(iso);
  const clock = at.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase();
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000);
  const day = days === 0 ? '' : days === 1 ? t('Yesterday ', 'कल ') : `${at.toLocaleDateString('en-IN', { weekday: 'short' })} `;
  const min = Math.round((Date.now() - at.getTime()) / 60_000);
  return day + clock + (min < 60 ? `, ${agoT(t, iso)}` : '');
}

function Row({ Icon, tab, goTo, tone, title, sub }: { Icon: LucideIcon; tab: TabId; goTo: PageProps['goTo']; tone: Tone; title: string; sub: string }) {
  return (
    <button onClick={() => goTo(tab)} className="flex w-full items-center gap-3.5 p-4 text-left hover:bg-paper/60">
      <Icon size={20} className="shrink-0 text-muted" />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2">
          <Signal tone={tone} size={8} />
          <span className="board truncate text-xl">{title}</span>
        </p>
        <p className="mt-1 truncate text-sm text-muted">{sub}</p>
      </div>
      <ChevronRight size={18} className="shrink-0 text-muted" />
    </button>
  );
}

/** Reads the day out loud, in English or Hindi, in Amazon Polly's voice. */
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
  const { speak, playing, loading } = useSpeech();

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
      if (!x.second) {
        const v = tripVerdict(x, live, (_en, hi) => hi);
        parts.push(`${x.first.trainNo}: ${v.title}। ${v.sub}।`);
      } else if (live.level === 'missed') {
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

  const lang = ui === 'hi' ? 'hi' : 'en';
  const say = () => void speak('day', lang === 'hi' ? hindi() : english(), lang);
  const speaking = playing === 'day' || loading === 'day';

  return (
    <button
      onClick={say}
      className={cx(
        'inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-sm',
        speaking ? 'border-ink bg-ink text-paper' : 'border-line bg-card text-ink hover:border-fog',
      )}
      aria-label={speaking ? t('Stop reading the day out', 'पढ़ना रोकें') : t('Listen to the day read out', 'आज का हाल सुनें')}
    >
      {loading === 'day' ? <Loader2 size={15} className="animate-spin" /> : speaking ? <VolumeX size={15} /> : <Volume2 size={15} />}
      {speaking ? t('Stop', 'रोकें') : t('Listen', 'सुनें')}
    </button>
  );
}
