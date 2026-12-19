import { useRiders } from '../fog/riders';
import { OfflineNote, save, saved, useLive, type LiveStatus } from '../../lib/live';
import { useOfficialShelters } from '../relief/data';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { HandHeart, Layers, TrainFront, Wind, X } from 'lucide-react';
import { assessConnection } from '../../../shared/fog';
import { categorise } from '../../../shared/air';
import { fogLevel, correctedSeries, valueAtSmooth, type AirForecast, type HourValue } from '../../../shared/forecast';
import { rankGrounds, type GroundAssessment } from '../../../shared/air';
import { remainingNeed, type ItemKind } from '../../../shared/relief';
import { finalStop, toInput, tripFog } from '../fog/tripInput';
import { FOG_COLOR, tripVerdict } from '../fog/FogPage';
import { BAND_COLOR, airVerdict, bandTone, istClock, playableNow } from '../air/bands';
import { client, currentUserId, parseJson, type Model } from '../../lib/amplify';
import { usePlaces } from '../../lib/geo';
import { useRailPaths } from '../../lib/rail';
import { Headline, useIsDesktop } from '../../lib/layout';
import { MapView, type Line, type Mover, type Pin } from '../../lib/MapView';
import { airField, useAirSpan, useWind, windFrom } from '../../lib/airflow';
import { trainAt, tripRoute } from '../fog/tripRoute';
import { HOURS, TimeSlider, slotLabel, type TrackMark } from '../../lib/TimeSlider';
import { useVisibility } from '../../lib/visibility';
import type { PageProps } from '../../lib/nav';
import { Chip, SIGNAL, Signal, cx, type Tone } from '../../lib/ui';
import { isNight } from '../../../shared/sun';
import { BAND_HI, FOG_HI, agoT, useLang } from '../../lib/i18n';
import { BehindSnowbear } from './Behind';
import { DepartureBoard } from './Board';
import { KIND_LABEL } from '../relief/data';
import { boardRows, boardSummary, type BoardRow, type BoardTrip } from '../../../shared/board';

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
  const { alerts, trips, grounds, relief, status, retry, savedAt, shared } = useWinter();
  const { lang, t } = useLang();
  const desktop = useIsDesktop();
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
  // The map goes dark between Delhi's sunset and sunrise as you move through the day.
  const night = isNight(atMs(hq), 28.61, 77.21);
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

  // The board: everything with a time on it, in the order it comes.
  const [me, setMe] = useState<string | null>(null);
  useEffect(() => {
    currentUserId().then(setMe, () => setMe(null));
  }, []);
  const boardNow = Math.floor(Date.now() / 60_000) * 60_000;
  const dayClock = (ms: number) => {
    const days = Math.round((new Date(ms).setHours(0, 0, 0, 0) - new Date(boardNow).setHours(0, 0, 0, 0)) / 86_400_000);
    return istClock(new Date(ms).toISOString()) + (days === 1 ? ' tomorrow' : '');
  };
  const MIN = 60_000;
  const boardTrips: BoardTrip[] = journeys.map(({ trip, live }) => ({
    id: trip.id,
    first: {
      trainNo: trip.first.trainNo,
      from: trip.first.from,
      to: trip.first.to,
      dep: Date.parse(trip.first.scheduledDep),
      // The likely arrival, as Fog Watch shows it: the reported delay plus what fog ahead adds.
      arr: Date.parse(trip.first.scheduledArr) + Math.round(live.arrival.p50) * MIN,
      delayMin: Math.round(live.arrival.p50),
      reportedMin: trip.first.delayMin ?? undefined,
    },
    second: trip.second
      ? {
          trainNo: trip.second.trainNo,
          from: trip.first.to,
          to: trip.second.to,
          dep: Date.parse(trip.second.scheduledDep) + (trip.second.delayMin ?? 0) * MIN,
          arr: Date.parse(trip.second.scheduledArr) + (trip.second.delayMin ?? 0) * MIN,
        }
      : undefined,
    level: live.level,
    makeChance: live.makeChance,
    lateMin: live.lateMin,
    planB: live.nextOption
      ? { trainNo: live.nextOption.trainNo, dep: Date.parse(live.nextOption.scheduledDep) + (live.nextOption.delayMin ?? 0) * MIN, makeChance: live.nextOption.makeChance }
      : undefined,
  }));
  const kindLabel = (kind: ItemKind, n: number) => (kind === 'other' ? (n === 1 ? 'item' : 'items') : n === 1 ? KIND_LABEL[kind].toLowerCase().replace(/s$/, '') : KIND_LABEL[kind].toLowerCase());
  const rows: BoardRow[] = boardRows({
    now: boardNow,
    clock: dayClock,
    trips: boardTrips,
    fog: stations.map((p) => ({ station: p.name, hours: (visibility[p.name] ?? []).map((h) => ({ at: Date.parse(h.at), vis: h.value })) })),
    grounds: ranked.map((r) => {
      const w = r.forecast?.windows[0];
      const pm = r.assessment.pm25;
      return {
        id: r.g.id,
        name: r.g.name,
        pm25Now: pm,
        verdict: airVerdict(r.assessment, r.forecast),
        playNow: playableNow(r.assessment),
        window: w && pm !== null && w.pm25 < pm * 0.8 ? { start: Date.parse(w.start), end: Date.parse(w.end), pm25: w.pm25, chanceClean: w.chanceClean } : undefined,
      };
    }),
    pickups: relief.bundles
      .filter((b) => b.status === 'CLAIMED' && !!me && b.claimedBy === me && b.claimedAt)
      .map((b) => ({
        id: b.id,
        what: `${b.quantity} ${kindLabel(b.kind as ItemKind, b.quantity)}`,
        where: relief.points.find((p) => p.id === b.pointId)?.name ?? 'A collection point',
        claimedAt: b.claimedAt!,
      })),
    shelters: relief.needs.length ? { short: shortShelters.size, waiting } : null,
  });
  const summary = boardSummary(rows, dayClock, boardNow);
  const pick = (r: BoardRow) => {
    setPlaying(false);
    setFocus(r.tab === 'fog' ? 'trains' : r.tab === 'air' ? 'air' : 'blankets');
    setHour(Math.max(0, Math.min(HOURS, (r.at - start) / 3_600_000)));
  };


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
    ['blankets', t('Blankets', 'कंबल'), HandHeart],
    ['air', t('Air', 'हवा'), Wind],
    ['trains', t('Trains', 'ट्रेन'), TrainFront],
  ] as const;

  // Like a flight screen: a short, quiet map of the day's routes, with the board rising over it.
  const noteShown = (focus === 'trains' && stations.length > 0) || focus === 'air';
  const padTop = desktop ? (noteShown ? 112 : 76) : noteShown ? 150 : 118;
  return (
    <div className="relative">
      <div className="relative z-0 h-[56vh] min-h-[360px] max-h-[560px] w-full lg:h-[52vh]">
        <div className="absolute inset-0">
        <MapView
          fill
          fit
          wheel={false}
          tiles="quiet"
          dark={night}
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
          fog={show('trains') && stations.length ? { spots: stations, series: visibility, getTime: () => timeRef.current } : null}
          padBottom={hasTime ? 140 : 50}
          padTop={padTop}
          zoom={6}
          center={[27.5, 79]}
        />
        </div>
        <div className={cx('today-fade pointer-events-none absolute inset-x-0 bottom-0 z-[750] h-20', night && 'is-night')} aria-hidden />
        <div className="pointer-events-none absolute inset-x-0 top-0 z-[900] flex flex-col gap-2 p-3 lg:flex-row lg:items-start lg:justify-between lg:p-5">
          <div className="min-w-0 space-y-2 lg:flex-1">
            <Headline tone={headline.tone}>{headline.text}</Headline>
            {focus === 'trains' && stations.length > 0 && (
              <p className="pointer-events-auto w-fit rounded-full bg-card/90 px-3 py-1 text-xs text-muted shadow-sm backdrop-blur">
                {t('Grey haze: the fog forecast at each station', 'धूसर धुंध: हर स्टेशन पर कोहरे का पूर्वानुमान')}
              </p>
            )}
            {focus === 'air' && (
              <p className="pointer-events-auto w-fit rounded-full bg-card/90 px-3 py-1 text-xs text-muted shadow-sm backdrop-blur">
                {wind
                  ? t('Streaks show the wind, coloured by PM2.5 where they pass', 'लकीरें हवा दिखाती हैं, रंग उस जगह का PM2.5')
                  : t('Loading the wind…', 'हवा का डेटा आ रहा है…')}
              </p>
            )}
          </div>
          <div className="chip-row pointer-events-auto flex shrink-0 gap-1.5 overflow-x-auto pb-1 pr-6 lg:pr-0" role="radiogroup" aria-label={t('Show on the map', 'मैप पर दिखाएँ')}>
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
        </div>
        {hasTime && (
          <div className="absolute inset-x-3 bottom-9 z-[900] mx-auto max-w-[880px] lg:inset-x-6 lg:bottom-12">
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
          </div>
        )}
      </div>

      <div className="relative z-10 mx-auto -mt-6 w-full max-w-[880px] px-3 pb-12 lg:-mt-8 lg:px-6">
        {status === 'offline' && (
          <div className="mb-3">
            <OfflineNote what="journeys, grounds and alerts" onRetry={retry} savedAt={savedAt} />
          </div>
        )}
        <DepartureBoard
          title={t('Today', 'आज')}
          summary={summary}
          rows={rows}
          start={start}
          mapAt={atMs(hour)}
          loading={status === 'loading'}
          goTo={goTo}
          onPick={pick}
        />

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
      </div>
    </div>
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
