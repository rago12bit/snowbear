import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assessConnection, shouldAlert, staleness } from './fog.ts';
import { assessGround, categorise, cleanestHours, rankGrounds } from './air.ts';
import { findVagueQuantities, flagVagueness, segmentsFromTranscribe } from './recipe.ts';
import { remainingNeed, suggestPickups } from './relief.ts';

const now = new Date('2026-12-18T06:00:00Z');
const t = (min: number) => new Date(now.getTime() + min * 60_000).toISOString();

test('fog: comfortable connection is safe', () => {
  const r = assessConnection(
    {
      first: { trainNo: 'A', from: 'X', to: 'Y', scheduledDep: t(0), scheduledArr: t(60), delayMin: 0, delayUpdatedAt: t(0) },
      second: { trainNo: 'B', from: 'Y', to: 'Z', scheduledDep: t(100), scheduledArr: t(200) },
      transferMin: 10,
    },
    now,
  );
  assert.equal(r.level, 'safe');
  assert.equal(r.bufferMin, 30);
});

test('fog: stale delay report turns a decent buffer tight', () => {
  const r = assessConnection(
    {
      first: { trainNo: 'A', from: 'X', to: 'Y', scheduledDep: t(0), scheduledArr: t(60), delayMin: 5, delayUpdatedAt: t(-60) },
      second: { trainNo: 'B', from: 'Y', to: 'Z', scheduledDep: t(95), scheduledArr: t(200) },
      transferMin: 10,
    },
    now,
  );
  assert.equal(r.bufferMin, 20);
  assert.equal(r.uncertaintyMin, 18);
  assert.equal(r.level, 'tight');
});

test('fog: missed connection suggests the next workable train', () => {
  const r = assessConnection(
    {
      first: { trainNo: 'A', from: 'X', to: 'Y', scheduledDep: t(0), scheduledArr: t(60), delayMin: 45, delayUpdatedAt: t(0) },
      second: { trainNo: 'B', from: 'Y', to: 'Z', scheduledDep: t(90), scheduledArr: t(200) },
      transferMin: 10,
      alternatives: [
        { trainNo: 'C', scheduledDep: t(120) },
        { trainNo: 'D', scheduledDep: t(150) },
      ],
    },
    now,
  );
  assert.equal(r.level, 'missed');
  assert.equal(r.nextOption?.trainNo, 'C');
});

test('fog: never-reported leg gets flat doubt; alerts only on worsening', () => {
  assert.equal(staleness({}, now), 15);
  assert.equal(shouldAlert(undefined, 'tight'), true);
  assert.equal(shouldAlert('tight', 'tight'), false);
  assert.equal(shouldAlert('tight', 'missed'), true);
  assert.equal(shouldAlert('missed', 'tight'), false);
  assert.equal(shouldAlert(undefined, 'safe'), false);
});

test('air: NAQI bands', () => {
  assert.equal(categorise(25), 'Good');
  assert.equal(categorise(95), 'Poor');
  assert.equal(categorise(300), 'Severe');
});

test('air: near fresh station dominates a far stale one', () => {
  const a = assessGround(
    [
      { stationId: '1', stationName: 'Near', pm25: 80, distanceKm: 0.5, measuredAt: t(-10) },
      { stationId: '2', stationName: 'Far', pm25: 300, distanceKm: 12, measuredAt: t(-300) },
    ],
    now,
  );
  assert.equal(a.confidence, 'high');
  assert.ok(a.pm25! < 90, `expected near reading to dominate, got ${a.pm25}`);
});

test('air: only a distant old reading means low confidence', () => {
  const a = assessGround([{ stationId: '2', stationName: 'Far', pm25: 40, distanceKm: 8, measuredAt: t(-240) }], now);
  assert.equal(a.confidence, 'low');
});

test('air: confident moderate ranks above guessed good', () => {
  const ranked = rankGrounds([
    { name: 'guess', assessment: { ...assessGround([], now), pm25: 50, confidence: 'low' as const } },
    { name: 'sure', assessment: { ...assessGround([], now), pm25: 70, confidence: 'high' as const } },
  ]);
  assert.equal(ranked[0].name, 'sure');
});

test('air: cleanest hours bucket by IST', () => {
  const hrs = cleanestHours([
    { at: '2026-12-17T09:30:00Z', pm25: 60 }, // 15:00 IST
    { at: '2026-12-17T23:40:00Z', pm25: 300 }, // 05:10 IST
  ]);
  assert.deepEqual(hrs[0], { hour: 15, pm25: 60 });
  assert.equal(hrs[1].hour, 5);
});

test('recipe: finds Hinglish vague amounts', () => {
  assert.deepEqual(findVagueQuantities('Ab thoda sa ghee daalo, aur cheeni andaaz se'), ['thoda sa', 'andaaz se']);
});

test('recipe: flags ingredients without amounts', () => {
  const r = flagVagueness({
    title: 'Halwa',
    ingredients: [{ item: 'carrots', amount: '1 kg' }, { item: 'ghee' }],
    steps: [{ order: 1, instruction: 'Add a pinch of cardamom', cues: [], askTheCook: [] }],
  });
  assert.equal(r.ingredients[0].vague, false);
  assert.equal(r.ingredients[1].vague, true);
  assert.deepEqual(r.steps[0].askTheCook, ['a pinch']);
});

test('recipe: transcribe items group into timed segments', () => {
  const segs = segmentsFromTranscribe({
    results: {
      items: [
        { type: 'pronunciation', start_time: '1.0', end_time: '1.4', alternatives: [{ content: 'Gajar' }] },
        { type: 'pronunciation', start_time: '1.5', end_time: '2.0', alternatives: [{ content: 'kaddukas' }] },
        { type: 'punctuation', alternatives: [{ content: '.' }] },
        { type: 'pronunciation', start_time: '3.0', end_time: '3.5', alternatives: [{ content: 'Ghee' }] },
      ],
    },
  });
  assert.equal(segs.length, 2);
  assert.equal(segs[0].text, 'Gajar kaddukas.');
  assert.equal(segs[1].startSec, 3);
});

test('relief: nearest bundles fill a need, each used once', () => {
  const points = [
    { id: 'p1', name: 'Near point', lat: 28.61, lon: 77.2 },
    { id: 'p2', name: 'Far point', lat: 28.9, lon: 77.5 },
  ];
  const shelters = [{ id: 's1', name: 'Shelter', lat: 28.62, lon: 77.21 }];
  const out = suggestPickups(
    [
      { id: 'b1', pointId: 'p2', kind: 'blanket', quantity: 10, status: 'AVAILABLE' },
      { id: 'b2', pointId: 'p1', kind: 'blanket', quantity: 10, status: 'AVAILABLE' },
      { id: 'b3', pointId: 'p1', kind: 'blanket', quantity: 10, status: 'CLAIMED' },
    ],
    [{ id: 'n1', shelterId: 's1', kind: 'blanket', quantity: 10, fulfilled: 0 }],
    points,
    shelters,
  );
  assert.equal(out.length, 1);
  assert.equal(out[0].bundleId, 'b2');
});

test('relief: pickups on the way and deliveries reduce what a shelter still needs', () => {
  const need = { id: 'n1', shelterId: 's1', kind: 'blanket' as const, quantity: 30, fulfilled: 10 };
  const bundles = [
    { id: 'b1', pointId: 'p1', kind: 'blanket' as const, quantity: 8, status: 'CLAIMED' as const, needId: 'n1' },
    { id: 'b2', pointId: 'p1', kind: 'blanket' as const, quantity: 50, status: 'CLAIMED' as const, needId: 'other' },
  ];
  assert.equal(remainingNeed(need, bundles), 12);
  assert.equal(remainingNeed({ ...need, fulfilled: 40 }, []), 0);
});

test('relief: a fully covered need gets no suggestions', () => {
  const out = suggestPickups(
    [
      { id: 'b1', pointId: 'p1', kind: 'blanket', quantity: 10, status: 'CLAIMED', needId: 'n1' },
      { id: 'b2', pointId: 'p1', kind: 'blanket', quantity: 10, status: 'AVAILABLE' },
    ],
    [{ id: 'n1', shelterId: 's1', kind: 'blanket', quantity: 10, fulfilled: 0 }],
    [{ id: 'p1', name: 'P', lat: 28.6, lon: 77.2 }],
    [{ id: 's1', name: 'S', lat: 28.61, lon: 77.21 }],
  );
  assert.equal(out.length, 0);
});
