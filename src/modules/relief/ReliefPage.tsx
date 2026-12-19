import { Loading, OfflineNote, type LiveStatus } from '../../lib/live';
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { AlertTriangle, ArrowLeft, BedDouble, CheckCircle2, ChevronRight, Clock, Copy, HandHeart, LocateFixed, MapPin, Megaphone, MessageCircle, Navigation, Package, Phone, QrCode, Search, Share2, Truck, Undo2 } from 'lucide-react';
import { haversineKm } from '../../../shared/air';
import { CLAIM_HOLD_H, checkPickup, heldUntil, rankNeeds, remainingNeed, rerouteOptions, suggestPickups, type Bundle as PlainBundle, type ItemKind, type Need as PlainNeed } from '../../../shared/relief';
import { client, currentUserId, errorText } from '../../lib/amplify';
import { Headline, MapSheet } from '../../lib/layout';
import { MapView, type Line, type Pin, type Ring } from '../../lib/MapView';
import type { PageProps } from '../../lib/nav';
import { Button, Chip, Empty, ErrorNote, Field, Input, SIGNAL, cx } from '../../lib/ui';
import { useRoads, useTonightLows, type Cold, type Road } from './extras';
import { Poster } from './Poster';
import { hoursText, isDriveHours, openState, type DriveHours } from '../../../shared/drives';
import { shareCard } from '../../lib/shareCard';
import {
  KIND_LABEL,
  WHO_LABEL,
  directionsTo,
  bedsTonight,
  lastCount,
  nightLabel,
  STALE_NIGHTS,
  plural,
  tel,
  typeLabel,
  useHere,
  useOfficialShelters,
  useReliefData,
  whoFor,
  bedTags,
  SIZE_LABEL,
  type BedTag,
  type Size,
  type AnyShelter,
  type Bundle,
  type Need,
  type Point,
} from './data';
import { ColdPill, KindPicker, Pill, PlaceRow, Quantity, ShelterDetail, Steps, chanceText, km } from './parts';

type Mode = 'home' | 'give' | 'deliver' | 'bed' | 'ask' | 'point';
type Ask = { id: string; shelterId: string; kind: ItemKind; left: number; size?: Size | null };

const HELPLINE = '14461';

export function ReliefPage(_: PageProps) {
  const data = useReliefData();
  const { points, needs, bundles, reload } = data;
  const official = useOfficialShelters();
  const { here, state: hereState, ask: askHere } = useHere();
  const [me, setMe] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>('home');
  const [selected, setSelected] = useState<string | null>(null);
  const [picked, setPicked] = useState<{ lat: number; lon: number } | null>(null);
  const [posterFor, setPosterFor] = useState<Point | null>(null);
  // The give and ask flows choose a place from the map as well as from lists.
  const [mapChoice, setMapChoice] = useState<string | null>(null);
  const [giveStep, setGiveStep] = useState(1);
  // A request tapped on the home card: Give opens on that shelter, kind and count.
  const [givePreset, setGivePreset] = useState<{ kind: ItemKind; qty: number } | null>(null);

  useEffect(() => {
    currentUserId().then(setMe);
  }, []);

  const shelters: AnyShelter[] = useMemo(
    () => [
      ...(official?.shelters ?? []).map((o) => ({ id: o.id, name: o.name, lat: o.lat, lon: o.lon, official: o })),
      ...data.shelters.map((s) => ({ id: s.id, name: s.name, lat: s.lat, lon: s.lon, own: s })),
    ],
    [official, data.shelters],
  );
  const shelterById = useMemo(() => new Map(shelters.map((s) => [s.id, s])), [shelters]);
  const pointById = useMemo(() => new Map(points.map((p) => [p.id, p])), [points]);

  const plainBundles: PlainBundle[] = useMemo(
    () => bundles.map((b) => ({ id: b.id, pointId: b.pointId, kind: b.kind as ItemKind, quantity: b.quantity, status: b.status ?? 'AVAILABLE', needId: b.needId, claimedFor: b.claimedFor })),
    [bundles],
  );
  const plainNeeds: PlainNeed[] = useMemo(
    () => needs.map((n) => ({ id: n.id, shelterId: n.shelterId, kind: n.kind as ItemKind, quantity: n.quantity, fulfilled: n.fulfilled ?? 0, createdAt: n.createdAt })),
    [needs],
  );
  const openAsks: Ask[] = useMemo(
    () =>
      plainNeeds
        .map((n) => ({ id: n.id, shelterId: n.shelterId, kind: n.kind, left: remainingNeed(n, plainBundles), size: (needs.find((x) => x.id === n.id)?.size ?? null) as Size | null }))
        .filter((a) => a.left > 0 && shelterById.has(a.shelterId)),
    [plainNeeds, plainBundles, shelterById, needs],
  );
  const asksAt = (id: string) => openAsks.filter((a) => a.shelterId === id);
  const asking = useMemo(() => new Set(openAsks.map((a) => a.shelterId)), [openAsks]);
  const mine = bundles.filter((b) => b.status === 'CLAIMED' && b.claimedBy === me);
  const changed = mine.filter((b) => checkPickup(plainBundles.find((p) => p.id === b.id)!, plainNeeds, plainBundles).state !== 'open').length;
  const isMine = (owner?: string | null) => !!me && !!owner && (owner === me || owner.startsWith(`${me}::`));
  // Your winter so far: loads you carried, and clothes you handed in at a shelter yourself.
  const tally = useMemo(() => {
    const done = bundles.filter((b) => b.status === 'DELIVERED' && (b.claimedBy ? b.claimedBy === me : isMine(b.owner) && shelterById.has(b.pointId)));
    const shelterOf = (b: Bundle) => (b.claimedBy ? needs.find((n) => n.id === b.needId)?.shelterId : b.pointId) ?? b.id;
    const night = (b: Bundle) => new Date(Date.parse(b.updatedAt ?? b.createdAt) + 5.5 * 3_600_000 - 12 * 3_600_000).toISOString().slice(0, 10);
    return { items: done.reduce((n, b) => n + b.quantity, 0), shelters: new Set(done.map(shelterOf)).size, nights: new Set(done.map(night)).size };
  }, [bundles, me, needs, shelterById]); // eslint-disable-line react-hooks/exhaustive-deps
  const dist = (p: { lat: number; lon: number }) => haversineKm(here, p);

  const nearest = useMemo(() => [...shelters].sort((a, b) => haversineKm(here, a) - haversineKm(here, b)), [shelters, here]);
  // Tonight's low for the shelters that matter now: the asking ones, the chosen one, the nearest few.
  const chosen = selected ?? mapChoice;
  const watch = useMemo(() => {
    const ids = new Set([...asking, ...(chosen ? [chosen] : []), ...nearest.slice(0, 8).map((s) => s.id)]);
    return [...ids]
      .map((id) => shelterById.get(id))
      .filter((s): s is AnyShelter => !!s)
      .slice(0, 40);
  }, [asking, chosen, nearest, shelterById]);
  const lows = useTonightLows(watch);
  const lowById = useMemo(() => Object.fromEntries(Object.entries(lows).map(([id, c]) => [id, c.low])), [lows]);
  // Pickups planned together, weighing tonight's cold and how long each request has waited.
  const suggestions = useMemo(() => suggestPickups(plainBundles, plainNeeds, points, shelters, { lows: lowById }), [plainBundles, plainNeeds, points, shelters, lowById]);
  const urgency = useMemo(() => new Map(rankNeeds(plainNeeds, plainBundles, lowById).map((u, i) => [u.needId, { ...u, rank: i }])), [plainNeeds, plainBundles, lowById]);

  const act = async (fn: () => Promise<{ errors?: unknown }>) => {
    const { errors } = await fn();
    setError(errors ? errorText(errors) : null);
    await reload();
    return !errors;
  };
  const claim = (id: string, needId?: string, claimedFor?: number) => act(() => client.mutations.claimBundle({ bundleId: id, needId, claimedFor }));
  const release = (id: string, delivered = false, slip?: string) => act(() => client.mutations.releaseBundle({ bundleId: id, delivered, slip: slip?.trim() || null }));
  const hold = (id: string) => act(() => client.mutations.holdBundle({ bundleId: id }));
  const retarget = (id: string, needId: string, claimedFor?: number) => act(() => client.mutations.retargetBundle({ bundleId: id, needId, claimedFor }));

  const giveTo = (a: Ask) => {
    go('give');
    setMapChoice(a.shelterId);
    setGivePreset({ kind: a.kind, qty: a.left });
  };
  const go = (m: Mode) => {
    setMode(m);
    setSelected(null);
    setMapChoice(null);
    setGivePreset(null);
    setPicked(m === 'point' ? { lat: here.lat, lon: here.lon } : null);
    setError(null);
  };

  // Routes: from you to the chosen place, and the pickups when delivering.
  const chosenPlace = chosen ? (shelterById.get(chosen) ?? pointById.get(chosen)) : undefined;
  const pickupPair = (b: Bundle | undefined, needId?: string | null) => {
    const need = needs.find((n) => n.id === needId);
    const a = b && pointById.get(b.pointId);
    const z = need && shelterById.get(need.shelterId);
    return a && z ? { from: a, to: z } : null;
  };
  const pairs = [
    ...(chosenPlace && mode !== 'deliver' && mode !== 'ask' ? [{ id: `you-${chosen}`, from: here, to: chosenPlace }] : []),
    ...(mode === 'deliver'
      ? [
          ...mine.flatMap((b) => {
            const p = pickupPair(b, b.needId);
            return p ? [{ id: `m-${b.id}`, ...p }] : [];
          }),
          ...suggestions.slice(0, 8).flatMap((s) => {
            const p = pickupPair(
              bundles.find((x) => x.id === s.bundleId),
              s.needId,
            );
            return p ? [{ id: `s-${s.bundleId}`, ...p }] : [];
          }),
        ]
      : []),
  ];
  const routes = useRoads(pairs);

  function pickOnMap(id: string) {
    if (mode === 'give' || mode === 'ask') return setMapChoice(id);
    if (mode === 'point') return;
    setSelected(id);
  }

  // ---------- the map ----------
  const bedMode = mode === 'bed';
  const pins: Pin[] = [
    ...shelters.map((s) => {
      const o = s.official;
      const odds = o && bedMode ? bedsTonight(o, lows[s.id]?.low) : null;
      const free = odds?.free ?? null;
      const color = bedMode
        ? !odds
          ? SIGNAL.neutral
          : odds.chance >= 0.8
            ? SIGNAL.safe
            : odds.chance >= 0.4
              ? SIGNAL.tight
              : SIGNAL.missed
        : asking.has(s.id)
          ? SIGNAL.missed
          : '#2a6fd3';
      return {
        id: s.id,
        lat: s.lat,
        lon: s.lon,
        label: `${s.name}${asking.has(s.id) && !bedMode ? ': asking for clothes' : bedMode && odds ? `: ${chanceText(odds.chance)} chance of a bed, about ${free} free` : ''}`,
        color,
        radius: asking.has(s.id) && !bedMode ? 7 : o?.type === 'TENT' ? 4.5 : 6,
        glow: asking.has(s.id) && !bedMode,
        selected: s.id === chosen,
        onClick: () => pickOnMap(s.id),
        // Over 300 shelters pile up over central Delhi: merge neighbours until zoomed in.
        group: true,
        rank: !odds ? 3 : odds.chance >= 0.8 ? 0 : odds.chance >= 0.4 ? 1 : 2,
      };
    }),
    ...(bedMode
      ? []
      : points.map((p) => ({ id: p.id, lat: p.lat, lon: p.lon, label: `${p.name}: collection drive`, color: '#0f2140', radius: 7, selected: p.id === chosen, onClick: () => pickOnMap(p.id) }))),
    ...(here.real ? [{ id: 'you', lat: here.lat, lon: here.lon, label: 'You are here', color: '#7cc0ff', radius: 7, glow: true }] : []),
  ];
  const lines: Line[] = pairs.map((p) => {
    const pickup = p.id.startsWith('s-');
    return {
      id: p.id,
      points: routes[p.id]?.points ?? ([[p.from.lat, p.from.lon], [p.to.lat, p.to.lon]] as [number, number][]),
      color: pickup ? SIGNAL.tight : '#1b4fa3',
      dashed: pickup || !routes[p.id],
      flow: !pickup,
      weight: pickup ? 3 : 4,
    };
  });

  // A warm glow under each shelter asking for clothes, wider the more it still needs.
  const field = bedMode
    ? null
    : {
        halos: [...asking].flatMap((id) => {
          const s = shelterById.get(id);
          const left = asksAt(id).reduce((n, a) => n + a.left, 0);
          return s ? [{ lat: s.lat, lon: s.lon, km: Math.min(2.4, 0.7 + Math.sqrt(left) * 0.2), color: '#f0703c', strength: 0.5 }] : [];
        }),
      };
  // Finding a bed: the reach the list calls near.
  const rings: Ring[] = bedMode ? [{ id: 'near', lat: here.lat, lon: here.lon, km: NEAR_KM, color: '#1b4fa3', label: `${NEAR_KM} km from ${here.real ? 'you' : 'Connaught Place'}` }] : [];

  const focus: [number, number] | null = chosenPlace ? [chosenPlace.lat, chosenPlace.lon] : null;
  const placing = mode === 'point';

  const headline =
    mode === 'point'
      ? 'Drag the pin to the exact spot, or tap the map.'
      : mode === 'give' && !mapChoice && giveStep === 2
        ? 'Tap a shelter on the map, or pick one from the list.'
        : mode === 'ask' && !mapChoice
          ? 'Tap the shelter on the map, or search for it.'
          : bedMode
            ? 'Green: a bed is very likely tonight. Amber: maybe. Red: probably full.'
            : official
              ? `${shelters.length} night shelters, ${asking.size} asking for clothes`
              : 'Loading the night shelters…';

  const ctx: Ctx = {
    here,
    hereState,
    askHere,
    shelters,
    nearest,
    shelterById,
    pointById,
    points,
    asksAt,
    openAsks,
    status: data.status,
    savedAt: data.savedAt,
    retry: data.reload,
    lows,
    routes,
    dist,
    act,
    claim,
    release,
    hold,
    isMine,
    setPosterFor,
    helpline: official?.helpline,
    updated: official?.reportUpdated ?? null,
    dates: official?.dates,
    plainNeeds,
    plainBundles,
    urgency,
    retarget,
  };

  const detail = selected ? shelterById.get(selected) : undefined;
  const detailPoint = selected ? pointById.get(selected) : undefined;

  return (
    <MapSheet
      map={(pad) => <MapView fill fit={!placing && !focus} focus={focus} pins={pins} lines={lines} picked={picked} onPick={placing ? setPicked : undefined} padBottom={pad} field={field} rings={rings} />}
      overlay={<Headline tone={mode === 'home' && asking.size ? 'stop' : undefined}>{headline}</Headline>}
    >
      <ErrorNote message={error} />
      <div key={`${mode}-${selected ?? ''}`} className="page-in">
        {detail ? (
          <ShelterDetail
            shelter={detail}
            asks={asksAt(detail.id)}
            cold={lows[detail.id]}
            road={routes[`you-${detail.id}`]}
            here={here}
            distance={dist(detail)}
            helpline={detail.official ? (official?.helpline.tollFree ?? HELPLINE) : undefined}
            updated={official?.reportUpdated}
            dates={official?.dates}
            onBack={() => setSelected(null)}
            actions={
              <Button
                onClick={() => {
                  const a = asksAt(detail.id)[0];
                  setMode('give');
                  setSelected(null);
                  setMapChoice(detail.id);
                  setGivePreset(a ? { kind: a.kind, qty: a.left } : null);
                }}
              >
                <HandHeart size={16} /> Give here
              </Button>
            }
          />
        ) : detailPoint ? (
          <PointDetail point={detailPoint} ctx={ctx} onBack={() => setSelected(null)} />
        ) : mode === 'give' ? (
          <GiveFlow ctx={ctx} choice={mapChoice} setChoice={setMapChoice} onStep={setGiveStep} onDone={() => go('home')} preset={givePreset} />
        ) : mode === 'deliver' ? (
          <DeliverFlow ctx={ctx} suggestions={suggestions} mine={mine} needs={needs} bundles={bundles} onBack={() => go('home')} />
        ) : mode === 'bed' ? (
          <BedFlow ctx={ctx} onPick={setSelected} onBack={() => go('home')} />
        ) : mode === 'ask' ? (
          <AskFlow ctx={ctx} choice={mapChoice} setChoice={setMapChoice} onDone={() => go('home')} />
        ) : mode === 'point' ? (
          <PointFlow ctx={ctx} picked={picked} setPicked={setPicked} onDone={() => go('home')} />
        ) : (
          <Home ctx={ctx} go={go} giveTo={giveTo} onPick={setSelected} mine={mine} changed={changed} tally={tally} />
        )}
      </div>

      {posterFor && (
        <Poster
          point={posterFor}
          needs={openAsks.slice(0, 5).map((a) => `${plural(a.left, a.kind)} for ${shelterById.get(a.shelterId)?.name ?? 'a shelter'}`)}
          onClose={() => setPosterFor(null)}
        />
      )}
    </MapSheet>
  );
}

interface Ctx {
  here: { lat: number; lon: number; real: boolean };
  hereState: 'idle' | 'asking' | 'found' | 'denied';
  askHere: () => void;
  shelters: AnyShelter[];
  nearest: AnyShelter[];
  shelterById: Map<string, AnyShelter>;
  pointById: Map<string, Point>;
  points: Point[];
  asksAt: (id: string) => Ask[];
  openAsks: Ask[];
  status: LiveStatus;
  savedAt: string | null;
  retry: () => Promise<void>;
  lows: Record<string, Cold>;
  routes: Record<string, Road>;
  dist: (p: { lat: number; lon: number }) => number;
  act: (fn: () => Promise<{ errors?: unknown }>) => Promise<boolean>;
  claim: (id: string, needId?: string, claimedFor?: number) => Promise<boolean>;
  release: (id: string, delivered?: boolean, slip?: string) => Promise<boolean>;
  hold: (id: string) => Promise<boolean>;
  isMine: (owner?: string | null) => boolean;
  setPosterFor: (p: Point) => void;
  helpline?: { tollFree: string; whatsapp: string; controlRoom: string[] };
  updated: string | null;
  dates?: string[];
  plainNeeds: PlainNeed[];
  plainBundles: PlainBundle[];
  urgency: Map<string, { perItem: number; waitedH: number; rank: number }>;
  retarget: (id: string, needId: string, claimedFor?: number) => Promise<boolean>;
}

/** Where distances are measured from, with a button to use your location. */
function WhereFrom({ ctx }: { ctx: Ctx }) {
  if (ctx.here.real)
    return (
      <p className="flex items-center gap-1.5 text-sm text-muted">
        <LocateFixed size={14} className="text-ice" /> Nearest to you first
      </p>
    );
  return (
    <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted">
      Distances are from Connaught Place.
      <button type="button" onClick={ctx.askHere} className="inline-flex items-center gap-1 font-medium text-ice-deep hover:underline">
        <LocateFixed size={14} /> {ctx.hereState === 'asking' ? 'Finding you…' : ctx.hereState === 'denied' ? 'Location is blocked' : 'Use my location'}
      </button>
    </p>
  );
}

function HelplineBar({ ctx, light = false }: { ctx: Ctx; light?: boolean }) {
  const h = ctx.helpline;
  return (
    <div className={cx('flex items-start gap-3 rounded-2xl p-3.5', light ? 'border border-white bg-white/70 text-ink' : 'bg-ink text-paper')}>
      <Phone size={18} className={cx('mt-0.5 shrink-0', light ? 'text-ice' : 'text-sodium')} />
      <div className="min-w-0 text-sm">
        <p>
          <b>Someone sleeping out in the cold?</b> Call the government shelter helpline and a rescue team takes them to a shelter.
        </p>
        <p className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
          <a href={tel(h?.tollFree ?? HELPLINE)} className={cx('font-semibold underline underline-offset-2', light ? 'text-ink' : 'text-white')}>
            Call {h?.tollFree ?? HELPLINE}, free, day and night
          </a>
        </p>
        {h?.whatsapp && <ReportCold whatsapp={h.whatsapp} light={light} />}
        <p className={cx('mt-2 text-xs', light ? 'text-muted' : 'text-white/75')}>
          DUSIB's Rain Basera app takes a photo and the place too: give a missed call to{' '}
          <a href={tel(RAIN_BASERA_MISSED_CALL)} className="font-semibold underline underline-offset-2">
            {RAIN_BASERA_MISSED_CALL}
          </a>{' '}
          and it texts you the link.
        </p>
      </div>
    </div>
  );
}

/** DUSIB sends the app's link by text to anyone who gives this number a missed call. */
const RAIN_BASERA_MISSED_CALL = '8826400500';

/**
 * One tap opens WhatsApp to DUSIB's rescue line with where you are filled in.
 * Nothing is sent until you press send in WhatsApp.
 */
function ReportCold({ whatsapp, light }: { whatsapp: string; light: boolean }) {
  const [state, setState] = useState<'idle' | 'locating'>('idle');
  const open = (where: string) => {
    const text = `Someone is sleeping out in the cold and needs a night shelter. ${where} Please send a rescue team.`;
    window.location.href = `https://wa.me/91${whatsapp}?text=${encodeURIComponent(text)}`;
  };
  const go = () => {
    if (!navigator.geolocation) return open('Place: (please type where).');
    setState('locating');
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setState('idle');
        open(`Location: https://maps.google.com/?q=${p.coords.latitude.toFixed(5)},${p.coords.longitude.toFixed(5)}`);
      },
      () => {
        setState('idle');
        open('Place: (please type where).');
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    );
  };
  return (
    <button
      type="button"
      onClick={go}
      disabled={state === 'locating'}
      className={cx(
        'mt-2 inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-sm font-semibold disabled:opacity-60',
        light ? 'border border-line bg-card text-ink hover:border-ice' : 'bg-white/15 text-white hover:bg-white/25',
      )}
    >
      <MessageCircle size={15} aria-hidden /> {state === 'locating' ? 'Finding where you are…' : `Report on WhatsApp ${whatsapp}, with your location`}
    </button>
  );
}

function Home({
  ctx,
  go,
  giveTo,
  onPick,
  mine,
  changed,
  tally,
}: {
  ctx: Ctx;
  go: (m: Mode) => void;
  giveTo: (a: Ask) => void;
  onPick: (id: string) => void;
  mine: Bundle[];
  changed: number;
  tally: { items: number; shelters: number; nights: number };
}) {
  // Most urgent first: cold tonight, items still needed, and how long they've waited.
  const asks = [...ctx.openAsks].sort((a, b) => (ctx.urgency.get(a.id)?.rank ?? 99) - (ctx.urgency.get(b.id)?.rank ?? 99));
  return (
    <div>
      <h1 className="board text-3xl">Blanket Run</h1>
      <p className="mt-1.5 text-base text-muted">Get warm clothes to the night shelters that need them, or find a bed for someone out in the cold.</p>

      <GapCard ctx={ctx} asks={asks} mine={mine} changed={changed} go={go} giveTo={giveTo} />

      <div className="mt-3 grid grid-cols-2 gap-2">
        <button type="button" onClick={() => go('deliver')} className="relief-alt group">
          <Truck size={18} className="shrink-0 text-ice" />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-semibold">Deliver a load</span>
            <span className="block truncate text-xs text-muted">{mine.length ? `${mine.length} on the go` : 'Carry to shelters'}</span>
          </span>
        </button>
        <button type="button" onClick={() => go('bed')} className="relief-alt group">
          <BedDouble size={18} className="shrink-0 text-ice" />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-semibold">Find a warm bed</span>
            <span className="block truncate text-xs text-muted">Nearest with space</span>
          </span>
        </button>
      </div>

      {tally.items > 0 && (
        <p className="mt-3 flex items-center gap-2 rounded-2xl bg-frost/70 px-3.5 py-2.5 text-sm">
          <HandHeart size={16} className="shrink-0 text-ice-deep" aria-hidden />
          <span>
            <b>Your winter so far:</b> {tally.items} item{tally.items === 1 ? '' : 's'} to {tally.shelters} shelter{tally.shelters === 1 ? '' : 's'}, over {tally.nights} night{tally.nights === 1 ? '' : 's'}.
          </span>
        </p>
      )}

      <div className="mt-3">
        <HelplineBar ctx={ctx} light />
      </div>

      <section className="mt-7">
        <h2 className="mb-3 text-lg font-semibold">Asking right now</h2>
        {ctx.status === 'offline' ? (
          <OfflineNote what="requests and pickups" onRetry={() => void ctx.retry()} savedAt={ctx.savedAt} />
        ) : ctx.status === 'loading' && asks.length === 0 ? (
          <Loading what="requests" />
        ) : asks.length === 0 ? (
          <Empty>No shelter has posted a request yet. If you run or volunteer at one, post what it's short of below.</Empty>
        ) : (
          <div className="space-y-2">
            {asks.slice(0, 8).map((a) => {
              const s = ctx.shelterById.get(a.shelterId)!;
              return (
                <PlaceRow
                  key={a.id}
                  title={s.name}
                  sub={`${plural(a.left, a.kind)}${sizeNote(a.size)} still needed, ${km(ctx.dist(s))} away`}
                  badges={
                    <>
                      <ColdPill cold={ctx.lows[s.id]} />
                      <Waited hours={ctx.urgency.get(a.id)?.waitedH} />
                    </>
                  }
                  onClick={() => onPick(s.id)}
                  right={<ChevronRight size={18} className="mt-1 shrink-0 text-muted" />}
                />
              );
            })}
          </div>
        )}
      </section>

      <section className="mt-7 grid gap-2 sm:grid-cols-2">
        <button type="button" onClick={() => go('ask')} className="flex items-start gap-3 rounded-2xl border border-dashed border-fog/70 bg-white/60 p-3.5 text-left transition-colors hover:border-ice">
          <Megaphone size={18} className="mt-0.5 shrink-0 text-ice" />
          <span>
            <span className="block font-semibold">Post what a shelter needs</span>
            <span className="block text-sm text-muted">For shelter staff and volunteers</span>
          </span>
        </button>
        <button type="button" onClick={() => go('point')} className="flex items-start gap-3 rounded-2xl border border-dashed border-fog/70 bg-white/60 p-3.5 text-left transition-colors hover:border-ice">
          <MapPin size={18} className="mt-0.5 shrink-0 text-ice" />
          <span>
            <span className="block font-semibold">Start a collection drive</span>
            <span className="block text-sm text-muted">A spot where people can leave clothes</span>
          </span>
        </button>
      </section>

      {ctx.points.length > 0 && (
        <section className="mt-7">
          <h2 className="mb-3 text-lg font-semibold">Collection drives</h2>
          <div className="space-y-2">
            {[...ctx.points]
              .sort((a, b) => ctx.dist(a) - ctx.dist(b))
              .map((p) => (
                <PlaceRow
                  key={p.id}
                  title={p.name}
                  sub={`${km(ctx.dist(p))} away`}
                  badges={<DriveOpen hours={p.hours} />}
                  onClick={() => onPick(p.id)}
                  right={<ChevronRight size={18} className="mt-1 shrink-0 text-muted" />}
                />
              ))}
          </div>
        </section>
      )}

      <p className="mt-7 text-xs text-muted">
        Night shelters, beds and the agencies running them come from the Delhi Urban Shelter Improvement Board's public{' '}
        <a className="underline" href="https://www.delhishelterboard.in/occupancy-report/" target="_blank" rel="noreferrer">
          occupancy report
        </a>
        {ctx.updated ? `, ${ctx.updated}` : ''}. Requests and drives are posted by people using Snowbear.
      </p>
    </div>
  );
}

/** The last figure each counter showed: the home view is rebuilt after a give, and the count should run from there. */
const lastShown = new Map<string, number>();

/** A number that counts to its new value, so a give or a delivery landing shows. */
function Count({ id, value }: { id: string; value: number }) {
  const [shown, setShown] = useState(() => lastShown.get(id) ?? value);
  useEffect(() => {
    lastShown.set(id, value);
  }, [id, value]);
  useEffect(() => {
    if (shown === value) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return setShown(value);
    const from = shown;
    const start = performance.now();
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / 700);
      setShown(Math.round(from + (value - from) * (1 - (1 - k) ** 3)));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return <span className="tabular-nums">{shown}</span>;
}

const clockAt = (ms: number) => new Date(ms).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase();

/** Tonight's gap: what the shelters still need, the one request to answer first, and your own pickups. */
function GapCard({
  ctx,
  asks,
  mine,
  changed,
  go,
  giveTo,
}: {
  ctx: Ctx;
  asks: Ask[];
  mine: Bundle[];
  changed: number;
  go: (m: Mode) => void;
  giveTo: (a: Ask) => void;
}) {
  if (ctx.status !== 'ready' && asks.length === 0) return null;
  const total = asks.reduce((n, a) => n + a.left, 0);
  const shelters = new Set(asks.map((a) => a.shelterId)).size;
  const lowsNow = [...new Set(asks.map((a) => a.shelterId))].map((id) => ctx.lows[id]?.low).filter((x): x is number => x != null);
  const coldest = lowsNow.length ? Math.round(Math.min(...lowsNow)) : null;
  const top = asks[0];
  const topShelter = top && ctx.shelterById.get(top.shelterId);
  const waited = top ? ctx.urgency.get(top.id)?.waitedH : undefined;
  const holds = mine.filter((b) => b.claimedAt).map((b) => heldUntil(b.claimedAt!)).sort((a, b) => a - b);
  const pickupLine =
    changed > 0
      ? `${changed === 1 ? 'Your pickup needs' : `${changed} of your pickups need`} a new destination`
      : mine.length
        ? `Your pickup${mine.length > 1 ? 's' : ''}: ${holds.length ? `held until ${clockAt(holds[0])}` : 'on the go'}`
        : null;

  if (!top || !topShelter)
    return (
      <section className="relief-gap is-covered mt-5 rounded-3xl px-5 py-5">
        <p className="relief-gap-dim flex items-center gap-2 text-sm">
          <CheckCircle2 size={16} /> Tonight{coldest !== null ? `, ${coldest}°C` : ''}
        </p>
        <p className="board mt-1 text-[30px] leading-tight sm:text-[36px]">Every shelter is covered tonight</p>
        <p className="mt-1.5 text-base opacity-85">Nothing is asking right now. Clothes left at a drive go wherever the next request comes from.</p>
        <button type="button" onClick={() => go('give')} className="relief-gap-go mt-4">
          <HandHeart size={18} /> Give warm clothes
        </button>
        {pickupLine && (
          <button type="button" onClick={() => go('deliver')} className="relief-gap-pickup mt-3">
            <Truck size={15} /> {pickupLine} <ChevronRight size={15} />
          </button>
        )}
      </section>
    );

  const what = KIND_LABEL[top.kind].toLowerCase();
  return (
    <section className="departures mt-5 rounded-3xl px-5 py-5">
      <p className="departures-dim text-sm">Still needed tonight{coldest !== null ? `, down to ${coldest}°C` : ''}</p>
      <p className="board mt-1 text-[34px] leading-tight sm:text-[40px]">
        <Count id="gap" value={total} /> item{total === 1 ? '' : 's'}, {shelters} shelter{shelters === 1 ? '' : 's'}
      </p>

      <div className="mt-4 rounded-2xl bg-white/[0.07] p-3.5">
        <p className="departures-dim text-xs">Most urgent</p>
        <p className="mt-0.5 text-lg leading-snug font-semibold">
          {topShelter.name} needs {plural(top.left, top.kind)}
        </p>
        <p className="departures-dim mt-0.5 text-sm">
          {km(ctx.dist(topShelter))} away
          {waited != null && waited >= 12 ? `, waiting ${waited < 48 ? `${Math.round(waited)} h` : `${Math.round(waited / 24)} days`}` : ''}
          {ctx.lows[topShelter.id] ? `, ${Math.round(ctx.lows[topShelter.id].low)}°C tonight` : ''}
        </p>
        <button type="button" onClick={() => giveTo(top)} className="relief-gap-go mt-3">
          <HandHeart size={18} /> Give {top.kind === 'other' ? 'clothes' : what} there
        </button>
      </div>

      {pickupLine && (
        <button type="button" onClick={() => go('deliver')} className="relief-gap-pickup mt-3">
          <Truck size={15} /> {pickupLine} <ChevronRight size={15} />
        </button>
      )}
      {asks.length > 1 && <p className="departures-dim mt-3 text-xs">Or give anything else from the list below, or to a collection drive.</p>}
    </section>
  );
}

/** " (child sizes)": who an ask is for, when the shelter said. */
const sizeNote = (size?: Size | null) => (size ? ` (${SIZE_LABEL[size].toLowerCase()} sizes)` : '');

/** Whether a drive is taking clothes in right now. */
function DriveOpen({ hours }: { hours?: unknown }) {
  const h = parseHours(hours);
  if (!h) return null;
  const s = openState(h);
  return <Pill tone={s.open ? 'go' : 'muted'}>{s.text}</Pill>;
}
const parseHours = (x: unknown): DriveHours | null => {
  const v = typeof x === 'string' ? (() => { try { return JSON.parse(x); } catch { return null; } })() : x;
  return isDriveHours(v) ? v : null;
};

/** How long a request has waited, once it's been a while. */
function Waited({ hours }: { hours?: number }) {
  if (hours == null || hours < 12) return null;
  return <Pill tone="muted">{hours < 48 ? `waiting ${Math.round(hours)} h` : `waiting ${Math.round(hours / 24)} days`}</Pill>;
}

function Li({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-ice text-xs font-semibold text-white">{n}</span>
      <span className="min-w-0">{children}</span>
    </li>
  );
}

function Group({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="mt-5">
      <h3 className="font-semibold">{title}</h3>
      {note && <p className="text-sm text-muted">{note}</p>}
      <div className="mt-2 space-y-2">{children}</div>
    </section>
  );
}

const linkButton = 'inline-flex min-h-10 items-center gap-2 rounded-xl border border-line bg-card px-4 text-base font-semibold hover:border-ice';

// ---------- Give: what, where, hand over ----------

function GiveFlow({
  ctx,
  choice,
  setChoice,
  onStep,
  onDone,
  preset,
}: {
  ctx: Ctx;
  choice: string | null;
  setChoice: (id: string | null) => void;
  /** Tells the page which step is showing, so the map's hint can follow it. */
  onStep: (step: number) => void;
  onDone: () => void;
  /** What a tapped request asked for. */
  preset?: { kind: ItemKind; qty: number } | null;
}) {
  const [step, setStep] = useState(1);
  useEffect(() => onStep(step), [step, onStep]);
  const [kind, setKind] = useState<ItemKind>(preset?.kind ?? 'blanket');
  const [qty, setQty] = useState(preset ? Math.min(preset.qty, 50) : 10);
  const [busy, setBusy] = useState(false);
  const [slip, setSlip] = useState('');
  const [shared, setShared] = useState<string | null>(null);

  // Choosing a place on the map moves you on to handing over.
  useEffect(() => {
    if (choice && step === 2) setStep(3);
  }, [choice]); // eslint-disable-line react-hooks/exhaustive-deps

  const asking = ctx.openAsks.filter((a) => a.kind === kind);
  const askingShelters = [...new Set(asking.map((a) => a.shelterId))]
    .map((id) => ctx.shelterById.get(id)!)
    .sort((a, b) => ctx.dist(a) - ctx.dist(b));
  const near = ctx.nearest.filter((s) => !askingShelters.includes(s)).slice(0, 5);
  const drives = [...ctx.points].sort((a, b) => ctx.dist(a) - ctx.dist(b)).slice(0, 4);

  const shelter = choice ? ctx.shelterById.get(choice) : undefined;
  const point = choice ? ctx.pointById.get(choice) : undefined;
  const place = shelter ?? point;

  const handOver = async () => {
    setBusy(true);
    const need = shelter ? ctx.asksAt(shelter.id).find((a) => a.kind === kind) : undefined;
    const ok = await ctx.act(() =>
      client.models.Bundle.create(
        shelter
          ? { pointId: shelter.id, kind, quantity: qty, status: 'DELIVERED', needId: need?.id ?? null, slip: slip.trim().slice(0, 40) || null }
          : { pointId: point!.id, kind, quantity: qty, status: 'AVAILABLE' },
      ),
    );
    setBusy(false);
    if (ok) setStep(4);
  };

  if (step === 1)
    return (
      <div>
        <Steps at={1} of={3} title="What are you giving?" onBack={onDone} />
        <KindPicker value={kind} onChange={setKind} />
        <div className="mt-4">
          <Quantity value={qty} onChange={setQty} kind={kind} />
        </div>
        <div className="mt-4 rounded-2xl bg-frost/60 p-3.5 text-sm">
          <p className="font-semibold">Before you bring them</p>
          <ul className="mt-1.5 space-y-1">
            {['Washed and dry', 'Nothing torn, no missing zips or buttons', 'Ready to wear: DUSIB takes only usable items', 'Caps, socks and gloves are always welcome'].map((x) => (
              <li key={x} className="flex gap-2">
                <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-go" aria-hidden /> {x}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-muted">
            Food goes through the shelter itself: the caretaker takes it with a written undertaking, marked veg or non-veg, with no beef, pork or alcohol. Government shelters also take mattresses and durries.
          </p>
        </div>
        <Button className="mt-5 w-full" onClick={() => setStep(choice ? 3 : 2)}>
          {choice && place ? `Next: take them to ${place.name}` : 'Next: where to take them'}
        </Button>
      </div>
    );

  if (step === 2 || !place)
    return (
      <div>
        <Steps at={2} of={3} title="Where to take them?" onBack={() => setStep(1)} />
        <WhereFrom ctx={ctx} />
        {askingShelters.length > 0 && (
          <Group title={`Asking for ${KIND_LABEL[kind].toLowerCase()}`}>
            {askingShelters.map((s) => (
              <PlaceRow
                key={s.id}
                title={s.name}
                sub={`${km(ctx.dist(s))} away`}
                badges={
                  <>
                    <Pill tone="stop">{plural(asking.filter((a) => a.shelterId === s.id).reduce((n, a) => n + a.left, 0), kind)} needed</Pill>
                    {asking.find((a) => a.shelterId === s.id && a.size) && <Pill>{SIZE_LABEL[asking.find((a) => a.shelterId === s.id && a.size)!.size!]} sizes</Pill>}
                    <ColdPill cold={ctx.lows[s.id]} />
                  </>
                }
                onClick={() => setChoice(s.id)}
              />
            ))}
          </Group>
        )}
        <Group title="Nearest government night shelters" note="Every DUSIB shelter takes donations: you hand them to the caretaker.">
          {near.map((s) => (
            <PlaceRow
              key={s.id}
              title={s.name}
              sub={`${km(ctx.dist(s))} away${s.official ? `, ${typeLabel(s.official.type).toLowerCase()}` : ''}`}
              badges={<ColdPill cold={ctx.lows[s.id]} />}
              onClick={() => setChoice(s.id)}
            />
          ))}
        </Group>
        {drives.length > 0 && (
          <Group title="Collection drives" note="Leave clothes here and a volunteer takes them on.">
            {drives.map((p) => (
              <PlaceRow key={p.id} title={p.name} sub={`${km(ctx.dist(p))} away`} badges={<DriveOpen hours={p.hours} />} onClick={() => setChoice(p.id)} />
            ))}
          </Group>
        )}
      </div>
    );

  if (step === 3) {
    const road = ctx.routes[`you-${choice}`];
    const phone = shelter?.official?.agencyPhone;
    return (
      <div>
        <Steps at={3} of={3} title="Hand them over" onBack={() => (setChoice(null), setStep(2))} />
        <div className="rounded-2xl bg-frost/60 p-3.5 text-base">
          Take <b>{plural(qty, kind)}</b> to <b>{place.name}</b>.{' '}
          <button type="button" className="text-sm font-medium text-ice-deep underline" onClick={() => setStep(1)}>
            Change
          </button>
        </div>
        <ol className="mt-4 space-y-3 text-base">
          <Li n={1}>
            Go there: {road ? `about ${road.min} min by road, ${km(road.km)}.` : `${km(ctx.dist(place))} away.`}{' '}
            <a className="font-medium text-ice-deep underline" href={directionsTo(place, ctx.here.real ? ctx.here : undefined)} target="_blank" rel="noreferrer">
              Directions
            </a>
          </Li>
          {phone && (
            <Li n={2}>
              Call ahead if you like. {shelter?.official?.agency} runs it:{' '}
              <a className="font-semibold text-ice-deep underline" href={tel(phone)}>
                {phone}
              </a>
            </Li>
          )}
          {point?.contact && (
            <Li n={2}>
              Call the organiser if you like:{' '}
              <a className="font-semibold text-ice-deep underline" href={tel(point.contact)}>
                {point.contact}
              </a>
            </Li>
          )}
          {point && parseHours(point.hours) && (
            <li className="ml-9 text-sm text-muted">
              Takes clothes {hoursText(parseHours(point.hours)!)}. <DriveOpen hours={point.hours} />
            </li>
          )}
          <Li n={phone || point?.contact ? 3 : 2}>
            {shelter
              ? 'Hand them to the caretaker and ask for a donation slip. That is how DUSIB records every donation.'
              : 'Leave them with the drive’s organiser. Volunteers carry them on to the shelters that asked.'}
          </Li>
        </ol>
        {shelter && ctx.asksAt(shelter.id).length > 0 && (
          <p className="mt-3 text-sm text-muted">This shelter is asking for {ctx.asksAt(shelter.id).map((a) => `${plural(a.left, a.kind)}${sizeNote(a.size)}`).join(', ')}.</p>
        )}
        {shelter && (
          <div className="mt-4">
            <Field label="Donation slip number (optional)" hint="The number on the slip the caretaker gives you, so it matches DUSIB's stock register.">
              <Input value={slip} onChange={(e) => setSlip(e.target.value)} inputMode="numeric" placeholder="e.g. 4127" maxLength={40} />
            </Field>
          </div>
        )}
        {shelter && <ByParcel shelter={shelter} what={plural(qty, kind)} />}
        <Button className="mt-5 w-full" disabled={busy} onClick={handOver}>
          <CheckCircle2 size={17} /> {busy ? 'Saving…' : "I've handed them over"}
        </Button>
        <p className="mt-2 text-center text-xs text-muted">Press this once they're handed over, so nobody brings the same again.</p>
      </div>
    );
  }

  return (
    <div className="reveal py-4 text-center">
      <CheckCircle2 size={44} className="mx-auto text-go" />
      <h2 className="board mt-3 text-3xl">Thank you</h2>
      <p className="mt-2 text-base text-muted">
        {plural(qty, kind)} for {place.name}. {shelter ? 'Someone will sleep warmer tonight.' : 'A volunteer will carry them on.'}
      </p>
      <Button
        variant="ghost"
        className="mt-4"
        onClick={async () => {
          const r = await shareCard({
            kicker: `Warm clothes for a Delhi night shelter, ${new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long' })}`,
            big: 'Thank you',
            lines: [`${plural(qty, kind)} for ${place.name}.`, shelter ? 'Handed to the caretaker tonight.' : 'Left at a collection drive for volunteers to carry on.', 'Shelters across Delhi still need more.'],
            color: '#1b4fa3',
            file: 'snowbear-thank-you',
          });
          setShared(r === 'shared' ? 'Shared.' : r === 'saved' ? 'Saved as a picture.' : null);
        }}
      >
        <Share2 size={16} /> Share a thank-you card
      </Button>
      {shared && (
        <p className="mt-1 text-sm text-muted" role="status">
          {shared}
        </p>
      )}
      <div className="mt-5 flex justify-center gap-2">
        <Button variant="ghost" onClick={() => (setChoice(null), setStep(1))}>
          Give more
        </Button>
        <Button onClick={onDone}>Done</Button>
      </div>
    </div>
  );
}

/**
 * For givers who can't travel: what to write on the parcel and where to book
 * it (Goonj suggests the same for its drop-offs). The caretaker still gives a slip.
 */
function ByParcel({ shelter, what }: { shelter: AnyShelter; what: string }) {
  const [copied, setCopied] = useState(false);
  const o = shelter.official;
  const note = `Donation for ${shelter.name} night shelter${o ? ` (DUSIB no. ${o.code})` : ''}: ${what}. Please hand to the caretaker and ask for a donation slip.${o?.agencyPhone ? ` Shelter phone: ${o.agencyPhone}.` : ''} Location: https://maps.google.com/?q=${shelter.lat.toFixed(5)},${shelter.lon.toFixed(5)}`;
  return (
    <details className="group mt-4 rounded-2xl border border-line bg-card px-3.5 py-2.5">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-semibold">
        <Package size={16} className="text-ice" aria-hidden /> Can't go yourself? Send it by parcel
      </summary>
      <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
        <li>Pack them in a bag or box and tape this note on top.</li>
        <li>Book a two-wheeler or parcel pickup to the shelter's location.</li>
        <li>Ask the rider to bring back, or photograph, the donation slip.</li>
      </ol>
      <p className="mt-2 rounded-xl bg-paper px-3 py-2 text-sm break-words">{note}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button
          variant="ghost"
          className="!min-h-9"
          onClick={() => navigator.clipboard?.writeText(note).then(() => setCopied(true), () => setCopied(false))}
        >
          <Copy size={15} /> {copied ? 'Copied' : 'Copy the note'}
        </Button>
        <a className={linkButton} href="https://porter.in/" target="_blank" rel="noreferrer">
          Porter
        </a>
        <a className={linkButton} href="https://m.uber.com/" target="_blank" rel="noreferrer">
          Uber
        </a>
      </div>
    </details>
  );
}

// ---------- Deliver: take a pickup, drive it, mark it delivered ----------

function DeliverFlow({
  ctx,
  suggestions,
  mine,
  needs,
  bundles,
  onBack,
}: {
  ctx: Ctx;
  suggestions: ReturnType<typeof suggestPickups>;
  mine: Bundle[];
  needs: Need[];
  bundles: Bundle[];
  onBack: () => void;
}) {
  const ends = (b: Bundle | undefined, needId?: string | null) => {
    const need = needs.find((n) => n.id === needId);
    return { from: b ? ctx.pointById.get(b.pointId) : undefined, to: need ? ctx.shelterById.get(need.shelterId) : undefined };
  };
  const start = (s: { bundleId: string }) => ctx.pointById.get(bundles.find((x) => x.id === s.bundleId)?.pointId ?? '');
  const [slips, setSlips] = useState<Record<string, string>>({});
  const sorted = [...suggestions].sort((a, b) => {
    const pa = start(a);
    const pb = start(b);
    return (pa ? ctx.dist(pa) : 99) - (pb ? ctx.dist(pb) : 99);
  });
  return (
    <div>
      <Steps at={mine.length ? 2 : 1} of={2} title={mine.length ? 'Your pickups' : 'Pick up a load'} onBack={onBack} />
      {mine.map((b) => {
        const { from, to } = ends(b, b.needId);
        const road = ctx.routes[`m-${b.id}`];
        return (
          <div key={b.id} className="reveal mb-3 rounded-2xl border border-ice/40 bg-card p-4 shadow-[0_10px_30px_-20px_rgb(27_79_163/0.5)]">
            <p className="text-lg font-semibold">{plural(b.quantity, b.kind)}</p>
            <Reroute ctx={ctx} bundle={b} to={to} />
            <ol className="mt-2 space-y-2 text-sm">
              <Li n={1}>
                Collect from <b>{from?.name}</b>
                {from?.contact && (
                  <>
                    {', '}
                    <a className="font-medium text-ice-deep underline" href={tel(from.contact)}>
                      {from.contact}
                    </a>
                  </>
                )}
                .
              </Li>
              <Li n={2}>
                Drive to <b>{to?.name ?? 'the shelter'}</b>
                {road ? `, ${km(road.km)}, about ${road.min} min.` : '.'}
                {to?.official?.agencyPhone && (
                  <>
                    {' '}
                    Run by {to.official.agency}:{' '}
                    <a className="font-medium text-ice-deep underline" href={tel(to.official.agencyPhone)}>
                      {to.official.agencyPhone}
                    </a>
                  </>
                )}
              </Li>
              <Li n={3}>Hand them to the caretaker, ask for a donation slip, then mark it delivered.</Li>
            </ol>
            {b.claimedAt && <HeldUntil at={b.claimedAt} onHold={() => ctx.hold(b.id)} />}
            <label className="mt-3 flex items-center gap-2 text-sm">
              <span className="shrink-0 text-muted">Slip no. (optional)</span>
              <Input value={slips[b.id] ?? ''} onChange={(e) => setSlips((cur) => ({ ...cur, [b.id]: e.target.value }))} inputMode="numeric" maxLength={40} className="!min-h-9 max-w-36" aria-label="Donation slip number" />
            </label>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button onClick={() => ctx.release(b.id, true, slips[b.id])}>
                <CheckCircle2 size={16} /> Delivered
              </Button>
              {from && to && (
                <a href={`https://www.google.com/maps/dir/?api=1&origin=${from.lat},${from.lon}&destination=${to.lat},${to.lon}`} target="_blank" rel="noreferrer" className={linkButton}>
                  <Navigation size={16} /> Directions
                </a>
              )}
              <Button variant="quiet" onClick={() => ctx.release(b.id)}>
                <Undo2 size={16} /> Give it back
              </Button>
            </div>
          </div>
        );
      })}

      <Group
        title={mine.length ? 'More pickups that would help' : 'Pickups that would help'}
        note="Planned together so the coldest, longest-waiting requests are covered with the least driving. Most warmth per minute first."
      >
        {sorted.length === 0 ? (
          <Empty>Nothing to carry right now: every request is covered, or nothing matching is waiting yet. Check back later, or give clothes yourself.</Empty>
        ) : (
          sorted.map((s) => {
            const road = ctx.routes[`s-${s.bundleId}`];
            const { to } = ends(
              bundles.find((x) => x.id === s.bundleId),
              s.needId,
            );
            return (
              <div key={s.bundleId} className="flex items-center gap-3 rounded-2xl border border-line bg-card p-3.5">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{plural(s.quantity, s.kind)}</p>
                  <p className="text-sm text-muted">
                    {s.pointName} to {s.shelterName}, {road ? `${km(road.km)}, about ${road.min} min` : `${km(s.distanceKm)}, about ${s.minutes} min`}
                  </p>
                  {s.useful < s.quantity && <p className="text-xs text-muted">Only {s.useful} still needed there; the rest stay for another run.</p>}
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {to && <ColdPill cold={ctx.lows[to.id]} />}
                    <Waited hours={ctx.urgency.get(s.needId)?.waitedH} />
                  </div>
                </div>
                <Button onClick={() => ctx.claim(s.bundleId, s.needId, s.useful)}>I'll take it</Button>
              </div>
            );
          })
        )}
      </Group>
    </div>
  );
}

/** Tells a driver when the request they're carrying for changed, and offers where else to go. */
function Reroute({ ctx, bundle, to }: { ctx: Ctx; bundle: Bundle; to?: AnyShelter }) {
  const [busy, setBusy] = useState<string | null>(null);
  const plain = ctx.plainBundles.find((p) => p.id === bundle.id);
  if (!plain) return null;
  const check = checkPickup(plain, ctx.plainNeeds, ctx.plainBundles);
  if (check.state === 'open') return null;
  const from = to ?? ctx.pointById.get(bundle.pointId) ?? ctx.here;
  const options = rerouteOptions(plain, ctx.plainNeeds, ctx.plainBundles, ctx.shelters, from);
  const what = plural(bundle.quantity, bundle.kind);
  const message =
    check.state === 'withdrawn'
      ? `${to?.name ?? 'The shelter'} has withdrawn its request.`
      : check.state === 'covered'
        ? `${to?.name ?? 'The shelter'} has had its request covered by other donors since you set off.`
        : `${to?.name ?? 'The shelter'} now needs only ${plural(check.stillNeeded, bundle.kind)} of your ${what}.`;
  return (
    <div className="reveal mt-2 rounded-xl border border-sodium/50 bg-sodium/10 p-3 text-sm">
      <p className="flex gap-2">
        <AlertTriangle size={16} className="mt-0.5 shrink-0 text-sodium" />
        <span>
          <b>{message}</b>{' '}
          {options.length
            ? check.state === 'partly'
              ? 'You can still drop those there and take the rest on, or send the whole load somewhere that needs it all:'
              : 'Take them here instead:'
            : 'No other shelter is asking for these right now. Hand them in anyway: every government shelter takes donations.'}
        </span>
      </p>
      {options.length > 0 && (
        <div className="mt-2 space-y-1.5">
          {options.map((o) => (
            <button
              key={o.needId}
              type="button"
              disabled={!!busy}
              onClick={async () => {
                setBusy(o.needId);
                await ctx.retarget(bundle.id, o.needId, Math.min(bundle.quantity, o.stillNeeded));
                setBusy(null);
              }}
              className="flex w-full items-center gap-2 rounded-lg border border-line bg-card px-3 py-2 text-left transition-colors hover:border-ice disabled:opacity-60"
            >
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{o.shelter.name}</span>
                <span className="block text-xs text-muted">
                  Needs {plural(o.stillNeeded, bundle.kind)}, {km(o.distanceKm)} from {to ? 'where you were going' : 'the pickup'}
                </span>
              </span>
              <span className="shrink-0 font-semibold text-ice-deep">{busy === o.needId ? 'Switching…' : 'Go here'}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** How long a claim is held for this volunteer, and a way to say they're still on it. */
function HeldUntil({ at, onHold }: { at: string; onHold: () => Promise<boolean> }) {
  const [busy, setBusy] = useState(false);
  const until = heldUntil(at);
  const soon = until - Date.now() < 30 * 60_000;
  const clock = new Date(until).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase();
  return (
    <div className={cx('mt-3 rounded-xl px-3 py-2 text-sm', soon ? 'bg-sodium/15' : 'bg-frost')}>
      <p className="flex items-start gap-1.5">
        <Clock size={14} className="mt-0.5 shrink-0 text-ice-deep" aria-hidden />
        <span>
          Held for you until <b>{clock}</b>. If it isn't marked delivered by then, it goes back for other volunteers.
        </span>
      </p>
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          await onHold();
          setBusy(false);
        }}
        className="mt-1 min-h-9 font-medium text-ice-deep underline underline-offset-4 disabled:opacity-60"
      >
        {busy ? 'Holding…' : `Still on it: hold for ${CLAIM_HOLD_H} more hours`}
      </button>
    </div>
  );
}

// ---------- Find a bed ----------

/** How far counts as near when looking for a bed tonight, in km. */
const NEAR_KM = 5;

function BedFlow({ ctx, onPick, onBack }: { ctx: Ctx; onPick: (id: string) => void; onBack: () => void }) {
  const [who, setWho] = useState<'all' | BedTag>('all');
  // Every shelter of this kind, nearest first, with its latest count and, if
  // that count is recent enough to go by, the chance of a bed tonight.
  const rows = ctx.nearest
    .filter((s) => !!s.official && (who === 'all' || bedTags(s.official.purpose, s.name).includes(who)))
    .map((s) => {
      const o = s.official!;
      const count = lastCount(o, ctx.dates);
      const stale = !count || count.nightsBehind >= STALE_NIGHTS;
      return { s, o, count, stale, km: ctx.dist(s), odds: stale ? null : bedsTonight(o, ctx.lows[s.id]?.low) };
    });
  const likely = rows.filter((r) => !!r.odds && r.odds.chance >= 0.3);
  const near = likely.filter((r) => r.km <= NEAR_KM).slice(0, 12);
  const further = likely.filter((r) => r.km > NEAR_KM).slice(0, near.length ? 3 : 5);
  // Nothing near is likely: say so, and which nearby shelters are still worth a call, and why.
  const unsure = rows.filter((r) => r.km <= NEAR_KM && !likely.includes(r) && r.o.agencyPhone).slice(0, 3);
  const helpline = ctx.helpline?.tollFree ?? HELPLINE;

  const counted = (r: (typeof rows)[number]) =>
    r.count?.date ? `, count from the night of ${nightLabel(r.count.date)}` : '';
  const why = (r: (typeof rows)[number]) =>
    !r.count
      ? 'No count reported this week'
      : r.stale
        ? `Not reported since the night of ${r.count.date ? nightLabel(r.count.date) : `${r.count.nightsBehind + 1} nights ago`}`
        : `Only ${chanceText(r.odds?.chance ?? 0)} chance of a bed, about ${r.odds?.free ?? 0} free`;
  const callButton = (r: (typeof rows)[number]) =>
    r.o.agencyPhone ? (
      <a
        href={tel(r.o.agencyPhone)}
        onClick={(e) => e.stopPropagation()}
        className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-frost text-ice-deep transition-colors hover:bg-ice hover:text-white"
        aria-label={`Call ${r.o.agency ?? 'the shelter'}`}
      >
        <Phone size={17} />
      </a>
    ) : undefined;
  const likelyRow = (r: (typeof likely)[number]) => {
    const kind = whoFor(r.o.purpose, r.o.name);
    return (
      <PlaceRow
        key={r.s.id}
        title={r.s.name}
        sub={`${km(r.km)} away, ${typeLabel(r.o.type).toLowerCase()}${counted(r)}`}
        badges={
          <>
            <Pill tone={r.odds!.chance >= 0.8 ? 'go' : 'sodium'}>
              <BedDouble size={12} /> {chanceText(r.odds!.chance)} chance, about {r.odds!.free} free
            </Pill>
            {kind !== 'general' && <Pill>{WHO_LABEL[kind]}</Pill>}
            <ColdPill cold={ctx.lows[r.s.id]} />
          </>
        }
        onClick={() => onPick(r.s.id)}
        right={callButton(r)}
      />
    );
  };

  return (
    <div>
      <Steps at={1} of={1} title="Find a warm bed" onBack={onBack} />
      <HelplineBar ctx={ctx} />
      <div className="mt-4">
        <WhereFrom ctx={ctx} />
      </div>
      <div className="chip-row mt-3 flex gap-2 overflow-x-auto">
        {(
          [
            ['all', 'Anyone'],
            ['women', WHO_LABEL.women],
            ['families', WHO_LABEL.families],
            ['children', 'Children'],
            ['recovery', 'Recovering after hospital'],
            ['hospital', 'At a hospital'],
            ['disabled', 'Disabled'],
          ] as const
        ).map(([k, label]) => (
          <Chip key={k} active={who === k} onClick={() => setWho(k)}>
            {label}
          </Chip>
        ))}
      </div>
      <div className="mt-3 space-y-2">
        {likely.length === 0 && <Empty>No shelter of this kind is likely to have a bed tonight. Call {helpline}; they place people every night.</Empty>}
        {likely.length > 0 && near.length === 0 && (
          <div className="rounded-2xl border border-sodium/40 bg-sodium/10 p-3.5" role="status">
            <p className="font-semibold">None within {NEAR_KM} km is likely to have a free bed tonight.</p>
            <p className="mt-1 text-sm">
              Call {helpline} first; they place people every night.{unsure.length ? ' These nearby shelters may still have room, so call before going:' : ''}
            </p>
          </div>
        )}
        {near.length === 0 &&
          unsure.map((r) => (
            <PlaceRow key={r.s.id} title={r.s.name} sub={`${km(r.km)} away. ${why(r)}`} onClick={() => onPick(r.s.id)} right={callButton(r)} />
          ))}
        {near.map(likelyRow)}
        {further.length > 0 && (
          <p className="pt-2 text-sm font-medium text-muted">{near.length ? 'Further away' : `Likely to have room, more than ${NEAR_KM} km away`}</p>
        )}
        {further.map(likelyRow)}
      </div>
      <p className="mt-4 text-xs text-muted">
        The chance of a bed comes from each shelter's last 7 nights{ctx.updated ? ` in the report of ${ctx.updated}` : ''}, with a few more guests expected on a cold night. A count {STALE_NIGHTS} or more
        nights old isn't used, and a night DUSIB didn't report counts as unknown, not empty. Call ahead to be sure.
      </p>
    </div>
  );
}

// ---------- Ask: a shelter posts what it needs ----------

function AskFlow({ ctx, choice, setChoice, onDone }: { ctx: Ctx; choice: string | null; setChoice: (id: string | null) => void; onDone: () => void }) {
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<ItemKind>('blanket');
  const [qty, setQty] = useState(20);
  const [size, setSize] = useState<Size | null>(null);
  const [done, setDone] = useState(false);
  const shelter = choice ? ctx.shelterById.get(choice) : undefined;

  if (done && shelter)
    return (
      <div className="reveal py-4 text-center">
        <CheckCircle2 size={44} className="mx-auto text-go" />
        <h2 className="board mt-3 text-3xl">Request posted</h2>
        <p className="mt-2 text-base text-muted">
          {shelter.name} now shows as asking for {plural(qty, kind)}
          {sizeNote(size)}. Donors and drivers nearby will see it.
        </p>
        <div className="mt-5 flex justify-center gap-2">
          <a target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(`${shelter.name} night shelter needs ${plural(qty, kind)}${sizeNote(size)}. Can you help?`)}`} className={linkButton}>
            Share on WhatsApp
          </a>
          <Button onClick={onDone}>Done</Button>
        </div>
      </div>
    );

  if (!shelter) {
    const q = query.trim().toLowerCase();
    const list = (q ? ctx.nearest.filter((s) => `${s.name} ${s.official?.code ?? ''} ${s.official?.district ?? ''}`.toLowerCase().includes(q)) : ctx.nearest).slice(0, 8);
    return (
      <div>
        <Steps at={1} of={2} title="Which shelter?" onBack={onDone} />
        <label className="relative block">
          <span className="sr-only">Search shelters</span>
          <Search size={17} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name, area or DUSIB number" className="pl-9" />
        </label>
        <p className="mt-2 text-sm text-muted">{q ? (list.length ? 'Or tap it on the map.' : 'No match. Try another word, or tap it on the map.') : 'Nearest first. Or tap it on the map.'}</p>
        <div className="mt-3 space-y-2">
          {list.map((s) => (
            <PlaceRow key={s.id} title={s.name} sub={`${s.official ? `DUSIB no. ${s.official.code}, ` : ''}${km(ctx.dist(s))} away`} onClick={() => setChoice(s.id)} />
          ))}
        </div>
      </div>
    );
  }

  const post = async () => {
    const ok = await ctx.act(() => client.models.Need.create({ shelterId: shelter.id, kind, quantity: qty, fulfilled: 0, size }));
    if (ok) setDone(true);
  };
  return (
    <div>
      <Steps at={2} of={2} title="What is it short of?" onBack={() => setChoice(null)} />
      <p className="mb-4 rounded-2xl bg-frost/60 p-3 text-base">
        For <b>{shelter.name}</b>
        {shelter.official && <span className="text-muted">, DUSIB no. {shelter.official.code}</span>}
      </p>
      <KindPicker value={kind} onChange={setKind} />
      <div className="mt-4">
        <Quantity value={qty} onChange={setQty} kind={kind} />
      </div>
      <p className="mt-4 text-sm font-medium">Who are they for?</p>
      <div className="chip-row mt-1.5 flex gap-2 overflow-x-auto" role="radiogroup" aria-label="Who are they for">
        {([null, 'adult', 'women', 'child'] as const).map((k) => (
          <Chip key={k ?? 'any'} active={size === k} role="radio" aria-checked={size === k} onClick={() => setSize(k)}>
            {k ? SIZE_LABEL[k] : 'Any size'}
          </Chip>
        ))}
      </div>
      {ctx.asksAt(shelter.id).length > 0 && <p className="mt-3 text-sm text-muted">Already asking for {ctx.asksAt(shelter.id).map((a) => plural(a.left, a.kind)).join(', ')}.</p>}
      <Button className="mt-5 w-full" onClick={post}>
        Post request
      </Button>
    </div>
  );
}

// ---------- Start a collection drive ----------

function PointFlow({ ctx, picked, setPicked, onDone }: { ctx: Ctx; picked: { lat: number; lon: number } | null; setPicked: (p: { lat: number; lon: number }) => void; onDone: () => void }) {
  const [name, setName] = useState('');
  const [contact, setContact] = useState('');
  const [days, setDays] = useState<number[]>([6, 0]);
  const [open, setOpen] = useState('10:00');
  const [close, setClose] = useState('18:00');
  const hours: DriveHours = { days, open, close };
  const hoursOk = isDriveHours(hours);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!picked || !hoursOk) return;
    const ok = await ctx.act(() =>
      client.models.CollectionPoint.create({ name: name.trim(), lat: picked.lat, lon: picked.lon, contact: contact.trim() || null, hours: JSON.stringify(hours) }),
    );
    if (ok) onDone();
  };
  return (
    <form onSubmit={save}>
      <Steps at={1} of={1} title="Start a collection drive" onBack={onDone} />
      <p className="text-base text-muted">A place where neighbours can leave warm clothes: a society gate, a gurudwara, a school. Volunteers pick up from here.</p>
      <div className="mt-4 rounded-2xl bg-frost/60 p-3.5 text-sm">
        <p className="flex items-center gap-1.5 font-medium">
          <MapPin size={15} className="text-ice" /> Drag the blue pin on the map to the exact spot.
        </p>
        <p className="mt-1 text-muted tabular-nums">{picked ? `${picked.lat.toFixed(4)}, ${picked.lon.toFixed(4)}` : 'Tap the map to drop the pin.'}</p>
        {ctx.here.real ? (
          <button type="button" onClick={() => setPicked({ lat: ctx.here.lat, lon: ctx.here.lon })} className="mt-1.5 inline-flex items-center gap-1 font-medium text-ice-deep hover:underline">
            <LocateFixed size={14} /> Put it where I am
          </button>
        ) : (
          <button type="button" onClick={ctx.askHere} className="mt-1.5 inline-flex items-center gap-1 font-medium text-ice-deep hover:underline">
            <LocateFixed size={14} /> Use my location
          </button>
        )}
      </div>
      <div className="mt-4 space-y-3">
        <Field label="Name">
          <Input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Gate 2, Sunrise Apartments, Dwarka" />
        </Field>
        <Field label="Phone for drivers (optional)" hint="Shown to volunteers who come to collect.">
          <Input value={contact} onChange={(e) => setContact(e.target.value)} inputMode="tel" placeholder="98xxxxxxxx" />
        </Field>
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">When people can drop clothes off</legend>
          <div className="flex flex-wrap gap-1.5">
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d, i) => (
              <Chip key={d} type="button" active={days.includes(i)} aria-pressed={days.includes(i)} onClick={() => setDays((cur) => (cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i]))}>
                {d}
              </Chip>
            ))}
          </div>
          <div className="mt-2 flex items-center gap-2 text-sm">
            <Input type="time" value={open} onChange={(e) => setOpen(e.target.value)} aria-label="Opens at" className="max-w-36" />
            <span className="text-muted">to</span>
            <Input type="time" value={close} onChange={(e) => setClose(e.target.value)} aria-label="Closes at" className="max-w-36" />
          </div>
          <p className="mt-1 text-xs text-muted">{hoursOk ? hoursText(hours) : 'Pick at least one day, and a closing time after the opening time.'}</p>
        </fieldset>
      </div>
      <Button type="submit" className="mt-5 w-full" disabled={!picked || !name.trim() || !hoursOk}>
        Save drive
      </Button>
    </form>
  );
}

function PointDetail({ point, ctx, onBack }: { point: Point; ctx: Ctx; onBack: () => void }) {
  const [asking, setAsking] = useState(false);
  return (
    <div>
      <button type="button" onClick={onBack} className="-ml-1.5 mb-2 inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-sm text-muted hover:bg-frost hover:text-ink">
        <ArrowLeft size={16} /> Back
      </button>
      <p className="flex items-center gap-1.5 text-sm text-muted">
        <MapPin size={15} className="text-ice" /> Collection drive
      </p>
      <h2 className="board mt-1 text-3xl">{point.name}</h2>
      <p className="mt-1 text-sm text-muted">{km(ctx.dist(point))} away</p>
      {parseHours(point.hours) && (
        <p className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <Clock size={14} className="text-ice" aria-hidden /> Takes clothes {hoursText(parseHours(point.hours)!)} <DriveOpen hours={point.hours} />
        </p>
      )}
      {point.contact && (
        <a href={tel(point.contact)} className="mt-3 inline-flex min-h-10 items-center gap-2 rounded-xl border border-line bg-white px-3.5 font-semibold text-ice-deep hover:border-ice">
          <Phone size={16} /> {point.contact}
        </a>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <a href={directionsTo(point, ctx.here.real ? ctx.here : undefined)} target="_blank" rel="noreferrer" className={linkButton}>
          <Navigation size={16} /> Directions
        </a>
        <Button variant="ghost" onClick={() => ctx.setPosterFor(point)}>
          <QrCode size={16} /> Poster
        </Button>
        {ctx.isMine(point.owner) &&
          (asking ? (
            <span className="reveal inline-flex items-center gap-2 text-sm">
              Delete this drive?
              <button type="button" className="font-semibold text-stop hover:underline" onClick={() => void ctx.act(() => client.models.CollectionPoint.delete({ id: point.id })).then(onBack)}>
                Delete
              </button>
              <button type="button" className="text-muted hover:underline" onClick={() => setAsking(false)}>
                Keep
              </button>
            </span>
          ) : (
            <Button variant="quiet" onClick={() => setAsking(true)}>
              Delete
            </Button>
          ))}
      </div>
    </div>
  );
}
