import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assessConnection, shouldAlert, staleness } from './fog.ts';
import { assessGround, categorise, cleanestHours, rankGrounds } from './air.ts';
import { findVagueQuantities, flagVagueness, segmentsFromTranscribe } from './recipe.ts';
import { remainingNeed, suggestPickups } from './relief.ts';
import { structureFromText } from './recipe-rules.ts';
import { bestWindows, biasFactor, buildAirForecast, fogLevel, valueAt, valueAtSmooth } from './forecast.ts';
import { pointAlong, smoothPath, whereAt } from './route.ts';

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

test('forecast: IMD fog levels', () => {
  assert.equal(fogLevel(30), 'very dense');
  assert.equal(fogLevel(150), 'dense');
  assert.equal(fogLevel(400), 'moderate');
  assert.equal(fogLevel(800), 'shallow');
  assert.equal(fogLevel(5000), 'none');
});

test('fog: dense fog forecast widens doubt when no fresh report exists', () => {
  const base = {
    first: { trainNo: 'A', from: 'X', to: 'Y', scheduledDep: t(0), scheduledArr: t(60) },
    second: { trainNo: 'B', from: 'Y', to: 'Z', scheduledDep: t(100), scheduledArr: t(200) },
    transferMin: 10,
  };
  const clear = assessConnection(base, now);
  const foggy = assessConnection({ ...base, fog: [{ place: 'Y', at: t(60), visibilityM: 120 }] }, now);
  assert.equal(clear.level, 'safe'); // 30 spare, 15 doubt
  assert.equal(foggy.uncertaintyMin, 35);
  assert.equal(foggy.level, 'tight');
  assert.match(foggy.message, /Dense fog forecast at Y/);
  // A fresh delay report already reflects the fog.
  const reported = assessConnection(
    { ...base, first: { ...base.first, delayMin: 0, delayUpdatedAt: t(0) }, fog: [{ place: 'Y', at: t(60), visibilityM: 120 }] },
    now,
  );
  assert.equal(reported.uncertaintyMin, 0);
});

test('forecast: nearest hour lookup', () => {
  const s = [{ at: t(0), value: 1 }, { at: t(60), value: 2 }];
  assert.equal(valueAt(s, t(50)), 2);
  assert.equal(valueAt(s, t(300)), undefined);
});

test('forecast: bias factor is clamped', () => {
  assert.equal(biasFactor(200, 100), 2);
  assert.equal(biasFactor(900, 100), 3);
  assert.equal(biasFactor(null, 100), 1);
});

test('forecast: best daytime windows, non-overlapping, cleanest first', () => {
  // now = 06:00 UTC = 11:30 IST. Build 36 hourly points with a dip at 14:00-16:00 IST.
  const series = Array.from({ length: 36 }, (_, i) => {
    const at = new Date(Date.parse('2026-12-18T06:30:00Z') + i * 3_600_000).toISOString(); // 12:00 IST onwards
    const h = new Date(Date.parse(at) + 5.5 * 3_600_000).getUTCHours();
    return { at, value: h >= 14 && h < 16 ? 80 : 200 };
  });
  const w = bestWindows(series, { now, take: 2 });
  assert.equal(w.length, 2);
  assert.equal(w[0].pm25, 80);
  const startIst = new Date(Date.parse(w[0].start) + 5.5 * 3_600_000).getUTCHours();
  assert.equal(startIst, 14);
  // No window may run past 7 PM IST.
  for (const x of w) assert.ok(new Date(Date.parse(x.end) + 5.5 * 3_600_000).getUTCHours() <= 19);
});

test('forecast: built forecast applies station bias to next 24h', () => {
  const series = Array.from({ length: 48 }, (_, i) => ({ at: t(i * 60), value: 100 }));
  const f = buildAirForecast(series, 150, now);
  assert.equal(f.factor, 1.5);
  assert.equal(f.next24[0].value, 150);
  assert.equal(f.next24.length, 24);
});

const HALWA =
  'Pehle 1 kg gajar ko ghis lijiye. Phir kadhai mein 2 chammach ghee garam karo. ' +
  'Gajar daal ke bhuno jab tak gajar naram na ho jaye. Ab aadha litre doodh daalo aur pakao. ' +
  'Cheeni andaaz se daal do, aur thodi si elaichi. Haan. Pakate raho until the ghee separates from the sides.';

test('recipe rules: steps, ingredients with amounts, and vague ones flagged', () => {
  const r = structureFromText('Gajar ka halwa', HALWA);
  assert.equal(r.method, 'rules');
  const by = Object.fromEntries(r.ingredients.map((i) => [i.item.split(' ')[0], i]));
  assert.equal(by.Carrots.amount, '1 kg');
  assert.equal(by.Ghee.amount, '2 chammach');
  assert.equal(by.Milk.amount, 'aadha litre');
  assert.equal(by.Sugar.vague, true);
  assert.equal(by.Sugar.amount, 'andaaz se');
  assert.equal(by.Cardamom.amount, 'thodi si');
  // "daal do" is the verb "put in", not lentils.
  assert.equal(by.Lentils, undefined);
  // "Haan." is folded into the previous step rather than standing alone.
  assert.ok(r.steps.every((s) => s.instruction.split(/\s+/).length >= 4));
  assert.deepEqual(r.steps.map((s) => s.order), r.steps.map((_, i) => i + 1));
});

test('recipe rules: cues and ask-the-cook per step', () => {
  const r = structureFromText('Halwa', HALWA);
  const bhuno = r.steps.find((s) => /bhuno/.test(s.instruction))!;
  assert.deepEqual(bhuno.cues, ['jab tak gajar naram na ho jaye']);
  const cheeni = r.steps.find((s) => /Cheeni/.test(s.instruction))!;
  assert.deepEqual(cheeni.askTheCook.sort(), ['andaaz se', 'thodi si']);
  const last = r.steps[r.steps.length - 1];
  assert.ok(last.cues.some((c) => c.startsWith('until the ghee separates')));
});

test('recipe rules: timed segments keep start times', () => {
  const r = structureFromText('Halwa', [
    { startSec: 0, endSec: 5, text: 'Pehle gajar ko achhe se ghis lijiye.' },
    { startSec: 42, endSec: 50, text: 'Phir ghee garam karke gajar bhuno.' },
  ]);
  assert.deepEqual(r.steps.map((s) => s.startSec), [0, 42]);
});

test('recipe rules: Hindi dictation in Devanagari', () => {
  const r = structureFromText(
    'गाजर का हलवा',
    'पहले एक किलो गाजर कद्दूकस कर लीजिए। फिर कढ़ाई में दो चम्मच घी गरम करो। गाजर डाल के भूनो जब तक गाजर नरम न हो जाए। चीनी अंदाज़ से डाल दो और थोड़ी सी इलायची।',
  );
  const by = Object.fromEntries(r.ingredients.map((i) => [i.item.split(' ')[0], i]));
  assert.equal(by.Carrots.amount, 'एक किलो');
  assert.equal(by.Ghee.amount, 'दो चम्मच');
  assert.equal(by.Sugar.vague, true);
  assert.equal(by.Cardamom.amount, 'थोड़ी सी');
  assert.equal(by.Lentils, undefined); // डाल (put in) is not दाल (lentils)
  assert.equal(r.steps.length, 4);
  assert.deepEqual(r.steps[2].cues, ['जब तक गाजर नरम न हो जाए']);
});

test('recipe rules: decimals are not sentence breaks', () => {
  const r = structureFromText('Kheer', 'Ek bartan mein 1.5 litre doodh ubaalo. Phir chawal daalo aur pakao.');
  assert.equal(r.ingredients.find((i) => i.item.startsWith('Milk'))?.amount, '1.5 litre');
  assert.equal(r.steps.length, 2);
});

test('recipe rules: in "jab X tab Y" only X is the cue', () => {
  const r = structureFromText('Poha', 'Do cup poha dho lo. Rai daalo, jab rai chatakne lage tab pyaaz daalo.');
  assert.deepEqual(r.steps[1].cues, ['jab rai chatakne lage']);
  assert.equal(r.ingredients.find((i) => i.item.includes('poha'))?.amount, 'Do cup');
});

test('forecast: smooth lookup blends between hours', () => {
  const s = [{ at: t(0), value: 100 }, { at: t(60), value: 200 }];
  assert.equal(valueAtSmooth(s, Date.parse(t(15))), 125);
  assert.equal(valueAtSmooth(s, Date.parse(t(60))), 200);
  assert.equal(valueAtSmooth(s, Date.parse(t(100))), 200);
  assert.equal(valueAtSmooth(s, Date.parse(t(400))), undefined);
});

test('route: smooth path passes through every stop', () => {
  const stops: [number, number][] = [[28.64, 77.22], [26.45, 80.35], [26.76, 83.37]];
  const { points, stopIndex } = smoothPath(stops, 16);
  stopIndex.forEach((idx, i) => {
    assert.ok(Math.abs(points[idx][0] - stops[i][0]) < 1e-9 && Math.abs(points[idx][1] - stops[i][1]) < 1e-9);
  });
  // Two stops bend into an arc rather than a straight line.
  const arc = smoothPath([[28, 77], [28, 79]], 8).points;
  assert.notEqual(arc[4][0], 28);
});

test('route: point along a path, by distance', () => {
  const p = pointAlong([[0, 0], [0, 1], [0, 3]], 0.5);
  assert.ok(Math.abs(p[1] - 1.5) < 1e-9);
});

test('route: traveller waits at the change between trains', () => {
  const legs = [{ trainNo: 'A', dep: 0, arr: 100 }, { trainNo: 'B', dep: 150, arr: 250 }];
  assert.deepEqual(whereAt(legs, 50), { leg: 0, frac: 0.5, trainNo: 'A', moving: true });
  assert.deepEqual(whereAt(legs, 120), { leg: 1, frac: 0, trainNo: 'B', moving: false });
  assert.equal(whereAt(legs, 300).frac, 1);
});

test('fog: a direct train is judged by how late it gets in', () => {
  const now = new Date('2026-12-18T08:00:00Z');
  const first = { trainNo: '12560', from: 'New Delhi', to: 'Indore', scheduledDep: '2026-12-18T08:00:00Z', scheduledArr: '2026-12-18T18:00:00Z' };
  const fresh = now.toISOString();
  const onTime = assessConnection({ first: { ...first, delayMin: 0, delayUpdatedAt: fresh } }, now);
  assert.equal(onTime.level, 'safe');
  assert.equal(onTime.lateMin, 0);
  assert.match(onTime.message, /should reach Indore/);
  assert.equal(assessConnection({ first: { ...first, delayMin: 35, delayUpdatedAt: fresh } }, now).level, 'tight');
  assert.equal(assessConnection({ first: { ...first, delayMin: 90, delayUpdatedAt: fresh } }, now).level, 'missed');
  // Never reported, and dense fog on the way: doubt alone makes it "may run late".
  const foggy = assessConnection({ first, fog: [{ place: 'Indore', at: first.scheduledArr, visibilityM: 80 }] }, now);
  assert.equal(foggy.level, 'tight');
});

test('air: PM2.5 to India AQI follows the national breakpoints', async () => {
  const { aqiFromPm25 } = await import('./air.ts');
  assert.equal(aqiFromPm25(0), 0);
  assert.equal(aqiFromPm25(30), 50);
  assert.equal(aqiFromPm25(60), 100);
  assert.equal(aqiFromPm25(90), 200);
  assert.equal(aqiFromPm25(120), 300);
  assert.equal(aqiFromPm25(250), 400);
  assert.equal(aqiFromPm25(105), 250);
  assert.equal(aqiFromPm25(900), 500);
});

import { findTimers, prettyNumber, scaleAmount, servingCount } from './kitchen.ts';

test('timers are found in spoken steps', () => {
  assert.deepEqual(findTimers('Bhuno 8-10 minute tak, phir dhak do'), [{ label: '8-10 minute', seconds: 600 }]);
  assert.equal(findTimers('das minat pakao')[0].seconds, 600);
  assert.equal(findTimers('Simmer for 1 hour')[0].seconds, 3600);
  assert.equal(findTimers('Add 2 cups of milk').length, 0);
});

test('amounts scale and keep their units', () => {
  assert.equal(scaleAmount('1 1/2 cups', 2), '3 cups');
  assert.equal(scaleAmount('½ kg', 3), '1½ kg');
  assert.equal(scaleAmount('2-3 tbsp', 2), '4–6 tbsp');
  assert.equal(scaleAmount('thoda sa', 2), 'thoda sa');
  assert.equal(scaleAmount('1 kg', 2), '2 kg');
  assert.equal(prettyNumber(0.333), '⅓');
  assert.equal(servingCount('serves 4 people'), 4);
});

import { remainingNeed as remaining } from './relief.ts';

test('clothes dropped at the shelter count toward its request', () => {
  const need = { id: 'n1', shelterId: 'dusib-007', kind: 'blanket' as const, quantity: 20, fulfilled: 5 };
  const bundles = [
    { id: 'b1', pointId: 'dusib-007', kind: 'blanket' as const, quantity: 6, status: 'DELIVERED' as const, needId: 'n1' },
    { id: 'b2', pointId: 'p1', kind: 'blanket' as const, quantity: 4, status: 'CLAIMED' as const, needId: 'n1' },
    // Delivered through a pickup: already in `fulfilled`, so not counted twice.
    { id: 'b3', pointId: 'p1', kind: 'blanket' as const, quantity: 5, status: 'DELIVERED' as const, needId: 'n1' },
  ];
  assert.equal(remaining(need, bundles), 5);
});
