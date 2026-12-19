import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isNight, sunTimes } from './sun.ts';

const DELHI = [28.61, 77.21] as const;
const ist = (iso: string) => Date.parse(`${iso}+05:30`);
const istClock = (ms: number) => new Date(ms + 5.5 * 3_600_000).toISOString().slice(11, 16);

test('Delhi in midwinter: sunrise a little after 7, sunset around 5:30', () => {
  const { rise, set } = sunTimes(ist('2026-12-19T12:00'), ...DELHI);
  // Published times for 19 Dec: about 7:08 AM and 5:28 PM.
  assert.ok(Math.abs(rise - ist('2026-12-19T07:08')) < 4 * 60_000, istClock(rise));
  assert.ok(Math.abs(set - ist('2026-12-19T17:28')) < 4 * 60_000, istClock(set));
});

test('Delhi in midsummer: the day is longer', () => {
  const { rise, set } = sunTimes(ist('2026-06-21T12:00'), ...DELHI);
  assert.ok(Math.abs(rise - ist('2026-06-21T05:24')) < 4 * 60_000, istClock(rise));
  assert.ok(Math.abs(set - ist('2026-06-21T19:22')) < 4 * 60_000, istClock(set));
});

test('night and day across midnight', () => {
  assert.equal(isNight(ist('2026-12-19T22:00'), ...DELHI), true);
  assert.equal(isNight(ist('2026-12-20T02:00'), ...DELHI), true);
  assert.equal(isNight(ist('2026-12-20T06:50'), ...DELHI), true);
  assert.equal(isNight(ist('2026-12-20T07:30'), ...DELHI), false);
  assert.equal(isNight(ist('2026-12-20T15:00'), ...DELHI), false);
  assert.equal(isNight(ist('2026-12-20T17:45'), ...DELHI), true);
});
