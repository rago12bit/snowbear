// Backtest data: hourly PM2.5 at Delhi's OpenAQ stations for the last N days,
// plus the CAMS model (Open-Meteo) at each station for the same hours.
// Usage: OPENAQ_API_KEY=... node fetch.mjs 42  -> data.json
import { writeFileSync } from 'node:fs';
const DAYS = Number(process.argv[2] ?? 42);
const KEY = process.env.OPENAQ_API_KEY.trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function oaq(path) {
  for (let i = 0; i < 4; i++) {
    const res = await fetch(`https://api.openaq.org/v3${path}`, { headers: { 'X-API-Key': KEY } });
    if (res.status === 429) { await sleep(3000 * (i + 1)); continue; }
    if (!res.ok) throw new Error(`${res.status} ${path}`);
    return res.json();
  }
  throw new Error('rate limited');
}
const end = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000);
const start = new Date(end.getTime() - DAYS * 86_400_000);
const { results: locs } = await oaq(`/locations?coordinates=28.6139,77.2090&radius=25000&parameters_id=2&limit=100`);
console.log('locations', locs.length);
const stations = [];
for (const loc of locs) {
  const sensor = loc.sensors.find((s) => s.parameter.id === 2);
  if (!sensor) continue;
  if (!loc.datetimeLast || Date.parse(loc.datetimeLast.utc) < end.getTime() - 86_400_000) continue;
  const hours = [];
  for (let page = 1; page < 4; page++) {
    const r = await oaq(`/sensors/${sensor.id}/hours?datetime_from=${start.toISOString()}&datetime_to=${end.toISOString()}&limit=1000&page=${page}`);
    hours.push(...r.results.map((h) => [h.period.datetimeFrom.utc, h.value]));
    if (r.results.length < 1000) break;
    await sleep(300);
  }
  const cover = hours.length / (DAYS * 24);
  console.log(loc.name, hours.length, cover.toFixed(2));
  if (cover < 0.7) continue;
  stations.push({ id: loc.id, name: loc.name, lat: loc.coordinates.latitude, lon: loc.coordinates.longitude, hours });
  await sleep(300);
}
// CAMS at each station, same window.
const d = (x) => x.toISOString().slice(0, 10);
for (const s of stations) {
  const url = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${s.lat}&longitude=${s.lon}&hourly=pm2_5&start_date=${d(start)}&end_date=${d(end)}&timeformat=unixtime`;
  const body = await (await fetch(url)).json();
  s.model = body.hourly.time.map((t, i) => [new Date(t * 1000).toISOString(), body.hourly.pm2_5[i]]);
  await sleep(200);
}
writeFileSync('data.json', JSON.stringify({ start: start.toISOString(), end: end.toISOString(), stations }));
console.log('stations kept', stations.length);
