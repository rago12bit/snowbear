import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bestHourFor, grapStage, needsMask, playLevel, weekTally } from './play.ts';
import { daysText, hoursText, isDriveHours, openState } from './drives.ts';
import { journeyIcs, leaveAt, nightsFromReports, refundOpen, suggestedChangeMin } from './journey.ts';
import { brief } from './briefing.ts';

const IST = (iso: string) => Date.parse(`${iso}+05:30`);

test('play level tightens for kids and asthma', () => {
  assert.equal(playLevel(90, 'adults'), 'normal');
  assert.equal(playLevel(90, 'asthma'), 'breaks');
  assert.equal(playLevel(180, 'adults'), 'breaks');
  assert.equal(playLevel(180, 'kids'), 'light');
  assert.equal(playLevel(180, 'asthma'), 'indoors');
  assert.equal(playLevel(350, 'adults'), 'indoors');
  assert.equal(needsMask(201), true);
  assert.equal(needsMask(200), false);
});

test('GRAP stage follows the AQI bands', () => {
  assert.deepEqual([150, 201, 301, 401, 451].map(grapStage), [0, 1, 2, 3, 4]);
  assert.equal(grapStage(450), 3);
});

test('best hour for a group skips the dark and takes the first best', () => {
  const hours = [
    { ms: 1, aqi: 40, dark: true },
    { ms: 2, aqi: 160, dark: false },
    { ms: 3, aqi: 120, dark: false },
    { ms: 4, aqi: 95, dark: false },
    { ms: 5, aqi: 90, dark: false },
  ];
  assert.deepEqual(bestHourFor(hours, 'kids'), { ms: 4, aqi: 95, level: 'normal' });
  assert.equal(bestHourFor(hours, 'asthma')?.level, 'breaks');
  assert.equal(bestHourFor([], 'adults'), null);
});

test('week tally counts the last 7 days only', () => {
  const now = IST('2026-12-20T12:00:00');
  const log = [
    { at: new Date(IST('2026-12-19T16:00:00')).toISOString(), minutes: 90, aqi: 80, ground: 'a' },
    { at: new Date(IST('2026-12-18T16:00:00')).toISOString(), minutes: 60, aqi: 180, ground: 'a' },
    { at: new Date(IST('2026-12-01T16:00:00')).toISOString(), minutes: 60, aqi: 50, ground: 'a' },
  ];
  assert.deepEqual(weekTally(log, now), { hours: 2.5, cleanHours: 1.5, sessions: 2 });
});

test('drive hours: open now, next opening, and the words', () => {
  const h = { days: [6, 0], open: '10:00', close: '18:00' };
  assert.ok(isDriveHours(h));
  assert.ok(!isDriveHours({ days: [], open: '10:00', close: '18:00' }));
  assert.ok(!isDriveHours({ days: [1], open: '18:00', close: '10:00' }));
  assert.equal(hoursText(h), 'Sat–Sun, 10 AM to 6 PM');
  assert.equal(daysText([1, 3, 5]), 'Mon, Wed, Fri');
  // 20 Dec 2026 is a Sunday.
  assert.deepEqual(openState(h, IST('2026-12-20T11:00:00')), { open: true, text: 'Open now, until 6 PM' });
  assert.deepEqual(openState(h, IST('2026-12-20T19:00:00')), { open: false, text: 'Closed, opens Sat at 10 AM' });
  assert.deepEqual(openState(h, IST('2026-12-19T08:00:00')), { open: false, text: 'Closed, opens today at 10 AM' });
  assert.deepEqual(openState({ days: [1, 2, 3, 4, 5], open: '09:30', close: '17:00' }, IST('2026-12-20T12:00:00')), { open: false, text: 'Closed, opens tomorrow at 9:30 AM' });
});

test('refund is open only over three hours late and before the train leaves', () => {
  const dep = '2026-12-20T22:00:00+05:30';
  assert.equal(refundOpen({ scheduledDep: dep, delayMin: 180 }, IST('2026-12-20T21:00:00')), false);
  assert.equal(refundOpen({ scheduledDep: dep, delayMin: 200 }, IST('2026-12-21T01:00:00')), true);
  assert.equal(refundOpen({ scheduledDep: dep, delayMin: 200 }, IST('2026-12-21T01:30:00')), false);
});

test('calendar entry carries an alarm before arrival', () => {
  const ics = journeyIcs({ uid: 'x@snowbear', title: '12556, Kanpur', startMs: Date.UTC(2026, 11, 20, 16), endMs: Date.UTC(2026, 11, 20, 22, 30), where: 'Kanpur Central', note: 'Likely 4:00 AM; a, b', alarmMin: 30 }, Date.UTC(2026, 11, 20));
  assert.match(ics, /DTSTART:20261220T160000Z/);
  assert.match(ics, /DTEND:20261220T223000Z/);
  assert.match(ics, /TRIGGER;RELATED=END:-PT30M/);
  assert.match(ics, /DESCRIPTION:Likely 4:00 AM\\; a\\, b/);
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
});

test('leave time and change-time hints', () => {
  assert.equal(leaveAt(1_000_000_000, 35), 1_000_000_000 - 45 * 60_000);
  assert.equal(suggestedChangeMin('Kanpur Central'), 30);
  assert.equal(suggestedChangeMin('Tundla Jn'), 20);
  assert.equal(suggestedChangeMin('Etawah'), null);
});

test('nights from reports keeps the latest figure per night', () => {
  const now = IST('2026-12-20T12:00:00');
  const at = (s: string) => new Date(IST(s)).toISOString();
  const nights = nightsFromReports(
    [
      { delayMin: 40, reportedAt: at('2026-12-19T23:00:00') },
      { delayMin: 90, reportedAt: at('2026-12-19T23:50:00') },
      { delayMin: 30, reportedAt: at('2026-12-18T22:00:00') },
      { delayMin: 300, reportedAt: at('2026-12-01T22:00:00') },
    ],
    now,
  );
  assert.deepEqual(nights, [
    { date: '2026-12-19', delayMin: 90, reports: 2 },
    { date: '2026-12-18', delayMin: 30, reports: 1 },
  ]);
});

test('cold night turns the blankets line into a nudge', () => {
  const b = brief({ train: null, air: null, blankets: { asked: 3, short: 2, waiting: 0, coldLow: 5.6 }, unread: 0 });
  assert.equal(b.lines[0].title, '6°C tonight: 2 night shelters still need warm clothes');
  assert.equal(b.lines[0].tone, 'missed');
  const warm = brief({ train: null, air: null, blankets: { asked: 3, short: 2, waiting: 0, coldLow: 9 }, unread: 0 });
  assert.equal(warm.lines[0].tone, 'tight');
});
