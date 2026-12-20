import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bestDay, dayName, outlookDays } from './outlook.ts';
import { dailyHistory, weekTrend } from './history.ts';
import { playReport, reportKind } from './report.ts';
import type { AirForecast } from './forecast.ts';

const IST = (iso: string) => Date.parse(`${iso}+05:30`);
const hourly = (fromIso: string, n: number, pm: (i: number) => number) =>
  Array.from({ length: n }, (_, i) => ({ at: new Date(IST(fromIso) + i * 3_600_000).toISOString(), value: pm(i) }));

test('outlook keeps daylight hours per IST day and finds each day’s cleanest', () => {
  const now = IST('2026-12-20T02:30:00');
  // Dirty mornings, clean 3 PM, for three days.
  const hours = hourly('2026-12-20T00:00:00', 72, (i) => (i % 24 === 15 ? 40 : 160));
  const days = outlookDays(hours, now);
  assert.deepEqual(
    days.map((d) => d.date),
    ['2026-12-20', '2026-12-21', '2026-12-22'],
  );
  assert.equal(days[0].bestMs, IST('2026-12-20T15:00:00'));
  assert.equal(days[0].category, 'Satisfactory');
  assert.equal(dayName('2026-12-20', now), 'Today');
  assert.equal(dayName('2026-12-21', now), 'Tomorrow');
  assert.equal(dayName('2026-12-22', now), 'Tue');
});

test('outlook ignores night hours and a day with too few hours', () => {
  const now = IST('2026-12-20T16:30:00');
  const hours = hourly('2026-12-20T00:00:00', 48, () => 100);
  const days = outlookDays(hours, now);
  // Today has only 16:00 and 17:00 left: dropped.
  assert.deepEqual(
    days.map((d) => d.date),
    ['2026-12-21'],
  );
});

test('best day ahead prefers the better play level, then the lower AQI', () => {
  const mk = (date: string, aqi: number) => ({ date, bestMs: 0, bestPm25: 0, bestAqi: aqi, category: 'Moderate' as const, typicalAqi: aqi });
  assert.equal(bestDay([mk('a', 180), mk('b', 140), mk('c', 90)], 'kids')!.date, 'c');
  assert.equal(bestDay([mk('a', 120), mk('b', 110)], 'kids')!.date, 'b');
  assert.equal(bestDay([], 'kids'), null);
});

test('monitor history averages per IST day and needs 6 hours a day', () => {
  const now = IST('2026-12-20T02:30:00');
  const hours = [
    ...Array.from({ length: 24 }, (_, i) => ({ at: new Date(IST('2026-12-18T00:00:00') + i * 3_600_000).toISOString(), pm25: 100 })),
    ...Array.from({ length: 24 }, (_, i) => ({ at: new Date(IST('2026-12-19T00:00:00') + i * 3_600_000).toISOString(), pm25: 200 })),
    // Three hours today: too few.
    ...Array.from({ length: 3 }, (_, i) => ({ at: new Date(IST('2026-12-20T00:00:00') + i * 3_600_000).toISOString(), pm25: 50 })),
    // Older than a week: left out.
    { at: new Date(IST('2026-12-10T12:00:00')).toISOString(), pm25: 999 },
  ];
  const days = dailyHistory(hours, now);
  assert.deepEqual(
    days.map((d) => [d.date, d.avgPm25, d.hours]),
    [
      ['2026-12-18', 100, 24],
      ['2026-12-19', 200, 24],
    ],
  );
});

test('week trend compares the last two days with the two before', () => {
  const d = (pm: number) => ({ date: '', avgPm25: pm, avgAqi: 0, worstAqi: 0, category: 'Poor' as const, hours: 24 });
  assert.equal(weekTrend([d(200), d(200), d(150), d(140)]), 'better');
  assert.equal(weekTrend([d(100), d(100), d(150), d(140)]), 'worse');
  assert.equal(weekTrend([d(100), d(100), d(105), d(98)]), null);
  assert.equal(weekTrend([d(100), d(200), d(300)]), null);
});

test('air report: morning is about today, evening about tomorrow', () => {
  assert.equal(reportKind(IST('2026-12-20T07:00:00')), 'morning');
  assert.equal(reportKind(IST('2026-12-20T18:00:00')), 'evening');
  const forecast = (fromIso: string, pm: (i: number) => number): AirForecast => ({
    next24: hourly(fromIso, 24, pm),
    windows: [],
    factor: 1,
    source: 'open-meteo',
    fetchedAt: fromIso,
  });
  // From 7 AM: 3 PM is cleanest (PM 50, AQI 83), 8 AM worst (PM 200).
  const morning = playReport(
    [
      { name: 'Lodhi', forecast: forecast('2026-12-20T07:00:00', (i) => (i === 8 ? 50 : i === 1 ? 200 : 120)) },
      { name: 'Dwarka', forecast: forecast('2026-12-20T07:00:00', () => 150) },
    ],
    IST('2026-12-20T07:00:00'),
  )!;
  assert.equal(morning.title, 'Best hour to play today: 3 PM at Lodhi');
  assert.match(morning.body, /^AQI about 83\. Kids: play as normal\. Avoid 8 AM, AQI about \d+\.$/);

  // At 6 PM, tomorrow's daylight; too dirty all day for kids.
  const evening = playReport([{ name: 'Lodhi', forecast: forecast('2026-12-20T18:00:00', () => 260) }], IST('2026-12-20T18:00:00'))!;
  assert.equal(evening.title, 'No good hour to play tomorrow');
  assert.match(evening.body, /^The cleanest is 7 AM, AQI about \d+\. Kids: keep it indoors\.$/);

  assert.equal(playReport([{ name: 'Lodhi', forecast: null }], IST('2026-12-20T07:00:00')), null);
});

test('live monitors: nearest that still report, not the first OpenAQ lists', async () => {
  const { liveMonitors } = await import('./air.ts');
  const now = Date.parse('2026-12-20T05:00:00Z');
  const loc = (id: number, lat: number, last: string | null, isMonitor = true) => ({ id, isMonitor, coordinates: { latitude: lat, longitude: 77.2 }, datetimeLast: last ? { utc: last } : null });
  const g = { lat: 28.6, lon: 77.2 };
  const picked = liveMonitors(
    [
      loc(13, 28.61, '2018-02-22T04:00:00Z'), // nearest, quiet since 2018
      loc(15, 28.62, null),
      loc(17, 28.7, '2026-12-20T03:30:00Z'),
      loc(50, 28.63, '2026-12-20T04:30:00Z'),
      loc(99, 28.605, '2026-12-20T04:45:00Z', false), // a low-cost sensor
    ],
    g,
    now,
  );
  assert.deepEqual(
    picked.map((l) => l.id),
    [50, 17],
  );
});
