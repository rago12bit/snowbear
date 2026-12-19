import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trackColor, trackSamples, trackStretches } from './fogTrack.ts';
import type { LatLon } from './route.ts';

// A straight line about 220 km long, west to east, in 23 points.
const line: LatLon[] = Array.from({ length: 23 }, (_, i) => [26.5, 78 + i * 0.1]);
const H = 3_600_000;

test('samples run from station to station, timed by how far along they are', () => {
  const s = trackSamples([line], [['A Jn', 'B Central']], [{ trainNo: '1', dep: 0, arr: 4 * H }], { stepKm: 70 });
  assert.equal(s[0].name, 'A Jn');
  assert.equal(s[s.length - 1].name, 'B Central');
  assert.equal(s.length, 4);
  assert.equal(s[0].at, 0);
  assert.equal(s[s.length - 1].at, 4 * H);
  for (let k = 1; k < s.length; k++) assert.ok(s[k].i > s[k - 1].i && s[k].at! > s[k - 1].at!);
});

test('a leg nobody is travelling has no times', () => {
  const s = trackSamples([line, line], [['A', 'B'], ['B', 'C']], [{ trainNo: '1', dep: 0, arr: H }, undefined]);
  assert.ok(s.filter((x) => x.leg === 1).every((x) => x.at === undefined));
});

test('stretches cover the track and take the worse end', () => {
  const s = trackSamples([line], [['A', 'B']], [{ trainNo: '1', dep: 0, arr: H }], { stepKm: 70 });
  const vis = [3000, 900, 120, 2000];
  const parts = trackStretches([line], s, (x) => vis[s.indexOf(x)]);
  assert.deepEqual(parts.map((p) => p.vis), [900, 120, 120]);
  assert.deepEqual(parts[0].points[0], line[0]);
  assert.deepEqual(parts[parts.length - 1].points.at(-1), line.at(-1));
});

test('colour darkens with the fog, and unknown stays ink', () => {
  assert.equal(trackColor(undefined), '#0f2140');
  assert.notEqual(trackColor(5000), trackColor(100));
  assert.equal(trackColor(30), '#1c222c');
});
