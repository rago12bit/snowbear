// In-browser stand-in for the backend, used when amplify_outputs.json is
// missing. Same shapes as the real data client for the calls the app makes,
// seeded with sample data. Nothing leaves the browser; a reload resets it.

import { assessConnection, decideAlert, type AlertMemory, type Leg } from '../../shared/fog';
import { crowdDelay, withCrowd } from '../../shared/crowd';
import { decideAirAlert, type AirAlertMemory } from '../../shared/airAlert';
import { CLAIM_HOLD_H, isLapsed } from '../../shared/relief';
import { aqiFromPm25, categorise, cleanestHours, haversineKm, nowcast, stuckHours, type Reading } from '../../shared/air';
import { refreshGround, type AirForecast, type BiasState, type FogPoint, type StationForecast } from '../../shared/forecast';
import { sampleAir, sampleVisibility } from './sampleDay';
import { dailyHistory, type MonitorWeek } from '../../shared/history';
import { playReport } from '../../shared/report';

type Row = Record<string, any> & { id: string; createdAt: string; updatedAt: string };
type Filter = Record<string, { eq?: unknown; ne?: unknown }>;
type Listener = () => void;

export const LOCAL_USER = 'local-user';

const now = () => new Date().toISOString();
const uid = () => crypto.randomUUID();
const at = (min: number) => new Date(Date.now() + min * 60_000).toISOString();

const tables: Record<string, Row[]> = {};
const listeners: Record<string, Set<Listener>> = {};

function table(name: string) {
  return (tables[name] ??= []);
}
function emit(name: string) {
  listeners[name]?.forEach((l) => l());
}
function matches(row: Row, filter?: Filter) {
  if (!filter) return true;
  return Object.entries(filter).every(([k, cond]) => {
    if ('eq' in cond && row[k] !== cond.eq) return false;
    if ('ne' in cond && row[k] === cond.ne) return false;
    return true;
  });
}
function insert(name: string, input: Record<string, any>): Row {
  const row: Row = { owner: LOCAL_USER, ...input, id: input.id ?? uid(), createdAt: input.createdAt ?? now(), updatedAt: input.updatedAt ?? input.createdAt ?? now() };
  table(name).push(row);
  emit(name);
  return row;
}
function patch(name: string, input: Record<string, any>): Row | null {
  const row = table(name).find((r) => r.id === input.id);
  if (!row) return null;
  Object.assign(row, input, { updatedAt: now() });
  emit(name);
  return row;
}

function model(name: string) {
  return {
    list: async (opts: { filter?: Filter } = {}) => ({
      data: table(name).filter((r) => matches(r, opts.filter)).map((r) => ({ ...r })),
      nextToken: null,
    }),
    get: async ({ id }: { id: string }) => ({ data: table(name).find((r) => r.id === id) ?? null }),
    create: async (input: Record<string, any>) => ({ data: insert(name, input), errors: undefined }),
    update: async (input: Record<string, any>) => {
      const data = patch(name, input);
      return data ? { data, errors: undefined } : { data: null, errors: [{ message: 'Not found' }] };
    },
    delete: async ({ id }: { id: string }) => {
      tables[name] = table(name).filter((r) => r.id !== id);
      emit(name);
      return { data: null };
    },
    /** DelayReport's index query: a train's reports after a time. */
    delayReportsByTrain: async ({ trainNo, reportedAt }: { trainNo: string; reportedAt?: { gt?: string } }) => ({
      data: table(name)
        .filter((r) => r.trainNo === trainNo && (!reportedAt?.gt || r.reportedAt > reportedAt.gt))
        .map((r) => ({ id: r.id, rider: r.rider, delayMin: r.delayMin, reportedAt: r.reportedAt, onboard: r.onboard ?? null })),
      nextToken: null,
    }),
    observeQuery: (opts: { filter?: Filter } = {}) => ({
      subscribe: ({ next }: { next: (v: { items: Row[]; isSynced: boolean }) => void }) => {
        const push = () => next({ items: table(name).filter((r) => matches(r, opts.filter)).map((r) => ({ ...r })), isSynced: true });
        (listeners[name] ??= new Set()).add(push);
        queueMicrotask(push);
        return { unsubscribe: () => listeners[name].delete(push) };
      },
    }),
  };
}

// ---------- the background jobs, run in the browser ----------

function checkTrips() {
  for (const trip of table('Trip').filter((t) => t.active !== false)) {
    // Sample visibility, from the same script the map's fog layer uses.
    const fog: FogPoint[] = [
      { place: trip.first.from, at: trip.first.scheduledDep, visibilityM: sampleVisibility(trip.first.from, Date.parse(trip.first.scheduledDep)) },
      { place: trip.first.to, at: trip.first.scheduledArr, visibilityM: sampleVisibility(trip.first.to, Date.parse(trip.first.scheduledArr)) },
    ];
    // Other riders' newer reports count, as in the real alert job.
    const shared = (leg: Leg) =>
      withCrowd(leg, crowdDelay(leg, table('DelayReport').filter((d) => d.trainNo === leg.trainNo && d.owner !== trip.owner).map((d) => ({ rider: d.rider, delayMin: d.delayMin, reportedAt: d.reportedAt, onboard: d.onboard }))));
    const first = shared(trip.first);
    const second = trip.second ? shared(trip.second) : null;
    const r = assessConnection({
      first,
      second,
      transferMin: trip.transferMin,
      alternatives: trip.alternatives ?? [],
      fog,
    });
    // Journeys from before alert memory: start from the level they were last shown.
    const memory: AlertMemory | null = trip.alertMemory ? JSON.parse(trip.alertMemory) : trip.lastLevel ? { told: trip.lastLevel } : null;
    const decision = decideAlert(memory, r, { first, second }, new Date());
    patch('Trip', {
      id: trip.id,
      lastLevel: r.level,
      lastMessage: r.message,
      checkedAt: now(),
      fogForecast: JSON.stringify(fog),
      fogCheckedAt: now(),
      alertMemory: JSON.stringify(decision.memory),
    });
    if (decision.send) {
      insert('Alert', { source: 'fog', title: decision.send.title, body: decision.send.body, refId: trip.id, read: false });
    }
  }
  return true;
}

// Stations around Delhi, reading the sample day's smog with their own quirks
// (Anand Vihar runs hot), one of them stale.
const STATIONS: { id: string; name: string; lat: number; lon: number; k: number; ageMin: number; stuckAt?: number; stuckFor?: number }[] = [
  { id: 's1', name: 'Anand Vihar', lat: 28.6469, lon: 77.3164, k: 1.25, ageMin: 20 },
  { id: 's2', name: 'ITO', lat: 28.6286, lon: 77.2411, k: 1.08, ageMin: 35 },
  { id: 's3', name: 'Lodhi Road', lat: 28.5918, lon: 77.2273, k: 0.96, ageMin: 15 },
  { id: 's4', name: 'Dwarka Sec 8', lat: 28.5710, lon: 77.0719, k: 1.02, ageMin: 70 },
  { id: 's5', name: 'North Campus', lat: 28.6573, lon: 77.1586, k: 1.04, ageMin: 50 },
  { id: 's6', name: 'Okhla Ph 2', lat: 28.5308, lon: 77.2713, k: 1.12, ageMin: 400 },
  // Stuck: the same 154 every hour for the last 9, as a jammed sensor reports.
  { id: 's7', name: 'Sri Aurobindo Marg', lat: 28.5531, lon: 77.2063, k: 1, ageMin: 25, stuckAt: 154, stuckFor: 9 },
];

/** A sample monitor's last week, hour by hour from the sample smog, as the monitorWeek query gives it. */
function monitorWeek(stationId: string): MonitorWeek | null {
  const s = STATIONS.find((x) => x.id === stationId);
  if (!s) return null;
  const end = Math.floor((Date.now() - s.ageMin * 60_000) / 3_600_000) * 3_600_000;
  const hours = Array.from({ length: 7 * 24 }, (_, i) => {
    const when = end - i * 3_600_000;
    // Earlier in the week the spell was building: a little cleaner each day back.
    const easing = 1 - Math.min(0.45, (i / 24) * 0.08);
    return { at: new Date(when).toISOString(), pm25: Math.round(sampleAir(s.lat, s.lon, when) * s.k * easing) };
  });
  return { station: s.name, days: dailyHistory(hours) };
}

function refreshAir() {
  for (const g of table('Ground')) {
    const readings: Reading[] = STATIONS.map((s) => {
      const measured = Date.now() - s.ageMin * 60_000;
      // The station's last 12 hours, for its NowCast.
      const at = (when: number, i: number) => (s.stuckAt != null && i < (s.stuckFor ?? 0) ? s.stuckAt : Math.round(sampleAir(s.lat, s.lon, when) * s.k));
      const hours = Array.from({ length: 12 }, (_, i) => {
        const when = measured - (i + 1) * 3_600_000;
        return { at: new Date(when).toISOString(), pm25: at(when + 3_600_000, i + 1) };
      });
      const latest = at(measured, 0);
      return {
        stationId: s.id,
        stationName: s.name,
        stuckH: stuckHours([{ at: new Date(measured).toISOString(), pm25: latest }, ...hours]),
        pm25: latest,
        distanceKm: haversineKm({ lat: g.lat, lon: g.lon }, s),
        measuredAt: new Date(measured).toISOString(),
        lat: s.lat,
        lon: s.lon,
        nowcast: nowcast(hours, new Date(measured)),
        model: Math.round(sampleAir(s.lat, s.lon, Date.now())),
      };
    }).filter((r) => r.distanceKm < 25);
    // Three days of hourly history and two of forecast, from the sample day's smog.
    const history = Array.from({ length: 72 }, (_, i) => {
      const when = Date.now() - i * 3_600_000;
      return { at: new Date(when).toISOString(), pm25: Math.round(sampleAir(g.lat, g.lon, when)) };
    });
    const base = Math.floor(Date.now() / 3_600_000) * 3_600_000;
    const series = Array.from({ length: 48 }, (_, i) => {
      const when = base + (i - 2) * 3_600_000 + 30 * 60_000;
      return { at: new Date(when).toISOString(), value: Math.round(sampleAir(g.lat, g.lon, when)) };
    });
    const prevBias = (g.forecast ? (JSON.parse(g.forecast) as { bias?: BiasState }).bias : null) ?? null;
    // The nearest fresh monitor's next day. Chronos-Bolt runs in the cloud; on
    // the sample day the scripted smog, read through that monitor's quirk,
    // stands in for it.
    const near = readings.filter((r) => r.stationId !== 's6' && STATIONS.find((x) => x.id === r.stationId)?.stuckAt == null).sort((a, b) => a.distanceKm - b.distanceKm)[0];
    const s = near && STATIONS.find((x) => x.id === near.stationId)!;
    const from = Math.floor(Date.now() / 3_600_000) * 3_600_000;
    const ahead: StationForecast | null = s
      ? { station: s.name, from: new Date(from).toISOString(), q50: Array.from({ length: 24 }, (_, i) => Math.round(sampleAir(s.lat, s.lon, from + (i + 1) * 3_600_000) * s.k)) }
      : null;
    const { assessment, forecast } = refreshGround(readings, series, prevBias, new Date(), ahead);
    // The same alert rule as the real air job.
    const decision = decideAirAlert(g.alertMemory ? (JSON.parse(g.alertMemory) as AirAlertMemory) : null, g.name, assessment, forecast);
    patch('Ground', {
      id: g.id,
      forecast: forecast ? JSON.stringify(forecast) : null,
      latest: JSON.stringify(assessment),
      readings: JSON.stringify(readings),
      cleanestHours: JSON.stringify(cleanestHours(history)),
      latestAt: now(),
      alertMemory: JSON.stringify(decision.memory),
    });
    if (decision.send) insert('Alert', { source: 'air', title: decision.send.title, body: decision.send.body, refId: g.id, read: false });
  }
  return true;
}

function claimBundle({ bundleId, needId, claimedFor }: { bundleId: string; needId?: string; claimedFor?: number }) {
  const b = table('Bundle').find((r) => r.id === bundleId);
  if (!b || b.status !== 'AVAILABLE') return { data: null, errors: [{ message: 'Someone else already claimed this bundle.' }] };
  return {
    data: patch('Bundle', { id: bundleId, status: 'CLAIMED', claimedBy: LOCAL_USER, claimedAt: now(), needId: needId ?? null, claimedFor: claimedFor ?? null }),
    errors: undefined,
  };
}

/** The claim sweep, as the scheduled job runs it: lapsed claims go back, and their volunteer is told. */
function sweepClaims() {
  const names: Record<string, string> = { blanket: 'blankets', jacket: 'jackets', sweater: 'sweaters', socks: 'pairs of socks', cap: 'caps', mattress: 'mattresses', durrie: 'durries', other: 'items' };
  for (const b of table('Bundle').filter((r) => isLapsed(r.status, r.claimedAt))) {
    // patch() changes the row in place: note who held it first.
    const heldBy = b.claimedBy;
    patch('Bundle', { id: b.id, status: 'AVAILABLE', claimedBy: null, claimedAt: null, needId: null, claimedFor: null });
    if (heldBy !== LOCAL_USER) continue;
    const point = table('CollectionPoint').find((p) => p.id === b.pointId);
    insert('Alert', {
      source: 'relief',
      title: 'Your pickup went back for others',
      body: `${b.quantity} ${names[b.kind] ?? 'items'} at ${point?.name ?? 'the collection point'} weren't marked delivered within ${CLAIM_HOLD_H} hours, so other volunteers can take them now. Claim them again if you still have them.`,
      refId: b.id,
      read: false,
    });
  }
}

function releaseBundle({ bundleId, delivered, slip }: { bundleId: string; delivered?: boolean; slip?: string | null }) {
  const b = table('Bundle').find((r) => r.id === bundleId);
  if (!b || b.status !== 'CLAIMED' || b.claimedBy !== LOCAL_USER) {
    return { data: null, errors: [{ message: 'You are not holding this bundle.' }] };
  }
  if (delivered && b.needId) {
    const need = table('Need').find((n) => n.id === b.needId);
    if (need) patch('Need', { id: need.id, fulfilled: (need.fulfilled ?? 0) + b.quantity });
  }
  const next = delivered
    ? { status: 'DELIVERED', ...(slip ? { slip: slip.slice(0, 40) } : {}) }
    : { status: 'AVAILABLE', claimedBy: null, claimedAt: null, needId: null };
  return { data: patch('Bundle', { id: bundleId, ...next }), errors: undefined };
}

function seed() {
  if (table('Trip').length) return;

  // ---- Fog Watch: one connection already lost, one tight, one easy ----
  insert('Trip', {
    label: 'Home for the holidays',
    first: { trainNo: '12560', from: 'New Delhi', to: 'Kanpur Central', scheduledDep: at(-240), scheduledArr: at(70), delayMin: 40, delayUpdatedAt: at(-12) },
    // Real trains, each running this way through these stations in the timetable, so the map draws their track.
    second: { trainNo: '12554', from: 'Kanpur Central', to: 'Gorakhpur Jn', scheduledDep: at(120), scheduledArr: at(520) },
    transferMin: 15,
    alternatives: [
      { trainNo: '12556', scheduledDep: at(185) },
      { trainNo: '19037', scheduledDep: at(260) },
    ],
    active: true,
  });
  insert('Trip', {
    label: 'Back to campus',
    first: { trainNo: '14235', from: 'Varanasi Jn', to: 'Lucknow', scheduledDep: at(-150), scheduledArr: at(150), delayMin: 20, delayUpdatedAt: at(-45) },
    second: { trainNo: '12229', from: 'Lucknow', to: 'Moradabad', scheduledDep: at(205), scheduledArr: at(520) },
    transferMin: 20,
    alternatives: [{ trainNo: '14205', scheduledDep: at(330) }],
    active: true,
  });
  insert('Trip', {
    label: 'Weekend trip',
    first: { trainNo: '12002', from: 'New Delhi', to: 'Agra Cantt', scheduledDep: at(600), scheduledArr: at(720), delayMin: 0, delayUpdatedAt: at(-2) },
    second: { trainNo: '12965', from: 'Agra Cantt', to: 'Jaipur', scheduledDep: at(780), scheduledArr: at(1000) },
    transferMin: 10,
    alternatives: [],
    active: true,
  });

  // Three other riders on 14235 reported it running later than this rider's
  // last word; the newest worked it out from their phone on the train.
  for (const [i, [delayMin, ago]] of ([[40, 6], [40, 11], [35, 17]] as const).entries()) {
    insert('DelayReport', { owner: `rider-${i}`, rider: `r-sample-${i}`, trainNo: '14235', delayMin, reportedAt: at(-ago), onboard: i === 0 });
  }

  // Earlier nights on 12560, from riders who haven't reported since.
  for (const [i, [delayMin, ago]] of ([[95, 24 * 60 + 40], [130, 48 * 60 + 20], [55, 72 * 60 + 10], [80, 96 * 60]] as const).entries()) {
    insert('DelayReport', { owner: `rider-old-${i}`, rider: `r-old-${i}`, trainNo: '12560', delayMin, reportedAt: at(-ago) });
  }

  // ---- Clear Air: three grounds across the city ----
  insert('Ground', { name: 'North Campus ground', lat: 28.6880, lon: 77.2100 });
  insert('Ground', { name: 'Lodhi Garden lawn', lat: 28.5933, lon: 77.2197 });
  insert('Ground', { name: 'Dwarka Sector 11', lat: 28.5921, lon: 77.0460 });
  refreshAir();
  // The latest twice-daily air report, as the air-report job sent it at 7 AM or 6 PM.
  {
    const lastSlot = (() => {
      const ist = new Date(Date.now() + 5.5 * 3_600_000);
      const day = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - 5.5 * 3_600_000;
      const h = ist.getUTCHours();
      return h >= 18 ? day + 18 * 3_600_000 : h >= 7 ? day + 7 * 3_600_000 : day - 6 * 3_600_000;
    })();
    const report = playReport(
      table('Ground').map((g) => ({ name: g.name, forecast: g.forecast ? (JSON.parse(g.forecast) as AirForecast) : null })),
      lastSlot,
    );
    if (report) insert('Alert', { source: 'air', title: report.title, body: report.body, read: false, createdAt: new Date(lastSlot).toISOString() });
  }

  // ---- Blanket Run: three drop-off points, three shelters, one run under way ----
  const p1 = insert('CollectionPoint', { name: 'Community hall, Lajpat Nagar', lat: 28.5677, lon: 77.2433, hours: { days: [6, 0], open: '10:00', close: '18:00' } });
  const p2 = insert('CollectionPoint', { name: 'College gate, North Campus', lat: 28.6889, lon: 77.2095, hours: { days: [1, 2, 3, 4, 5], open: '09:00', close: '17:00' } });
  const p3 = insert('CollectionPoint', { name: 'Gurudwara, Rajouri Garden', lat: 28.6415, lon: 77.1209, hours: { days: [0, 1, 2, 3, 4, 5, 6], open: '07:00', close: '21:00' } });
  // Requests at real government night shelters (ids from public/shelters.json).
  const s1 = { id: 'dusib-010' }; // Nizamuddin Basti
  const s2 = { id: 'dusib-027' }; // Kashmere Gate
  const s3 = { id: 'dusib-011' }; // Fatehpuri, Old Delhi station
  const n1 = insert('Need', { shelterId: s1.id, kind: 'blanket', quantity: 30, fulfilled: 12, createdAt: at(-30 * 60) });
  insert('Need', { shelterId: s2.id, kind: 'blanket', quantity: 15, fulfilled: 0, createdAt: at(-6 * 60) });
  const n3 = insert('Need', { shelterId: s2.id, kind: 'jacket', quantity: 10, fulfilled: 0, size: 'adult', createdAt: at(-6 * 60) });
  insert('Need', { shelterId: s3.id, kind: 'sweater', quantity: 20, fulfilled: 20 });
  insert('Need', { shelterId: s3.id, kind: 'cap', quantity: 25, fulfilled: 0, size: 'child', createdAt: at(-50 * 60) });
  insert('Bundle', { pointId: p1.id, kind: 'blanket', quantity: 25, status: 'AVAILABLE' });
  insert('Bundle', { pointId: p1.id, kind: 'jacket', quantity: 6, status: 'AVAILABLE' });
  insert('Bundle', { pointId: p1.id, kind: 'blanket', quantity: 12, status: 'DELIVERED', claimedBy: 'another-volunteer', needId: n1.id });
  insert('Bundle', { pointId: p2.id, kind: 'blanket', quantity: 18, status: 'AVAILABLE' });
  insert('Bundle', { pointId: p2.id, kind: 'jacket', quantity: 6, status: 'CLAIMED', claimedBy: LOCAL_USER, claimedAt: at(-18), needId: n3.id });
  insert('Bundle', { pointId: p2.id, kind: 'socks', quantity: 40, status: 'CLAIMED', claimedBy: 'another-volunteer', claimedAt: at(-30) });
  insert('Bundle', { pointId: p3.id, kind: 'cap', quantity: 30, status: 'AVAILABLE' });
  insert('Bundle', { pointId: p3.id, kind: 'sweater', quantity: 20, status: 'DELIVERED', claimedBy: 'another-volunteer' });
  // Your own winter so far: blankets handed in at a shelter two nights ago, and a run carried last night.
  insert('Bundle', { pointId: 'dusib-005', kind: 'blanket', quantity: 8, status: 'DELIVERED', createdAt: at(-50 * 60) });
  insert('Bundle', { pointId: p1.id, kind: 'sweater', quantity: 15, status: 'DELIVERED', claimedBy: LOCAL_USER, needId: 'done-earlier', slip: '4127', createdAt: at(-26 * 60) });
  // Claimed this afternoon and never delivered: the sweep hands it back.
  insert('Bundle', { pointId: p3.id, kind: 'sweater', quantity: 10, status: 'CLAIMED', claimedBy: LOCAL_USER, claimedAt: at(-200) });
  sweepClaims();

  checkTrips();
  // The fog alerts went out when the latest word on the first train came in.
  for (const a of table('Alert').filter((r) => r.source === 'fog')) {
    const trip = table('Trip').find((r) => r.id === a.refId);
    if (!trip) continue;
    const heard = [trip.first.delayUpdatedAt, ...table('DelayReport').filter((d) => d.trainNo === trip.first.trainNo).map((d) => d.reportedAt)];
    a.createdAt = heard.filter(Boolean).sort().pop() ?? a.createdAt;
  }

  // Alerts from the other parts of the app, the way the background jobs word them.
  const worst = table('Ground')
    .map((g) => ({ id: g.id as string, name: g.name as string, pm25: JSON.parse(g.latest ?? 'null')?.pm25 as number | undefined }))
    .filter((g) => g.pm25 != null)
    .sort((a, b) => b.pm25! - a.pm25!)[0];
  if (worst) {
    const pm = worst.pm25!;
    const band = categorise(pm).toLowerCase();
    insert('Alert', pm > 90
      ? { source: 'air', title: `Smog at ${worst.name}`, body: `AQI ${aqiFromPm25(pm)}, ${band}. Check the cleaner hours before heading out.`, refId: worst.id, read: false, createdAt: at(-38) }
      : { source: 'air', title: 'The air has cleared for now', body: `Even ${worst.name} is at AQI ${aqiFromPm25(pm)}, ${band}. A good window to get outside.`, refId: worst.id, read: false, createdAt: at(-38) });
  }
  insert('Alert', { source: 'relief', title: 'Kashmere Gate is short of blankets', body: '15 blankets needed tonight; 43 are waiting at drop-off points.', refId: s2.id, read: false, createdAt: at(-6 * 60 + 5) });
}

export function createLocalClient() {
  seed();
  setInterval(sweepClaims, 60_000);
  const models = new Proxy({} as Record<string, ReturnType<typeof model>>, {
    get: (cache, name: string) => (cache[name] ??= model(name)),
  });
  return {
    models,
    queries: {
      checkTrips: async () => ({ data: checkTrips() }),
      refreshAir: async () => ({ data: refreshAir() }),
      monitorWeek: async ({ stationId }: { stationId: string }) => ({ data: monitorWeek(stationId) }),
    },
    mutations: {
      claimBundle: async (args: { bundleId: string; needId?: string; claimedFor?: number }) => claimBundle(args),
      releaseBundle: async (args: { bundleId: string; delivered?: boolean; slip?: string | null }) => releaseBundle(args),
      holdBundle: async ({ bundleId }: { bundleId: string }) => {
        const b = table('Bundle').find((r) => r.id === bundleId);
        if (!b || b.status !== 'CLAIMED' || b.claimedBy !== LOCAL_USER) return { data: null, errors: [{ message: 'You are no longer holding this bundle.' }] };
        return { data: patch('Bundle', { id: bundleId, claimedAt: now() }), errors: undefined };
      },
      retargetBundle: async ({ bundleId, needId, claimedFor }: { bundleId: string; needId: string; claimedFor?: number }) => {
        const b = table('Bundle').find((r) => r.id === bundleId);
        if (!b || b.status !== 'CLAIMED' || b.claimedBy !== LOCAL_USER) return { data: null, errors: [{ message: 'You are not holding this bundle.' }] };
        return { data: patch('Bundle', { id: bundleId, needId, claimedFor: claimedFor ?? null }), errors: undefined };
      },
    },
  };
}
