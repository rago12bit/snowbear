import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assessConnection, decideAlert, predictArrival, shouldAlert, transferDoubt, type ConnectionAssessment } from './fog.ts';
import { assessGround, categorise, chanceUnder, cleanestHours, hourlyFromMeasurements, nowcast, nowcastAt, rankGrounds, stuckHours } from './air.ts';
import { CLAIM_HOLD_H, bedOdds, checkPickup, heldUntil, lapsedClaims, coldLevel, coldWeight, hungarianMax, rankNeeds, remainingNeed, rerouteOptions, suggestPickups, urgencyPerItem } from './relief.ts';
import { STATION_WEIGHT, stationContext, bestWindows, biasFactor, blendStation, buildAirForecast, correctedSeries, correction, fogLevel, refreshGround, updateBias, valueAt, valueAtSmooth } from './forecast.ts';
import { pointAlong, smoothPath, whereAt } from './route.ts';
import { crowdDelay, withCrowd } from './crowd.ts';
import { delayFromPosition, positionAt, timeStops } from './onboard.ts';
import { decideAirAlert } from './airAlert.ts';
import { acceptHit, buildingKey, landmarkKey, placeFromKnown, pointsTo, searchTexts } from './place.ts';

const now = new Date('2026-12-18T06:00:00Z');
const t = (min: number) => new Date(now.getTime() + min * 60_000).toISOString();

test('air: NAQI bands', () => {
  assert.equal(categorise(25), 'Good');
  assert.equal(categorise(95), 'Poor');
  assert.equal(categorise(300), 'Severe');
});

test('air: cleanest hours bucket by IST', () => {
  const hrs = cleanestHours([
    { at: '2026-12-17T09:30:00Z', pm25: 60 }, // 15:00 IST
    { at: '2026-12-17T23:40:00Z', pm25: 300 }, // 05:10 IST
  ]);
  assert.deepEqual(hrs[0], { hour: 15, pm25: 60 });
  assert.equal(hrs[1].hour, 5);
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

test('fog: a platform change takes a range of time, longer at big junctions', () => {
  assert.equal(transferDoubt('Agra Fort', 10), 4);
  assert.equal(transferDoubt('Kanpur Central', 10), 9);
  assert.equal(transferDoubt('Mathura Jn', 40), 17);
  assert.equal(transferDoubt('Agra Fort', 2), 3);
});

test('relief: a pickup learns when its request is withdrawn or covered on the way', () => {
  const mine = { id: 'b1', pointId: 'p1', kind: 'blanket' as const, quantity: 10, status: 'CLAIMED' as const, needId: 'n1' };
  const need = { id: 'n1', shelterId: 's1', kind: 'blanket' as const, quantity: 10, fulfilled: 0 };
  assert.deepEqual(checkPickup(mine, [need], [mine]), { state: 'open' });
  assert.deepEqual(checkPickup(mine, [], [mine]), { state: 'withdrawn' });
  const handedIn = { id: 'b2', pointId: 's1', kind: 'blanket' as const, quantity: 10, status: 'DELIVERED' as const, needId: 'n1' };
  assert.deepEqual(checkPickup(mine, [need], [mine, handedIn]), { state: 'covered' });
  const some = { ...handedIn, quantity: 6 };
  assert.deepEqual(checkPickup(mine, [need], [mine, some]), { state: 'partly', stillNeeded: 4 });
});

test('relief: a load can be sent on to the nearest other shelter asking for it', () => {
  const mine = { id: 'b1', pointId: 'p1', kind: 'blanket' as const, quantity: 10, status: 'CLAIMED' as const, needId: 'n1' };
  const needs = [
    { id: 'n1', shelterId: 's1', kind: 'blanket' as const, quantity: 10, fulfilled: 10 },
    { id: 'n2', shelterId: 's2', kind: 'blanket' as const, quantity: 20, fulfilled: 0 },
    { id: 'n3', shelterId: 's3', kind: 'blanket' as const, quantity: 5, fulfilled: 0 },
    { id: 'n4', shelterId: 's4', kind: 'jacket' as const, quantity: 5, fulfilled: 0 },
  ];
  const shelters = [
    { id: 's1', name: 'One', lat: 28.6, lon: 77.2 },
    { id: 's2', name: 'Two', lat: 28.7, lon: 77.2 },
    { id: 's3', name: 'Three', lat: 28.61, lon: 77.2 },
    { id: 's4', name: 'Four', lat: 28.6, lon: 77.21 },
  ];
  const options = rerouteOptions(mine, needs, [mine], shelters, shelters[0]);
  assert.deepEqual(options.map((o) => [o.needId, o.stillNeeded]), [['n3', 5], ['n2', 20]]);
});

// ---------- Fog Watch: the arrival model ----------

const legAt = (dep: number, arr: number, to = 'Y', extra: Record<string, unknown> = {}) => ({ trainNo: 'A', from: 'X', to, scheduledDep: t(dep), scheduledArr: t(arr), ...extra });
const nextTrain = (dep: number) => ({ trainNo: 'B', from: 'Y', to: 'Z', scheduledDep: t(dep), scheduledArr: t(dep + 120) });

test('fog: a comfortable connection is safe and very likely', () => {
  const r = assessConnection({ first: legAt(-30, 30, 'Y', { delayMin: 0, delayUpdatedAt: t(0) }), second: nextTrain(70), transferMin: 10 }, now);
  assert.equal(r.level, 'safe');
  assert.ok(r.makeChance! > 0.95);
  assert.equal(r.bufferMin, 30);
  assert.match(r.message, /On track for B: (over )?\d+% likely/);
});

test('fog: the longer since the last report, the wider the range and the lower the chance', () => {
  const trip = (reportedAt: number) =>
    assessConnection({ first: legAt(-240, 60, 'Y', { delayMin: 10, delayUpdatedAt: t(reportedAt) }), second: nextTrain(100), transferMin: 10 }, now);
  const fresh = trip(-5);
  const old = trip(-200);
  assert.ok(old.arrival.p90 - old.arrival.p10 > fresh.arrival.p90 - fresh.arrival.p10 + 5);
  assert.ok(old.makeChance! < fresh.makeChance!);
  assert.ok(old.factors.some((f) => f.kind === 'unseen' && f.hours! > 4));
});

test('fog: a likely miss suggests the first later train worth taking', () => {
  const r = assessConnection(
    {
      first: legAt(-60, 60, 'Y', { delayMin: 45, delayUpdatedAt: t(0) }),
      second: nextTrain(90),
      transferMin: 10,
      alternatives: [
        { trainNo: 'C', scheduledDep: t(105) },
        { trainNo: 'D', scheduledDep: t(140) },
        { trainNo: 'E', scheduledDep: t(200) },
      ],
    },
    now,
  );
  assert.equal(r.level, 'missed');
  assert.ok(r.makeChance! < 0.1);
  assert.equal(r.nextOption?.trainNo, 'D');
  assert.ok(r.nextOption!.makeChance >= 0.8);
});

test('fog: alerts only when things get worse', () => {
  assert.equal(shouldAlert(undefined, 'tight'), true);
  assert.equal(shouldAlert('tight', 'tight'), false);
  assert.equal(shouldAlert('tight', 'missed'), true);
  assert.equal(shouldAlert('missed', 'tight'), false);
  assert.equal(shouldAlert(undefined, 'safe'), false);
});

test('fog: dense fog ahead makes arrival later and less certain', () => {
  const first = legAt(0, 180);
  const clear = predictArrival(first, [], now);
  const foggy = predictArrival(first, [{ place: 'Y', at: t(180), visibilityM: 120 }], now);
  assert.ok(foggy.spread.p50 >= clear.spread.p50 + 10);
  assert.ok(foggy.spread.p90 - foggy.spread.p10 > clear.spread.p90 - clear.spread.p10);
  assert.equal(foggy.worstFog?.level, 'dense');
  assert.ok(foggy.factors.some((f) => f.kind === 'fog' && f.place === 'Y' && f.minutes > 0));
});

test('fog: fog already behind a fresh report does not count again', () => {
  const first = legAt(-300, 60, 'Y', { delayMin: 20, delayUpdatedAt: t(0) });
  const r = predictArrival(first, [{ place: 'X', at: t(-300), visibilityM: 40 }], now);
  assert.ok(!r.factors.some((f) => f.kind === 'fog'));
  assert.equal(r.worstFog?.level, 'very dense'); // still shown as the worst on the route
});

test('fog: a late train makes some time back on a long clear run, but not all of it', () => {
  const r = predictArrival(legAt(0, 360, 'Y', { delayMin: 40, delayUpdatedAt: t(0) }), [], now);
  assert.ok(r.spread.p50 < 40 && r.spread.p50 >= 24);
  assert.ok(r.factors.some((f) => f.kind === 'recovery' && f.minutes < 0));
});

test('fog: the range is ordered and skews late', () => {
  const r = predictArrival(legAt(0, 600), [], now);
  assert.ok(r.spread.p10 < r.spread.p50 && r.spread.p50 < r.spread.p90);
  assert.ok(r.spread.p90 - r.spread.p50 > r.spread.p50 - r.spread.p10);
  assert.ok(r.spread.p10 >= -8);
});

test('fog: a direct train is judged by how late it is likely to get in', () => {
  const now = new Date('2026-12-18T08:00:00Z');
  const first = { trainNo: '12560', from: 'New Delhi', to: 'Indore', scheduledDep: '2026-12-18T08:00:00Z', scheduledArr: '2026-12-18T18:00:00Z' };
  const fresh = now.toISOString();
  const onTime = assessConnection({ first: { ...first, delayMin: 0, delayUpdatedAt: fresh } }, now);
  assert.equal(onTime.level, 'safe');
  assert.equal(onTime.lateMin, 0);
  assert.match(onTime.message, /should reach Indore around .*, most likely between/);
  assert.equal(assessConnection({ first: { ...first, delayMin: 35, delayUpdatedAt: fresh } }, now).level, 'tight');
  assert.equal(assessConnection({ first: { ...first, delayMin: 100, delayUpdatedAt: fresh } }, now).level, 'missed');
  const foggy = assessConnection({ first, fog: [{ place: 'Indore', at: first.scheduledArr, visibilityM: 80 }] }, now);
  assert.equal(foggy.level, 'tight');
  assert.match(foggy.message, /Dense fog forecast at Indore/);
});

test('fog: a platform change at a big junction lowers the chance', () => {
  const trip = (to: string) =>
    assessConnection({ first: legAt(-60, 60, to, { delayMin: 0, delayUpdatedAt: t(0) }), second: { ...nextTrain(95), from: to }, transferMin: 20 }, now);
  const small = trip('Agra Fort');
  const big = trip('Kanpur Central');
  assert.equal(big.transferDoubtMin, 13);
  assert.ok(big.makeChance! < small.makeChance!);
});

// ---------- Clear Air: NowCast, kriging and the bias filter ----------

const station = (name: string, pm25: number, km: number, ageMin: number, extra: Record<string, unknown> = {}) => ({
  stationId: name,
  stationName: name,
  pm25,
  distanceKm: km,
  measuredAt: t(-ageMin),
  ...extra,
});

test('air: NowCast follows a fast rise and smooths a steady day', () => {
  const hours = (vals: number[]) => vals.map((v, i) => ({ at: t(-(i + 1) * 60), pm25: v }));
  // Rising fast: weight floors at 0.5, so the latest hours dominate.
  const rising = nowcast(hours([200, 150, 100, 60, 40, 30, 30, 30, 30, 30, 30, 30]), now)!;
  assert.ok(rising > 120 && rising < 200);
  // Steady: close to the plain average.
  assert.equal(nowcast(hours(Array(12).fill(80)), now), 80);
  // Needs two of the last three hours.
  assert.equal(nowcast(hours([80]).concat({ at: t(-6 * 60), pm25: 80 }), now), null);
});

test('air: a near, fresh station outweighs a far, stale one', () => {
  const a = assessGround([station('Near', 80, 0.5, 10), station('Far', 300, 12, 300)], now);
  assert.ok(a.pm25! < 100, `near reading should dominate, got ${a.pm25}`);
  const near = a.factors!.find((f) => f.name === 'Near')!;
  const far = a.factors!.find((f) => f.name === 'Far')!;
  assert.ok(near.weight! > far.weight!);
  assert.equal(a.method, 'stations');
});

test('air: distance and age widen the range', () => {
  const close = assessGround([station('A', 100, 1, 10)], now);
  const away = assessGround([station('A', 100, 12, 240)], now);
  assert.ok(away.high! - away.low! > close.high! - close.low!);
  assert.equal(close.confidence === 'high' || close.confidence === 'medium', true);
  assert.equal(away.confidence, 'low');
});

test('air: stations correct the model where they agree on its error', () => {
  // The model reads 100 everywhere; stations around read 50% higher than it.
  const readings = [station('N', 150, 3, 20, { model: 100, lat: 28.63, lon: 77.2 }), station('S', 150, 4, 20, { model: 100, lat: 28.57, lon: 77.2 })];
  const a = assessGround(readings, now, 120);
  assert.equal(a.method, 'stations+model');
  assert.ok(Math.abs(a.pm25! - 180) <= 6, `expected about 120 x 1.5, got ${a.pm25}`);
  assert.equal(a.factors![0].kind, 'model');
  assert.equal(a.factors![1].vsModel, 1.5);
});

test('air: with no station, the model alone gives a wide range', () => {
  const a = assessGround([], now, 100);
  assert.equal(a.method, 'model');
  assert.equal(a.pm25, 100);
  assert.ok(a.low! < 60 && a.high! > 170);
  assert.equal(assessGround([], now).pm25, null);
});

test('air: a sure Moderate ranks above a hopeful Good', () => {
  const ranked = rankGrounds([
    { name: 'hopeful', assessment: assessGround([], now, 55) },
    { name: 'sure', assessment: assessGround([station('A', 70, 0.3, 5)], now) },
  ]);
  assert.equal(ranked[0].name, 'sure');
});

test('air: chance of clean air from a range', () => {
  assert.ok(Math.abs(chanceUnder(60, 0.3, 60) - 0.5) < 0.001);
  assert.ok(chanceUnder(30, 0.3, 60) > 0.98);
  assert.ok(chanceUnder(150, 0.3, 60) < 0.01);
});

test('forecast: the bias filter learns from stations and drifts back to unsure', () => {
  const first = updateBias(null, { x: Math.log(1.5), variance: 0.02 }, now);
  assert.ok(first.x > 0.35 && first.x < Math.log(1.5)); // most of the way, not all
  assert.ok(first.p < 0.05);
  const later = updateBias(first, null, new Date(now.getTime() + 24 * 3_600_000));
  assert.equal(later.x, first.x);
  assert.ok(later.p > first.p);
});

test('forecast: the correction fades and the range widens with lead time', () => {
  const bias = { x: Math.log(2), p: 0.01, at: now.toISOString() };
  const soon = correction(bias, 0);
  const late = correction(bias, 24);
  assert.ok(Math.abs(soon.factor - 2) < 0.01);
  assert.ok(late.factor < soon.factor && late.factor > 1);
  assert.ok(late.sd > soon.sd);
});

test('forecast: a refresh estimates now, learns the bias and forecasts with ranges', () => {
  const series = Array.from({ length: 48 }, (_, i) => ({ at: t(i * 60 - 60), value: 100 }));
  const readings = [station('A', 150, 2, 15, { model: 100, lat: 28.6, lon: 77.2 })];
  const { assessment, forecast } = refreshGround(readings, series, null, now);
  assert.ok(assessment.pm25! > 130);
  assert.ok(forecast!.factor > 1.3);
  assert.equal(forecast!.next24.length, 24);
  assert.ok(forecast!.low24![0] < forecast!.next24[0].value && forecast!.high24![0] > forecast!.next24[0].value);
  assert.ok(forecast!.windows.every((w) => w.chanceClean !== undefined));
  // Next refresh, no station in reach: the learned bias still corrects the model.
  const again = refreshGround([], series, forecast!.bias, new Date(now.getTime() + 3_600_000));
  assert.equal(again.assessment.method, 'model');
  assert.ok(again.assessment.pm25! > 120);
});

test('forecast: the nearest monitor\'s own forecast is blended in, 70/30, and the chart follows it', () => {
  const series = Array.from({ length: 48 }, (_, i) => ({ at: t(i * 60 - 60), value: 100 }));
  const readings = [station('A', 100, 2, 15, { model: 100, lat: 28.6, lon: 77.2 })];
  // The monitor expects 200 for the next day, its latest hour an hour ago.
  const sf = { station: 'A', from: t(-60), q50: Array(24).fill(200) };
  const plain = refreshGround(readings, series, null, now);
  const mixed = refreshGround(readings, series, null, now, sf);
  assert.equal(mixed.forecast!.station!.weight, STATION_WEIGHT);
  const at = (f: typeof plain.forecast, h: number) => f!.next24.find((x) => x.at === t(h * 60))!.value;
  const expect = Math.exp(0.7 * Math.log(200) + 0.3 * Math.log(at(plain.forecast, 5)));
  assert.ok(Math.abs(at(mixed.forecast, 5) - expect) <= 1, `${at(mixed.forecast, 5)} vs ${expect}`);
  // The reading now is the stations', not the monitor's forecast.
  assert.equal(mixed.assessment.pm25, plain.assessment.pm25);
  // Hours past the monitor's horizon and before its latest hour are untouched.
  const b = blendStation(series, mixed.forecast!.bias!, { ...sf, q50: [200] }, now);
  assert.equal(b[0].value, 100);
  assert.equal(b[2].value, 100);
  // The chart: the card's reading now, the stored forecast from two hours on.
  const chart = correctedSeries(mixed.assessment, mixed.forecast, series, now.getTime());
  assert.ok(Math.abs(valueAtSmooth(chart, now.getTime())! - mixed.assessment.pm25!) < 1);
  assert.ok(Math.abs(valueAtSmooth(chart, now.getTime() + 5 * 3_600_000)! - at(mixed.forecast, 5)) < 1);
});

test('forecast: a monitor\'s last three days, one value an hour, for the forecaster', () => {
  // OpenAQ hours start at :30 UTC (IST hours); the latest ran 04:30 to 05:30.
  const history = Array.from({ length: 72 }, (_, i) => ({ at: t(-30 - i * 60 - 60), pm25: 100 + i }));
  const ctx = stationContext(history.filter((_, i) => i !== 10), now)!;
  assert.equal(ctx.from, t(-60));
  assert.equal(ctx.values.length, 72);
  assert.equal(ctx.values[71], 100);
  assert.equal(ctx.values[71 - 10], null);
  // Gone quiet, or too gappy: no forecast.
  assert.equal(stationContext(history, new Date(now.getTime() + 6 * 3_600_000)), null);
  assert.equal(stationContext(history.filter((_, i) => i % 2), now), null);
});

test('air: NowCast from 15-minute measurements, anchored at the latest one', () => {
  // Steady 60 for hours, then 120 in the latest hour; the history feed would lag, these don't.
  const points = [];
  for (let m = -12 * 60; m < 30; m += 15) points.push({ start: t(m), value: m >= -30 ? 120 : 60 });
  const hours = hourlyFromMeasurements(points);
  assert.equal(hours[0].pm25 > 60, true);
  const nc = nowcastAt(hours, t(30))!;
  assert.ok(nc > 70 && nc < 120, `expected between, got ${nc}`);
  // Anchored at the latest measurement, so a late check still gets a NowCast.
  assert.equal(nowcastAt(hours, t(30)), nowcast(hours, new Date(Math.ceil(Date.parse(t(30)) / 3_600_000) * 3_600_000)));
});

// ---------- Blanket Run: urgency, beds and the pickup plan ----------

test('relief: IMD cold levels for the plains', () => {
  assert.equal(coldLevel(12), 'none');
  assert.equal(coldLevel(9), 'cold');
  assert.equal(coldLevel(4), 'cold wave');
  assert.equal(coldLevel(1.5), 'severe cold wave');
  assert.equal(coldWeight(15), 1);
  assert.equal(coldWeight(1), 4);
});

test('relief: urgency grows with cold and, faster than linearly, with waiting', () => {
  const fresh = urgencyPerItem({ createdAt: t(0) }, 12, now);
  const day = urgencyPerItem({ createdAt: t(-24 * 60) }, 12, now);
  const twoDays = urgencyPerItem({ createdAt: t(-48 * 60) }, 12, now);
  assert.equal(fresh, 1);
  assert.ok(twoDays - day > day - fresh); // convex
  assert.ok(urgencyPerItem({ createdAt: t(0) }, 3, now) > 3);
});

test('relief: a smaller request on a cold-wave night outranks a bigger one on a mild night', () => {
  const needs = [
    { id: 'mild', shelterId: 'a', kind: 'blanket' as const, quantity: 20, fulfilled: 0, createdAt: t(0) },
    { id: 'cold', shelterId: 'b', kind: 'blanket' as const, quantity: 10, fulfilled: 0, createdAt: t(0) },
  ];
  const ranked = rankNeeds(needs, [], { a: 14, b: 2 }, now);
  assert.equal(ranked[0].needId, 'cold');
  assert.equal(ranked[0].cold, 'severe cold wave');
});

test('relief: bed odds from recent nights, lower on a cold night', () => {
  const steady = bedOdds(60, [40, 42, 41, 43, 40, 42, 41], 41, 12)!;
  assert.ok(steady.chance > 0.99);
  assert.equal(steady.low, 40);
  const nearlyFull = bedOdds(60, [55, 57, 58, 56, 58, 59, 58], 58, 12)!;
  assert.ok(nearlyFull.chance > 0.2 && nearlyFull.chance < 0.9);
  const coldNight = bedOdds(60, [55, 57, 58, 56, 58, 59, 58], 58, 3)!;
  assert.ok(coldNight.chance < nearlyFull.chance);
  assert.ok(coldNight.expected > nearlyFull.expected);
  assert.equal(bedOdds(60, [], null), null);
});

test('relief: Hungarian assignment finds the best total, not the greedy one', () => {
  assert.deepEqual(hungarianMax([[10, 9], [9, 1]]), [1, 0]);
  assert.deepEqual(hungarianMax([[5], [7], [1]]), [-1, 0, -1]);
});

test('relief: pickups are planned together, so less driving overall', () => {
  // Bundle A sits near shelter X, but sending A to Y and B to X drives less in total.
  const points = [
    { id: 'A', name: 'A', lat: 28.6, lon: 77.2 },
    { id: 'B', name: 'B', lat: 28.65, lon: 77.2 },
  ];
  const shelters = [
    { id: 'X', name: 'X', lat: 28.61, lon: 77.2 },
    { id: 'Y', name: 'Y', lat: 28.58, lon: 77.2 },
  ];
  const bundles = [
    { id: 'a', pointId: 'A', kind: 'blanket' as const, quantity: 10, status: 'AVAILABLE' as const },
    { id: 'b', pointId: 'B', kind: 'blanket' as const, quantity: 10, status: 'AVAILABLE' as const },
  ];
  const needs = [
    { id: 'x', shelterId: 'X', kind: 'blanket' as const, quantity: 10, fulfilled: 0 },
    { id: 'y', shelterId: 'Y', kind: 'blanket' as const, quantity: 10, fulfilled: 0 },
  ];
  const plan = suggestPickups(bundles, needs, points, shelters, { now });
  const to = Object.fromEntries(plan.map((p) => [p.bundleId, p.needId]));
  assert.deepEqual(to, { a: 'y', b: 'x' });
});

// ---------- Fog Watch: when to alert ----------

const alertTrip = (arrInMin: number) => ({
  first: { trainNo: '12560', from: 'BSB', to: 'CNB', scheduledDep: t(-300), scheduledArr: t(arrInMin) },
  second: { trainNo: '15004', from: 'CNB', to: 'GKP', scheduledDep: t(arrInMin + 40), scheduledArr: t(arrInMin + 400) },
});
const checked = (chance: number): ConnectionAssessment => ({
  level: chance >= 0.85 ? 'safe' : chance >= 0.5 ? 'tight' : 'missed',
  makeChance: chance,
  bufferMin: 10,
  uncertaintyMin: 10,
  arrival: { p10: 0, p50: 10, p90: 20 },
  factors: [],
  message: `${Math.round(chance * 100)}%`,
});

test('alerts: a worsening must hold for a second check, unless clear-cut', () => {
  const trip = alertTrip(180);
  const a = decideAlert(null, checked(0.82), trip, now);
  assert.equal(a.send, null);
  assert.equal(a.memory.pending, 'tight');
  const b = decideAlert(a.memory, checked(0.8), trip, now);
  assert.equal(b.send?.kind, 'worse');
  assert.equal(b.memory.told, 'tight');
  // Far past the line: at once.
  assert.equal(decideAlert(null, checked(0.6), trip, now).send?.kind, 'worse');
});

test('alerts: a one-check blip is forgotten', () => {
  const trip = alertTrip(180);
  const a = decideAlert(null, checked(0.83), trip, now);
  const b = decideAlert(a.memory, checked(0.88), trip, now);
  assert.equal(b.send, null);
  assert.equal(b.memory.pending, undefined);
  assert.equal(decideAlert(b.memory, checked(0.83), trip, now).send, null);
});

test('alerts: near arrival there is no waiting', () => {
  assert.equal(decideAlert(null, checked(0.82), alertTrip(20), now).send?.kind, 'worse');
});

test('alerts: no flapping around the line, one all-clear when clearly recovered', () => {
  const trip = alertTrip(180);
  let m = decideAlert(null, checked(0.6), trip, now).memory;
  for (const c of [0.86, 0.84, 0.87, 0.83, 0.88]) {
    const r = decideAlert(m, checked(c), trip, now);
    assert.equal(r.send, null, `no alert at ${c}`);
    m = r.memory;
  }
  const back = decideAlert(m, checked(0.93), trip, now);
  assert.equal(back.send?.kind, 'recovered');
  assert.equal(decideAlert(back.memory, checked(0.95), trip, now).send, null);
});

test('alerts: re-alert at the same level only on a real drop', () => {
  const trip = alertTrip(180);
  const m = decideAlert(null, checked(0.72), trip, now).memory;
  assert.equal(decideAlert(m, checked(0.62), trip, now).send, null);
  const r = decideAlert(m, checked(0.51), trip, now);
  assert.equal(r.send?.kind, 'dropped');
  assert.match(r.send!.title, /51%/);
});

test('relief: a load bigger than the request is not flagged; a later change is', () => {
  const need = { id: 'n', shelterId: 's', kind: 'blanket' as const, quantity: 5, fulfilled: 0 };
  const mine = { id: 'b', pointId: 'p', kind: 'blanket' as const, quantity: 18, status: 'CLAIMED' as const, needId: 'n', claimedFor: 5 };
  assert.equal(checkPickup(mine, [need], [mine]).state, 'open');
  // Someone drops 3 there after the claim: now only 2 are needed.
  const other = { id: 'c', pointId: 'p', kind: 'blanket' as const, quantity: 3, status: 'CLAIMED' as const, needId: 'n' };
  const r = checkPickup(mine, [need], [mine, other]);
  assert.equal(r.state, 'partly');
});

// ---------- DUSIB refresh ----------

import { mergeReport, placeByName, toLookUp, type ShelterReport } from './dusib.ts';

test('dusib: merge keeps places, refreshes nights, adds new shelters, remembers ones without a place', () => {
  const base: ShelterReport = {
    source: 'x', reportUpdated: 'old', built: 'old', helpline: { tollFree: '14461', whatsapp: '', controlRoom: [] },
    shelters: [
      { id: 'dusib-001', code: '001', name: 'Old Name', type: 'TENT', capacity: 50, lastNight: 30, nights: [30], cluster: null, agency: 'A', agencyPerson: null, agencyPhone: null, purpose: 'General', district: 'Central', lat: 28.6, lon: 77.2 },
      { id: 'dusib-002', code: '002', name: 'Gone', type: 'TENT', capacity: 20, lastNight: 5, nights: [5], cluster: null, agency: null, agencyPerson: null, agencyPhone: null, purpose: null, district: null, lat: 28.7, lon: 77.1 },
    ],
  };
  const row = (code: string, nights: number[]) => ({ nsid: Number(code), code, name: `S${code}`, type: 'TENT', capacity: 60, lastNight: nights.at(-1)!, nights, cluster: null, agency: 'B', agencyPerson: null, agencyPhone: '9999999999' });
  const rows = [row('001', [40, 42]), row('003', [10]), row('004', [12])];
  assert.deepEqual(toLookUp(base, rows).map((r) => r.code), ['003', '004']);
  const details = new Map([
    ['003', { lat: 28.65, lon: 77.25, purpose: 'Family', district: 'East', active: true }],
    ['004', null],
  ]);
  const next = mergeReport(base, rows, 'new', details, now);
  assert.equal(next.reportUpdated, 'new');
  assert.deepEqual(next.shelters.map((s) => s.code), ['001', '003']);
  const s1 = next.shelters[0];
  assert.equal(s1.name, 'Old Name');
  assert.equal(s1.lat, 28.6);
  assert.deepEqual(s1.nights, [40, 42]);
  assert.equal(s1.capacity, 60);
  assert.deepEqual(next.noPlace, ['004']);
  assert.deepEqual(toLookUp(next, rows).map((r) => r.code), []);
});

test('place: floors of one building match; unit numbers go, sector and gate numbers stay', () => {
  assert.equal(buildingKey('Rohini Avantika Sector 1 First Floor'), buildingKey('Rohini Avantika Sector 1 Ground Floor'));
  assert.equal(buildingKey('Sarai Kale Khan in Parking (Family)'), buildingKey('Sarai Kale Khan in Parking'));
  assert.equal(buildingKey('Okhla Mandi-2'), buildingKey('Okhla Mandi-1'));
  assert.notEqual(buildingKey('Rohini Sector 22'), buildingKey('Rohini Sector 5'));
  assert.notEqual(landmarkKey('AIIMS Gate No.9 Opposite Safdarjung Hospital'), landmarkKey('AIIMS Gate No.4 - 1'));
  assert.equal(pointsTo('Britannia Chowk near NS 223'), '223');
  assert.equal(pointsTo('D-4 Sultanpuri BVK Courtyard NS-72'), '072');
  assert.deepEqual(searchTexts('Rohini Sector 22 near Amar Vihar Thana'), ['Rohini Sector 22 near Amar Vihar Thana, Delhi', 'Rohini Sector 22, Delhi', 'Amar Vihar Thana, Delhi']);
  // A generic part is never searched for on its own.
  assert.deepEqual(searchTexts('Badarpur near Girl School (NTPC)'), ['Badarpur near Girl School, Delhi', 'Badarpur, Delhi']);
});

test('place: known places first, and a search far from the shelter\'s cluster is refused', () => {
  const placed = [
    { code: '179', name: 'Rohini Avantika Sector 1 Ground Floor', cluster: 'C16', lat: 28.7, lon: 77.1 },
    { code: '223', name: 'Britannia Chowk', cluster: 'C1', lat: 28.68, lon: 77.16 },
    { code: '536', name: 'AIIMS Behind Hanger', cluster: 'C14', lat: 28.567, lon: 77.21 },
  ];
  assert.equal(placeFromKnown('Rohini Avantika Sector 1 Third Floor', 'C16', placed)?.located, 'building');
  assert.equal(placeFromKnown('Keshav Puram near NS 223', 'C1', placed)?.located, 'nearShelter');
  assert.equal(placeFromKnown('AIIMS Safdarjung Road Side outside Raj Griha', 'C14', placed)?.located, 'landmark');
  assert.equal(placeFromKnown('AIIMS near Gate 3', 'C16', placed), null); // same landmark, other cluster
  // Another floor of a building that was only found by search is just as approximate.
  const searched = [{ code: '813', name: 'RML Hospital near Gate No.6 (Tent-1)', cluster: 'C2', lat: 28.62, lon: 77.2, located: 'search' as const }];
  assert.equal(placeFromKnown('RML Hospital near Gate No.6 (Tent-2)', 'C2', searched)?.located, 'search');
  const aiims = [{ lat: 28.567, lon: 77.21 }];
  const hit = (lat: number, lon: number, PlaceType = 'PointOfInterest') => ({ PlaceType, Position: [lon, lat], MatchScores: { Overall: 0.9 } });
  assert.ok(acceptHit(hit(28.57, 77.205), aiims));
  assert.equal(acceptHit(hit(28.85, 77.09), aiims), null); // a footbridge in Narela
  assert.equal(acceptHit(hit(28.57, 77.205, 'Locality'), aiims), null);
  assert.equal(acceptHit(hit(19.07, 72.87)), null); // not Delhi
});

test('dusib: shelters without a place are placed by name, each searched at most once', async () => {
  const base: ShelterReport = {
    source: 'x', reportUpdated: 'r', built: 'b', helpline: { tollFree: '', whatsapp: '', controlRoom: [] },
    shelters: [{ id: 'dusib-179', code: '179', name: 'Rohini Avantika Sector 1 Ground Floor', type: 'RCC BUILDING', capacity: 50, lastNight: 30, nights: [30], cluster: 'C16', agency: null, agencyPerson: null, agencyPhone: null, purpose: null, district: null, lat: 28.7, lon: 77.1 }],
  };
  const row = (code: string, name: string, nights: (number | null)[]) => ({ nsid: 1, code, name, type: 'RCC BUILDING', capacity: 40, lastNight: nights.at(-1) ?? null, nights, cluster: 'C16', agency: null, agencyPerson: null, agencyPhone: null });
  const rows = [row('179', 'x', [30]), row('730', 'Rohini Avantika Sector 1 First Floor', [32]), row('764', 'Rithala Metro Station', [9]), row('900', 'Nowhere Special', [5]), row('901', 'Closed All Week', [null, 0])];
  const asked: string[] = [];
  const search = async (q: string) => {
    asked.push(q);
    return q.startsWith('Rithala') ? { PlaceType: 'PointOfInterest', Position: [77.105, 28.72], MatchScores: { Overall: 1 } } : undefined;
  };
  const first = await placeByName(base, rows, search);
  assert.deepEqual(first.report.shelters.map((s) => [s.code, s.located ?? 'dusib']), [['179', 'dusib'], ['730', 'building'], ['764', 'search']]);
  assert.deepEqual(first.report.searched, ['900']);
  assert.deepEqual(asked, ['Rithala Metro Station, Delhi', 'Nowhere Special, Delhi']);
  const again = await placeByName(first.report, rows, search);
  assert.equal(again.searches, 0);
  assert.deepEqual(again.report.shelters.map((s) => s.code), ['179', '764', '730']);
});

test('riders: the newest reports from this run, read together; one wrong figure cannot swing it', () => {
  const nowMs = now.getTime();
  const leg = { trainNo: '14235', from: 'A', to: 'B', scheduledDep: t(-150), scheduledArr: t(150) };
  const r = (delayMin: number, minAgo: number) => ({ delayMin, reportedAt: t(-minAgo) });
  assert.equal(crowdDelay(leg, [], nowMs), null);
  // Median of the newest cluster; a troll's 600 is outvoted.
  assert.deepEqual(crowdDelay(leg, [r(40, 5), r(600, 8), r(38, 12), r(10, 90)], nowMs), { delayMin: 40, reportedAt: t(-5), riders: 3, agree: 2, onboard: 0 });
  // Too old, or from the run a day earlier, doesn't count.
  assert.equal(crowdDelay(leg, [r(40, 4 * 60)], nowMs), null);
  const tomorrow = { ...leg, scheduledDep: t(24 * 60 - 150), scheduledArr: t(24 * 60 + 150) };
  assert.equal(crowdDelay(tomorrow, [r(40, 5)], nowMs), null);
  // One rider counts once: their newest report.
  assert.deepEqual(crowdDelay(leg, [{ rider: 'x', ...r(40, 5) }, { rider: 'x', ...r(10, 8) }, { rider: 'y', ...r(38, 9) }], nowMs), { delayMin: 39, reportedAt: t(-5), riders: 2, agree: 2, onboard: 0 });
  // A report placed on the line by the phone counts twice.
  assert.deepEqual(crowdDelay(leg, [{ ...r(60, 5), onboard: true }, r(30, 7), r(35, 9)], nowMs), { delayMin: 48, reportedAt: t(-5), riders: 3, agree: 0, onboard: 1 });
  assert.equal(crowdDelay(leg, [{ ...r(60, 5), onboard: true }, r(58, 7), r(30, 9)], nowMs)?.delayMin, 59);
  // Riders' figure replaces the trip's own only when newer.
  const crowd = crowdDelay(leg, [r(40, 5)], nowMs);
  assert.equal(withCrowd({ ...leg, delayMin: 20, delayUpdatedAt: t(-45) }, crowd).delayMin, 40);
  assert.equal(withCrowd({ ...leg, delayMin: 20, delayUpdatedAt: t(-1) }, crowd).delayMin, 20);
  assert.equal(withCrowd(leg, crowd).delayMin, 40);
});

test('air alerts: announce a playable window once, cancel it once if it falls through, quiet at night', () => {
  // 06:00 UTC is 11:30 AM IST.
  const smog = { pm25: 180, category: 'Very poor' as const };
  const fc = (windows: { start: string; end: string; pm25: number; chanceClean?: number }[]) => ({ next24: [], windows, factor: 1, source: 'open-meteo' as const, fetchedAt: now.toISOString() });
  const w = { start: t(120), end: t(240), pm25: 80, chanceClean: 0.3 };
  const first = decideAirAlert(null, 'North Campus', smog, fc([w]), now);
  assert.match(first.send!.title, /Cleaner air at North Campus, 1:30 PM to 3:30 PM today/);
  assert.match(first.send!.body, /About AQI \d+, moderate, against \d+ now\. 30% chance/);
  // Same window next run, a little worse but inside the deadband: nothing new.
  const second = decideAirAlert(first.memory, 'North Campus', smog, fc([{ ...w, pm25: 105 }]), new Date(now.getTime() + 30 * 60_000));
  assert.equal(second.send, undefined);
  // Falls through: one cancel, and memory cleared.
  const third = decideAirAlert(second.memory, 'North Campus', smog, fc([{ ...w, pm25: 150 }]), new Date(now.getTime() + 60 * 60_000));
  assert.match(third.send!.title, /the 1:30 PM window has closed/);
  assert.deepEqual(third.memory, {});
  // Air already playable: nothing to say.
  assert.equal(decideAirAlert(null, 'X', { pm25: 70, category: 'Moderate' as const }, fc([w]), now).send, undefined);
  // At 11:30 PM IST, wait for the morning.
  const night = new Date('2026-12-18T18:00:00Z');
  assert.equal(decideAirAlert(null, 'X', smog, fc([{ ...w, start: '2026-12-19T02:30:00Z', end: '2026-12-19T04:30:00Z' }]), night).send, undefined);
  // An announced window that has ended is forgotten without a message.
  const later = decideAirAlert(first.memory, 'X', smog, fc([]), new Date(now.getTime() + 5 * 3_600_000));
  assert.equal(later.send, undefined);
  assert.deepEqual(later.memory, {});
});

test('onboard: where the rider is on the line gives the delay', () => {
  // Board at A at 10:00; B is run through at 10:30; halt at C 11:00 to 11:05; D at 11:40 (day 2 past midnight elsewhere is covered below).
  const stops = timeStops(
    [
      ['A', 26.0, 80.0, null, '10:00', 1],
      ['B', 26.0, 80.3, '10:30', '10:30', 1],
      ['C', 26.0, 80.6, '11:00', '11:05', 1],
      ['D', 26.3, 80.6, '11:40', null, 1],
    ],
    '2026-12-19T04:30:00.000Z',
  );
  const at = (hhmm: string) => Date.parse(`2026-12-19T${hhmm}:00+05:30`);
  // Halfway A to B (on time there at 10:15), seen at 10:55: 40 min late.
  const mid = { lat: 26.01, lon: 80.15 };
  const fix = delayFromPosition(stops, mid, at('10:55'))!;
  assert.equal(fix.delayMin, 40);
  assert.equal(fix.near, 'A');
  // Standing at C during its halt: on time; after it should have left: late by that much.
  assert.equal(delayFromPosition(stops, { lat: 26.0, lon: 80.6 }, at('11:03'))!.delayMin, 0);
  assert.equal(delayFromPosition(stops, { lat: 26.0, lon: 80.6 }, at('11:25'))!.delayMin, 20);
  // Miles from the line: not on this train.
  assert.equal(delayFromPosition(stops, { lat: 26.5, lon: 80.0 }, at('10:55')), null);
  // The timetable's own position reads back as on time, and a delayed one as that delay.
  assert.equal(delayFromPosition(stops, positionAt(stops, at('11:20')), at('11:20'))!.delayMin, 0);
  assert.equal(delayFromPosition(stops, positionAt(stops, at('10:40')), at('11:15'))!.delayMin, 35);
  // Days and midnight: a stop on day 2 is a day on.
  const night = timeStops([['X', 26, 80, null, '23:30', 1], ['Y', 26, 80.5, '00:30', '00:35', 2]], '2026-12-19T18:00:00.000Z');
  assert.equal(night[1].arr - night[0].dep, 60 * 60_000);
});

test('dusib: each night kept by date, so the record outgrows the report\'s week', async () => {
  const { reportDates, mergeNights } = await import('./dusib.ts');
  const head = '<td rowspan="2">Capacity</td>' + ['12/12/2026', '13/12/2026', '14/12/2026', '15/12/2026', '16/12/2026', '17/12/2026', '18/12/2026'].map((d) => `<td colspan="2">${d}</td>`).join('');
  const dates = reportDates(head);
  assert.deepEqual(dates, ['2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18']);
  const first = mergeNights(null, dates, [60, 62, null, 65, 66, 67, 68]);
  assert.equal(Object.keys(first).length, 6);
  // A day on: one new night, a blank never wipes a kept one, a late correction lands.
  const next = mergeNights(first, [...dates.slice(1), '2026-12-19'], [61, null, 65, 66, 67, 70, 71]);
  assert.deepEqual(Object.keys(next), ['2026-12-12', '2026-12-13', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19']);
  assert.equal(next['2026-12-12'], 60);
  assert.equal(next['2026-12-13'], 61);
  assert.equal(next['2026-12-18'], 70);
});

// ---------- Ask Snowbear ----------
import { checkAnswer, pickFacts, readReply, ruleAnswer, NOTHING, type Fact } from './assistant.ts';

const dayFacts: Fact[] = [
  { topic: 'day', text: 'It is 6:40 am on Saturday, 19 December' },
  { topic: 'trains', text: 'Your journey on 12560 from Kanpur to Delhi, changing to 12002 for Bhopal: Likely to miss 12002. Plan B: 12622 at 9:15 pm, 80% likely' },
  { topic: 'trains', text: '12560 is running 46 min late' },
  { topic: 'air', text: 'Shivaji Ground: Wait till 3 pm. Cleanest 3-4 pm, AQI about 160 against 310 now' },
  { topic: 'air', text: 'Nehru Park: Keep practice indoors today. AQI 340 now' },
  { topic: 'blankets', text: 'Yamuna Pushta shelter still needs 40 blankets' },
];

test('picks the facts a question is about', () => {
  assert.deepEqual(pickFacts('Will I make my connection?', dayFacts).sort(), [1, 2]);
  assert.equal(pickFacts('Can the kids play at Shivaji Ground?', dayFacts)[0], 3);
  assert.deepEqual(pickFacts('Which shelters need blankets?', dayFacts), [5]);
  // The whole day: one fact per topic.
  assert.deepEqual(pickFacts("How's my day?", dayFacts), [1, 3, 5]);
  assert.equal(ruleAnswer('What is the capital of France?', dayFacts).answer, NOTHING);
});

test('rejects a worded answer with a number its facts do not hold', () => {
  assert.equal(checkAnswer('12560 is 46 min late, so you will likely miss 12002.', [1, 2], dayFacts), null);
  assert.match(checkAnswer('12560 is 50 min late.', [2], dayFacts) ?? '', /50/);
  // A number from a fact it didn't cite doesn't count.
  assert.match(checkAnswer('Shivaji Ground clears to about AQI 160 at 3 pm.', [4], dayFacts) ?? '', /160/);
  assert.match(checkAnswer('Fine.', [9], dayFacts) ?? '', /does not exist/);
  assert.deepEqual(readReply('```json\n{"facts":[3],"answer":"Wait till 3 pm."}\n```'), { facts: [3], answer: 'Wait till 3 pm.' });
  assert.equal(readReply('not json'), null);
});

test('a monitor repeating one value for hours is left out', () => {
  const hour = (h: number, pm25: number) => ({ at: new Date(Date.UTC(2026, 11, 19, 12 - h)).toISOString(), pm25 });
  assert.equal(stuckHours([hour(0, 154), hour(1, 154), hour(2, 154), hour(3, 120)]), 3);
  assert.equal(stuckHours([hour(0, 154), hour(1, 150)]), 1);
  // A gap in the hours ends the run.
  assert.equal(stuckHours([hour(0, 154), hour(1, 154), hour(4, 154)]), 2);
  const now = new Date(Date.UTC(2026, 11, 19, 12, 30));
  const at = now.toISOString();
  const fine = { stationId: 'a', stationName: 'ITO', pm25: 200, distanceKm: 2, measuredAt: at };
  const stuck = { stationId: 'b', stationName: 'Aurobindo Marg', pm25: 154, distanceKm: 1, measuredAt: at, stuckH: 9 };
  const a = assessGround([fine, stuck], now);
  assert.equal(a.stationsUsed, 1);
  assert.deepEqual(a.leftOut, [{ name: 'Aurobindo Marg', pm25: 154, hours: 9 }]);
  assert.equal(assessGround([fine, { ...stuck, stuckH: 5 }], now).stationsUsed, 2);
});

test('a claim not delivered within the hold goes back', () => {
  const now = Date.UTC(2026, 11, 19, 20, 0);
  const ago = (h: number) => new Date(now - h * 3_600_000).toISOString();
  const bundles = [
    { id: 'a', status: 'CLAIMED', claimedAt: ago(CLAIM_HOLD_H + 0.1) },
    { id: 'b', status: 'CLAIMED', claimedAt: ago(1) },
    { id: 'c', status: 'DELIVERED', claimedAt: ago(9) },
    { id: 'd', status: 'AVAILABLE', claimedAt: null },
  ];
  assert.deepEqual(lapsedClaims(bundles, now).map((b) => b.id), ['a']);
  assert.equal(heldUntil(ago(1)) - now, (CLAIM_HOLD_H - 1) * 3_600_000);
});

// ---------- Reading a pasted ticket ----------
import { readTicket } from './ticket.ts';

test('reads trains, stations and day from IRCTC messages, and nothing else', () => {
  const codes = new Set(['NDLS', 'CNB', 'GKP', 'AGC', 'JP', 'LKO', 'GZB']);
  const isStation = (c: string) => codes.has(c);
  const sms = 'PNR:2345678901,TRN:12560,DOJ:19-12-26,SL,NDLS-CNB,DP:16:55,Boarding at NDLS only,\nRAVI KUMAR,B4 23,\nFare:595,SC Rs.17.7+PG CHGS.\n-IRCTC';
  assert.deepEqual(readTicket(sms, isStation), [{ trainNo: '12560', from: 'NDLS', to: 'CNB', date: '2026-12-19' }]);
  // Two messages for a change, pasted second first.
  const second = 'PNR:4512345678,TRN:15004,DOJ:20-12-2026,3A,CNB-GKP,DP:01:20,Boarding at CNB only,ASHA,B2 41,Fare:1210';
  assert.deepEqual(
    readTicket(`${second}\n\n${sms}`, isStation).map((l) => `${l.trainNo} ${l.from}-${l.to} ${l.date}`),
    ['12560 NDLS-CNB 2026-12-19', '15004 CNB-GKP 2026-12-20'],
  );
  // An e-ticket copied as text.
  const eticket = 'PNR No: 8812345670\nTrain No./Name: 12002/NDLS BPL SHTBDI\nFrom: NEW DELHI (NDLS) To: AGRA CANTT (AGC)\nDate of Journey: 21-Dec-2026\nClass: CC';
  assert.deepEqual(readTicket(eticket, isStation), [{ trainNo: '12002', from: 'NDLS', to: 'AGC', date: '2026-12-21' }]);
  // Boarding somewhere other than where the ticket starts.
  assert.equal(readTicket('PNR:1112223334,TRN:12560,DOJ:19-12-26,SL,NDLS-CNB,Boarding at GZB', isStation)[0].from, 'GZB');
  // Class codes and fares aren't stations; text with no booking reads as nothing.
  assert.deepEqual(readTicket('Hello, see you at 5', isStation), []);
});

test('reads the booking message layouts IRCTC has used', () => {
  const codes = new Set(['NDLS', 'BMKI', 'CNB', 'HWH', 'ADI', 'BCT']);
  const isStation = (c: string) => codes.has(c);
  // Layouts as published in railway help pages and blogs, names changed.
  const cases: [string, string][] = [
    ['PNR:6413511019, TRAIN:12558, DOJ:22-06-12, 3A, NDLS TO BMKI, R SHARMA, B6 56, FARE:1535, SC:20+PG', '12558 NDLS-BMKI 2012-06-22'],
    ['PNR: 5612345567, TRAIN: 12418, DOJ: 28/03/2013 Dep: 22:00, NDLS-CNB, SL, S5 12', '12418 NDLS-CNB 2013-03-28'],
    ['PNR:4512345678,TRN:12301,DOJ:19-12-26,3A,HWH-NDLS,Dep:16:50,\nA KUMAR,B2 45,\nFare:2845.00,C Fee:35.4+PG\n-IRCTC', '12301 HWH-NDLS 2026-12-19'],
    ['PNR:2345678901,TRN:12560,DOJ:19-12-26,SL,NDLS-CNB,DP:16:55,\nP1-WL 23,\nFare:595,SC Rs.17.7+PG CHGS.', '12560 NDLS-CNB 2026-12-19'],
  ];
  for (const [text, want] of cases) {
    const [l] = readTicket(text, isStation);
    assert.equal(l && `${l.trainNo} ${l.from}-${l.to} ${l.date}`, want, text);
  }
});

// ---------- Clean-air backtest scoring ----------
import { backtestDay, summarise } from './backtest.ts';

test('a backtest morning scores the windows each method picked', () => {
  const H = 3_600_000;
  const now = new Date(Date.UTC(2026, 11, 10, 0, 30)); // 6 AM IST
  // Two days of hours: dirty mornings, clean 1-3 PM IST (07:30-09:30 UTC) on both days.
  const actual = Array.from({ length: 48 }, (_, i) => {
    const at = Date.UTC(2026, 11, 9, 0) + i * H;
    const ist = new Date(at + 5.5 * H).getUTCHours();
    return { at: new Date(at).toISOString(), value: ist >= 13 && ist < 15 ? 50 : 200 };
  });
  const cleanStart = actual.find((h) => Date.parse(h.at) > now.getTime() && new Date(Date.parse(h.at) + 5.5 * H).getUTCHours() === 13)!.at;
  const r = backtestDay(actual, now, cleanStart)!;
  assert.equal(r.forecast, 50);
  assert.equal(r.best, 50);
  assert.equal(r.yesterday, 50); // yesterday's clean hours were the same
  assert.equal(r.afternoon, 125); // 2:30-4:30 PM catches one clean hour
  assert.ok(r.average > 150);
  const s = summarise([r]);
  assert.equal(s.methods.forecast.beatAverage, 100);
  assert.equal(s.methods.forecast.nearBest, 100);
  assert.equal(s.methods.afternoon.nearBest, 0);
  // Too few measured hours: no verdict.
  assert.equal(backtestDay(actual.filter((_, i) => i < 30), now, cleanStart), null);
});

// ---------- The home screen's briefing ----------
import { INTRO, brief } from './briefing.ts';

test("the bear's briefing puts the most pressing thing first", () => {
  const b = brief(
    {
      train: { level: 'missed', title: 'Likely to miss 15004', sub: 'Plan B: 12553 at 7:49 PM, 62% likely' },
      air: { tone: 'tight', title: 'Wait till 3 PM', sub: 'AQI about 107 then', ground: 'Lodhi Garden lawn' },
      blankets: { asked: 4, short: 3, waiting: 43 },
      unread: 5,
    },
    'Good afternoon',
  );
  assert.deepEqual(b.lines.map((l) => l.tab), ['fog', 'relief', 'air']);
  assert.equal(b.lines[0].text, 'Likely to miss 15004. Plan B: 12553 at 7:49 PM, 62% likely.');
  assert.equal(b.lines[1].text, '3 night shelters still need warm clothes, and 43 items are waiting for pickup.');
  assert.equal(b.lines[2].text, 'Lodhi Garden lawn: wait till 3 PM. AQI about 107 then.');
  // On screen each line is a headline, its detail, and where it goes.
  assert.deepEqual(
    b.lines.map((l) => [l.title, l.sub, l.action]),
    [
      ['Likely to miss 15004', 'Plan B: 12553 at 7:49 PM, 62% likely', 'See my train'],
      ['3 night shelters still need warm clothes', '43 items are waiting for pickup', 'Carry blankets'],
      ['Wait till 3 PM at Lodhi Garden lawn', 'AQI about 107 then', 'Plan play time'],
    ],
  );
  assert.deepEqual(b.actions.map((a) => a.label), ['See my train', 'Carry blankets', 'Plan play time', "Today's map"]);
  assert.equal(b.actions[3].count, 5);
  assert.ok(b.spoken.startsWith('Good afternoon. Likely to miss 15004.'));

  // A safe train drops below a short shelter.
  const calm = brief({ train: { level: 'safe', title: "You'll make it", sub: '92% likely' }, air: null, blankets: { asked: 1, short: 1, waiting: 1 }, unread: 0 });
  assert.deepEqual(calm.lines.map((l) => l.tab), ['relief', 'fog']);
  assert.equal(calm.lines[0].text, '1 night shelter still needs warm clothes, and 1 item is waiting for pickup.');
  assert.deepEqual(calm.actions.map((a) => a.label), ['Carry blankets', 'See my train', 'Add a ground', "Today's map"]);
  assert.equal(calm.actions[3].count, undefined);

  // Nothing to watch yet: the bear introduces itself and offers the three starts.
  const fresh = brief({ train: null, air: null, blankets: { asked: 0, short: 0, waiting: 0 }, unread: 0 });
  assert.equal(fresh.lines.length, 0);
  assert.equal(fresh.spoken, INTRO);
  assert.deepEqual(fresh.actions.map((a) => a.label), ['Help a shelter', 'Add a ground', 'Add a journey']);
});
