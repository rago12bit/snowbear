// Did the clean-air window hold up? Replays past mornings at Delhi air
// monitors: at 6 AM IST each day, forecast the day from the monitor's own
// last 72 hours with Chronos-Bolt (the same function the air job calls), pick
// the cleanest 2-hour window between 6 AM and 7 PM the way the app does, and
// compare what the monitor actually measured in it.
//
// Two simple rules are scored the same way, to see whether the forecast earns
// its keep: yesterday's cleanest hours again, and always 2 to 4 PM.
//
// This scores the monitor forecast, which carries 70% of the app's blend; the
// CAMS model part isn't replayed, since its past forecasts aren't archived.
//
//   OPENAQ_API_KEY=... CHRONOS_FUNCTION=... node scripts/backtest-air.ts [days]

import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { writeFileSync } from 'node:fs';
import { bestWindows, stationContext, type HourValue } from '../shared/forecast.ts';
import { backtestDay, summarise, type DayResult } from '../shared/backtest.ts';

const H = 3_600_000;
const DAYS = Number(process.argv[2] ?? 30);
const KEY = (process.env.OPENAQ_API_KEY ?? '').trim();
const FN = process.env.CHRONOS_FUNCTION ?? '';
if (!KEY || !FN) throw new Error('Set OPENAQ_API_KEY and CHRONOS_FUNCTION');

// PM2.5 sensors on OpenAQ at monitors near the grounds people play on.
const MONITORS = [
  { name: 'Lodhi Road (IMD)', sensor: 12234714 },
  { name: 'ITO (CPCB)', sensor: 12234753 },
  { name: 'North Campus (IMD)', sensor: 12234690 },
  { name: 'Anand Vihar (DPCC)', sensor: 12235610 },
  { name: 'Pusa (IMD)', sensor: 12234702 },
  { name: 'R K Puram (DPCC)', sensor: 12234787 },
  { name: 'Sri Aurobindo Marg (DPCC)', sensor: 12235312 },
  { name: 'Okhla Phase-2 (DPCC)', sensor: 12235074 },
];

async function hours(sensor: number, from: Date, to: Date): Promise<HourValue[]> {
  const out: HourValue[] = [];
  for (let page = 1; page < 10; page++) {
    const url = `https://api.openaq.org/v3/sensors/${sensor}/hours?datetime_from=${from.toISOString()}&datetime_to=${to.toISOString()}&limit=1000&page=${page}`;
    let res = await fetch(url, { headers: { 'X-API-Key': KEY } });
    for (let tries = 1; !res.ok && res.status >= 500 && tries < 4; tries++) {
      await new Promise((r) => setTimeout(r, 2000 * tries));
      res = await fetch(url, { headers: { 'X-API-Key': KEY } });
    }
    if (!res.ok) throw new Error(`OpenAQ ${res.status} for sensor ${sensor}`);
    const { results } = (await res.json()) as { results: { value: number; period: { datetimeFrom: { utc: string } } }[] };
    // OpenAQ's hours run on the half hour (IST hours); place each on the
    // whole hour as stationContext does, so forecasts and measurements line up.
    out.push(...results.map((r) => ({ at: new Date(Math.round((Date.parse(r.period.datetimeFrom.utc) + H / 2) / H) * H).toISOString(), value: r.value })));
    if (results.length < 1000) break;
  }
  return out.filter((h) => h.value > 0 && h.value < 1500);
}

const lambda = new LambdaClient({});
async function chronos(series: (number | null)[][]): Promise<(number[] | null)[]> {
  const res = await lambda.send(new InvokeCommand({ FunctionName: FN, Payload: JSON.stringify({ series, horizon: 24 }) }));
  if (res.FunctionError) throw new Error(`air-chronos: ${new TextDecoder().decode(res.Payload)}`);
  const body = JSON.parse(new TextDecoder().decode(res.Payload)) as { forecasts: ({ q50: number[] } | null)[] };
  return body.forecasts.map((f) => f?.q50 ?? null);
}

// Mornings at 6 AM IST (00:30 UTC), oldest first, ending yesterday.
const today = new Date();
const mornings = Array.from({ length: DAYS }, (_, i) => {
  const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - DAYS + i, 0, 30));
  return d;
});

const results: (DayResult & { monitor: string })[] = [];
for (const m of MONITORS) {
  const all = await hours(m.sensor, new Date(mornings[0].getTime() - 4 * 24 * H), new Date(mornings[DAYS - 1].getTime() + 24 * H)).catch((err) => {
    console.error(`${m.name}: skipped, ${err.message}`);
    return [] as HourValue[];
  });
  if (!all.length) continue;
  const before = (t: number) => all.filter((h) => Date.parse(h.at) < t).map((h) => ({ at: h.at, pm25: h.value }));
  const contexts = mornings.map((d) => stationContext(before(d.getTime()), d));
  const ready = contexts.map((c, i) => (c ? i : -1)).filter((i) => i >= 0);
  const q50s: (number[] | null)[] = [];
  for (let i = 0; i < ready.length; i += 10) q50s.push(...(await chronos(ready.slice(i, i + 10).map((j) => contexts[j]!.values))));
  ready.forEach((day, k) => {
    const ctx = contexts[day]!;
    const q50 = q50s[k];
    if (!q50) return;
    const now = mornings[day];
    const forecast: HourValue[] = q50.map((v, lead) => ({ at: new Date(Date.parse(ctx.from) + (lead + 1) * H).toISOString(), value: v }));
    const picked = bestWindows(forecast, { now, hours: 14, take: 1 })[0];
    const r = backtestDay(all, now, picked?.start ?? null);
    if (r) results.push({ ...r, monitor: m.name });
  });
  console.error(`${m.name}: ${results.filter((r) => r.monitor === m.name).length} mornings scored`);
}

const summary = summarise(results);
console.log(JSON.stringify(summary, null, 2));
writeFileSync(new URL('../public/backtest-air.json', import.meta.url), JSON.stringify({ ran: new Date().toISOString(), days: DAYS, monitors: MONITORS.map((m) => m.name), summary }) + '\n');
if (process.env.BACKTEST_DAYS_OUT) writeFileSync(process.env.BACKTEST_DAYS_OUT, JSON.stringify(results));
