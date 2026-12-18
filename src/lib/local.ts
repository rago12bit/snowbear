// In-browser stand-in for the backend, used when amplify_outputs.json is
// missing. Same shapes as the real data client for the calls the app makes,
// seeded with sample data. Nothing leaves the browser; a reload resets it.

import { assessConnection, shouldAlert, type RiskLevel } from '../../shared/fog';
import { assessGround, cleanestHours, haversineKm, type Reading } from '../../shared/air';
import { flagVagueness, type StructuredRecipe } from '../../shared/recipe';
import { structureFromText } from '../../shared/recipe-rules';
import { buildAirForecast, type FogPoint } from '../../shared/forecast';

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
  const row: Row = { owner: LOCAL_USER, ...input, id: input.id ?? uid(), createdAt: now(), updatedAt: now() };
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
    // Sample visibility: thick fog at the interchange on the first trip, clear elsewhere.
    const fog: FogPoint[] = [
      { place: trip.first.from, at: trip.first.scheduledDep, visibilityM: 2400 },
      { place: trip.first.to, at: trip.first.scheduledArr, visibilityM: trip.label === 'Home for the holidays' ? 150 : 6000 },
    ];
    const r = assessConnection({
      first: trip.first,
      second: trip.second,
      transferMin: trip.transferMin,
      alternatives: trip.alternatives ?? [],
      fog,
    });
    const previous = trip.lastLevel as RiskLevel | undefined;
    patch('Trip', {
      id: trip.id,
      lastLevel: r.level,
      lastMessage: r.message,
      checkedAt: now(),
      fogForecast: JSON.stringify(fog),
      fogCheckedAt: now(),
    });
    if (shouldAlert(previous, r.level)) {
      insert('Alert', {
        source: 'fog',
        title: r.level === 'missed' ? 'Connection at risk' : 'Connection getting tight',
        body: r.message,
        refId: trip.id,
        read: false,
      });
    }
  }
  return true;
}

// Fake stations around Delhi with plausible winter PM2.5, some stale.
const STATIONS = [
  { id: 's1', name: 'Anand Vihar', lat: 28.6469, lon: 77.3164, pm25: 312, ageMin: 20 },
  { id: 's2', name: 'ITO', lat: 28.6286, lon: 77.2411, pm25: 241, ageMin: 35 },
  { id: 's3', name: 'Lodhi Road', lat: 28.5918, lon: 77.2273, pm25: 168, ageMin: 15 },
  { id: 's4', name: 'Dwarka Sec 8', lat: 28.5710, lon: 77.0719, pm25: 205, ageMin: 240 },
  { id: 's5', name: 'North Campus', lat: 28.6573, lon: 77.1586, pm25: 189, ageMin: 50 },
  { id: 's6', name: 'Okhla Ph 2', lat: 28.5308, lon: 77.2713, pm25: 226, ageMin: 400 },
];

function refreshAir() {
  for (const g of table('Ground')) {
    const readings: Reading[] = STATIONS.map((s) => ({
      stationId: s.id,
      stationName: s.name,
      pm25: s.pm25,
      distanceKm: haversineKm({ lat: g.lat, lon: g.lon }, s),
      measuredAt: at(-s.ageMin),
    })).filter((r) => r.distanceKm < 25);
    // Three days of hourly history with a typical afternoon dip.
    const history = Array.from({ length: 72 }, (_, i) => {
      const when = new Date(Date.now() - i * 3_600_000);
      const istHour = (when.getUTCHours() + 5.5) % 24;
      const dip = istHour >= 13 && istHour <= 17 ? 0.55 : istHour < 9 ? 1.25 : 1;
      return { at: when.toISOString(), pm25: Math.round(200 * dip) };
    });
    // Sample forecast: smoggy mornings and nights, a clearer afternoon.
    const series = Array.from({ length: 48 }, (_, i) => {
      const when = new Date(Date.now() - 2 * 3_600_000 + i * 3_600_000);
      when.setUTCMinutes(30, 0, 0);
      const ist = (when.getUTCHours() + 5.5) % 24;
      // Winter smog: worst before dawn, clearest mid-afternoon when the air mixes.
      const shape = 1 + 0.55 * Math.cos(((ist - 4) / 24) * 2 * Math.PI);
      return { at: when.toISOString(), value: Math.round(120 * shape + (g.lon - 77) * 40) };
    });
    const assessment = assessGround(readings);
    patch('Ground', {
      id: g.id,
      forecast: JSON.stringify(buildAirForecast(series, assessment.confidence === 'low' ? null : assessment.pm25)),
      latest: JSON.stringify(assessment),
      readings: JSON.stringify(readings),
      cleanestHours: JSON.stringify(cleanestHours(history)),
      latestAt: now(),
    });
  }
  return true;
}

function claimBundle({ bundleId, needId }: { bundleId: string; needId?: string }) {
  const b = table('Bundle').find((r) => r.id === bundleId);
  if (!b || b.status !== 'AVAILABLE') return { data: null, errors: [{ message: 'Someone else already claimed this bundle.' }] };
  return {
    data: patch('Bundle', { id: bundleId, status: 'CLAIMED', claimedBy: LOCAL_USER, claimedAt: now(), needId: needId ?? null }),
    errors: undefined,
  };
}

function releaseBundle({ bundleId, delivered }: { bundleId: string; delivered?: boolean }) {
  const b = table('Bundle').find((r) => r.id === bundleId);
  if (!b || b.status !== 'CLAIMED' || b.claimedBy !== LOCAL_USER) {
    return { data: null, errors: [{ message: 'You are not holding this bundle.' }] };
  }
  if (delivered && b.needId) {
    const need = table('Need').find((n) => n.id === b.needId);
    if (need) patch('Need', { id: need.id, fulfilled: (need.fulfilled ?? 0) + b.quantity });
  }
  const next = delivered
    ? { status: 'DELIVERED' }
    : { status: 'AVAILABLE', claimedBy: null, claimedAt: null, needId: null };
  return { data: patch('Bundle', { id: bundleId, ...next }), errors: undefined };
}

const SAMPLE_RECIPE: StructuredRecipe = {
  title: 'Gajar ka halwa',
  servings: '4 to 5',
  ingredients: [
    { item: 'Red Delhi carrots, grated', amount: '1 kg' },
    { item: 'Full-cream milk', amount: '1 litre' },
    { item: 'Ghee', amount: 'thoda sa' },
    { item: 'Sugar', amount: 'andaaz se' },
    { item: 'Green cardamom, crushed', amount: '4 pods' },
    { item: 'Khoya', amount: '100 g' },
    { item: 'Cashews and raisins' },
  ],
  steps: [
    { order: 1, instruction: "Grate the carrots finely. Don't squeeze out the juice; it carries the flavour.", cues: ['Carrots should be bright orange-red, not pale'], askTheCook: [], startSec: 4 },
    { order: 2, instruction: 'Cook the carrots in milk on medium heat, stirring often.', cues: ['Milk reduces until you can see the bottom of the kadhai when you stir', 'Smells sweet, not scorched'], askTheCook: [], startSec: 31 },
    { order: 3, instruction: 'Add ghee and keep stirring.', cues: ['Ghee starts to separate at the edges'], askTheCook: ['thoda sa'], startSec: 88 },
    { order: 4, instruction: 'Add sugar; the mixture will loosen again, cook it back down.', cues: ['Glossy and holds together on the spoon'], askTheCook: ['andaaz se'], startSec: 120 },
    { order: 5, instruction: 'Crumble in khoya, cardamom, cashews and raisins and cook two more minutes.', cues: ['Khoya melts in and the halwa darkens slightly'], askTheCook: [], startSec: 151 },
  ],
};

function seed() {
  if (table('Trip').length) return;
  insert('Trip', {
    label: 'Home for the holidays',
    first: { trainNo: '12560', from: 'New Delhi', to: 'Kanpur Central', scheduledDep: at(-240), scheduledArr: at(70), delayMin: 40, delayUpdatedAt: at(-12) },
    second: { trainNo: '15004', from: 'Kanpur Central', to: 'Gorakhpur', scheduledDep: at(120), scheduledArr: at(520) },
    transferMin: 15,
    alternatives: [
      { trainNo: '12553', scheduledDep: at(185) },
      { trainNo: '15708', scheduledDep: at(260) },
    ],
    active: true,
  });
  insert('Trip', {
    label: 'Weekend trip',
    first: { trainNo: '12002', from: 'New Delhi', to: 'Agra Cantt', scheduledDep: at(600), scheduledArr: at(720), delayMin: 0, delayUpdatedAt: at(-2) },
    second: { trainNo: '12180', from: 'Agra Cantt', to: 'Jaipur', scheduledDep: at(780), scheduledArr: at(1000) },
    transferMin: 10,
    alternatives: [],
    active: true,
  });

  insert('Ground', { name: 'North Campus ground', lat: 28.6880, lon: 77.2100 });
  insert('Ground', { name: 'Lodhi Garden lawn', lat: 28.5933, lon: 77.2197 });
  insert('Ground', { name: 'Dwarka Sector 11', lat: 28.5921, lon: 77.0460 });
  refreshAir();

  insert('Recipe', { title: 'Gajar ka halwa', cook: 'Dadi', status: 'READY', recipe: JSON.stringify(flagVagueness(SAMPLE_RECIPE)) });

  const p1 = insert('CollectionPoint', { name: 'Community hall, Lajpat Nagar', lat: 28.5677, lon: 77.2433 });
  const p2 = insert('CollectionPoint', { name: 'College gate, North Campus', lat: 28.6889, lon: 77.2095 });
  const s1 = insert('Shelter', { name: 'Night shelter, Sarai Kale Khan', lat: 28.5890, lon: 77.2580 });
  const s2 = insert('Shelter', { name: 'Night shelter, Kashmere Gate', lat: 28.6675, lon: 77.2286 });
  insert('Bundle', { pointId: p1.id, kind: 'blanket', quantity: 25, status: 'AVAILABLE' });
  insert('Bundle', { pointId: p1.id, kind: 'jacket', quantity: 12, status: 'AVAILABLE' });
  insert('Bundle', { pointId: p2.id, kind: 'blanket', quantity: 18, status: 'AVAILABLE' });
  insert('Bundle', { pointId: p2.id, kind: 'socks', quantity: 40, status: 'CLAIMED', claimedBy: 'another-volunteer', claimedAt: at(-30) });
  insert('Need', { shelterId: s1.id, kind: 'blanket', quantity: 30, fulfilled: 0 });
  insert('Need', { shelterId: s2.id, kind: 'blanket', quantity: 15, fulfilled: 0 });
  insert('Need', { shelterId: s2.id, kind: 'jacket', quantity: 10, fulfilled: 0 });

  checkTrips();
}

/** Pretend upload: keep the file in memory and walk the recipe through its stages. */
const blobs = new Map<string, string>();
export async function localUpload(path: string, file: File, onProgress: (pct: number) => void) {
  for (const pct of [20, 55, 85, 100]) {
    await new Promise((r) => setTimeout(r, 150));
    onProgress(pct);
  }
  blobs.set(path, URL.createObjectURL(file));
  const recipeId = path.split('/')[2];
  setTimeout(() => patch('Recipe', { id: recipeId, status: 'STRUCTURING' }), 2500); // after startRecipe
  setTimeout(() => {
    const title = table('Recipe').find((r) => r.id === recipeId)?.title ?? 'Recipe';
    patch('Recipe', {
      id: recipeId,
      status: 'READY',
      recipe: JSON.stringify(flagVagueness({ ...SAMPLE_RECIPE, title: `${title} (sample output)` })),
    });
  }, 5000);
  return path;
}
export const localMediaUrl = (path: string) => blobs.get(path) ?? null;

export function createLocalClient() {
  seed();
  const models = new Proxy({} as Record<string, ReturnType<typeof model>>, {
    get: (cache, name: string) => (cache[name] ??= model(name)),
  });
  return {
    models,
    queries: {
      checkTrips: async () => ({ data: checkTrips() }),
      refreshAir: async () => ({ data: refreshAir() }),
    },
    mutations: {
      claimBundle: async (args: { bundleId: string }) => claimBundle(args),
      releaseBundle: async (args: { bundleId: string; delivered?: boolean }) => releaseBundle(args),
      startRecipe: async ({ recipeId, transcript }: { recipeId: string; transcript?: string }) => {
        const words = transcript?.trim();
        if (!words) {
          patch('Recipe', { id: recipeId, status: 'TRANSCRIBING' });
          return { data: true, errors: undefined };
        }
        // Typed or dictated: the same rule-based write-up the backend falls back to.
        patch('Recipe', { id: recipeId, status: 'STRUCTURING', transcript: words, error: null });
        setTimeout(() => {
          const title = table('Recipe').find((r) => r.id === recipeId)?.title ?? 'Recipe';
          patch('Recipe', {
            id: recipeId,
            status: 'READY',
            recipe: JSON.stringify(flagVagueness(structureFromText(String(title), words))),
          });
        }, 1200);
        return { data: true, errors: undefined };
      },
    },
  };
}
