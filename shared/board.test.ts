import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardRows, boardSummary, type BoardInput } from './board.ts';

const H = 3_600_000;
const now = Date.parse('2026-12-19T13:30:00Z'); // 7 PM IST
const clock = (ms: number) => `${(ms - now) / H}h`;

function day(over: Partial<BoardInput> = {}): BoardInput {
  return {
    now,
    clock,
    trips: [
      {
        id: 't',
        first: { trainNo: '12560', from: 'New Delhi', to: 'Kanpur Central', dep: now - 3 * H, arr: now + 2.5 * H, delayMin: 40 },
        second: { trainNo: '15004', from: 'Kanpur Central', to: 'Gorakhpur', dep: now + 2 * H, arr: now + 9 * H },
        level: 'missed',
        makeChance: 0.005,
        planB: { trainNo: '12553', dep: now + 3 * H, makeChance: 0.93 },
      },
    ],
    fog: [
      { station: 'Kanpur Central', hours: [0, 1, 2, 3, 4, 5, 6].map((h) => ({ at: now + h * H, vis: [600, 400, 180, 90, 60, 120, 300][h] })) },
      { station: 'New Delhi', hours: [0, 1, 2].map((h) => ({ at: now + h * H, vis: 500 })) },
    ],
    grounds: [
      {
        id: 'g',
        name: 'Dwarka Sector 11',
        pm25Now: 80,
        playNow: false,
        verdict: { tone: 'tight', title: 'Wait till 3 PM', sub: '' },
        window: { start: now + 20 * H, end: now + 22 * H, pm25: 30, chanceClean: 0.65 },
      },
    ],
    pickups: [{ id: 'b', what: '6 jackets', where: 'Gurudwara', claimedAt: new Date(now - 2.5 * H).toISOString() }],
    shelters: { short: 3, waiting: 89 },
    ...over,
  };
}

test('board lists the day in time order, one line per thing', () => {
  const rows = boardRows(day());
  assert.deepEqual(
    rows.map((r) => `${r.what}|${r.status}`),
    ['Warm clothes|89 WAITING', '6 jackets|HOLD ENDS', '15004|LIKELY MISSED', 'Thick fog|DOWN TO 60 M', '12560|40 MIN LATE', '12553|PLAN B, 93%', 'Cleanest air|AQI 50'],
  );
  const train = rows.find((r) => r.what === '12560')!;
  assert.equal(train.where, 'Arrives Kanpur Central');
  assert.equal(rows.find((r) => r.kind === 'pickup')!.tone, 'tight');
  assert.equal(rows.find((r) => r.kind === 'fog')!.at, now + 2 * H);
});

test('the summary says what goes wrong and the good window, in order', () => {
  const rows = boardRows(day());
  assert.equal(boardSummary(rows, clock, now), 'Likely to miss 15004 at 2h; thick fog near Kanpur Central from 2h; Plan B is 12553 at 3h.');
  const calm = boardRows(day({ trips: [], fog: [] }));
  assert.equal(boardSummary(calm, clock, now), 'Cleanest air 20h to 22h at Dwarka Sector 11.');
  assert.equal(boardSummary([], clock, now), '');
});

test('past trains, lapsed holds and thin fog stay off the board', () => {
  const rows = boardRows(
    day({
      trips: [
        {
          id: 'gone',
          first: { trainNo: '12002', from: 'A', to: 'B', dep: now - 5 * H, arr: now - H },
          level: 'safe',
        },
        {
          id: 'later',
          first: { trainNo: '12004', from: 'A', to: 'B', dep: now + H, arr: now + 4 * H },
          level: 'safe',
        },
      ],
      fog: [{ station: 'B', hours: [{ at: now + H, vis: 250 }] }],
      pickups: [{ id: 'old', what: '2 caps', where: 'X', claimedAt: new Date(now - 4 * H).toISOString() }],
      shelters: { short: 0, waiting: 0 },
      grounds: [],
    }),
  );
  assert.deepEqual(rows.map((r) => `${r.what}|${r.where}|${r.status}`), ['12004|B|ON TIME']);
});

test('playable air shows now, and a harsh window says stay indoors', () => {
  const play = boardRows(day({ trips: [], fog: [], pickups: [], shelters: null, grounds: [{ ...day().grounds[0], playNow: true, verdict: { tone: 'safe', title: 'Play now', sub: 'AQI about 70' } }] }));
  assert.deepEqual(play.map((r) => [r.what, r.at === now]), [['Play now', true]]);
  const harsh = boardRows(day({ trips: [], fog: [], pickups: [], shelters: null, grounds: [{ ...day().grounds[0], pm25Now: 300, window: { start: now + H, end: now + 3 * H, pm25: 200 } }] }));
  assert.equal(harsh[0].status, 'STAY INDOORS');
  assert.equal(harsh[0].tone, 'missed');
});

test('fog that lifts and comes back is named as two spells', () => {
  const vis = [600, 150, 700, 2000, 300, 120, 90, 90, 400];
  const rows = boardRows(day({ trips: [], grounds: [], pickups: [], shelters: null, fog: [{ station: 'Kanpur Central', hours: vis.map((v, h) => ({ at: now + h * H, vis: v })) }] }));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].at, now + H);
  assert.equal(rows[0].until, undefined);
  assert.equal(rows[0].note, 'Under 200 m visibility 1h to 2h, and again 5h to 8h; thickest around 6h. Trains slow down in fog this thick.');
  const one = boardRows(day({ trips: [], grounds: [], pickups: [], shelters: null }));
  assert.equal(one[0].until, now + 6 * H);
});
