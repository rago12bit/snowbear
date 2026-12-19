#!/usr/bin/env node
// Click through the sample day in headless Chrome and check every main flow
// still works end to end. Needs the dev server running (npm run dev).
//
//   npm run smoke                 # http://localhost:5173
//   npm run smoke -- http://localhost:4173
//
// Prints one line per check and exits non-zero if any fail.

import { spawn } from 'node:child_process';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const base = process.argv[2] ?? 'http://localhost:5173';
const CHROME = [
  process.env.CHROME,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find((p) => p && existsSync(p));
if (!CHROME) {
  console.error('Chrome not found; set CHROME=/path/to/chrome');
  process.exit(2);
}

const port = 9400 + Math.floor(Math.random() * 400);
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'smoke-'))}`, '--window-size=1440,900', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let ws;
for (let i = 0; i < 60 && !ws; i++) {
  try {
    const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page');
    if (page) ws = new WebSocket(page.webSocketDebuggerUrl);
  } catch {}
  await sleep(200);
}
if (!ws) {
  console.error('Could not start headless Chrome');
  chrome.kill();
  process.exit(2);
}
if (ws.readyState !== WebSocket.OPEN) await new Promise((r) => ws.addEventListener('open', r));
console.log(`Checking the sample day at ${base}`);
let id = 0;
const pending = new Map();
const errors = [];
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m);
    pending.delete(m.id);
  }
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description?.split('\n')[0] ?? m.params.exceptionDetails.text);
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Runtime.enable');
await send('Page.enable');

// Helpers available inside each check.
const prelude = `
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const main = () => document.querySelector('main');
  const text = () => main()?.innerText ?? '';
  const tab = async (name) => { $$('nav button').find((b) => b.textContent.trim() === name).click(); await sleep(2500); };
  const press = async (re, el = main()) => {
    const b = $$('button, a, [role=radio]', el).find((x) => x.offsetParent !== null && re.test(x.textContent.trim()));
    if (!b) throw new Error('no button ' + re);
    b.click(); await sleep(900);
  };
  const expect = (cond, what) => { if (!cond) throw new Error(what); };
`;
const run = async (code) => {
  const r = await send('Runtime.evaluate', { expression: `(async () => { ${prelude} ${code} })()`, awaitPromise: true, returnByValue: true });
  if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description?.split('\n')[0] ?? 'failed');
  return r.result.result.value;
};
const mouse = async (x, y) => {
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  await sleep(1200);
};

const checks = [
  ['Sample day opens on Home with the bear\'s briefing, and its buttons go there', async () => {
    await send('Page.navigate', { url: `${base}/?demo` });
    await sleep(3500);
    return run(`
      expect(/Likely to miss 12554/.test(text()) && /night shelters? still needs?/.test(text()), 'briefing missing');
      await press(/Likely to miss 12554.*See my train/);
      expect(document.querySelector('main h1')?.innerText === 'Fog Watch', 'See my train did not open Trains');
      return 'ok';`);
  }],
  ['Today: the day board in time order, and a line through to Trains', () => run(`
    await tab('Today');
    expect(/Alerts/.test(text()), 'no alerts section');
    expect(/Likely to miss 12554/.test(text()), 'no summary line');
    const lines = $$('main .departures-row > button');
    expect(lines.length >= 4, 'board has ' + lines.length + ' lines');
    await press(/LIKELY MISSED/);
    expect(/Map at/.test(text()), 'the map did not move to that moment');
    await press(/^Open Fog Watch$/);
    expect(document.querySelector('main h1')?.innerText === 'Fog Watch', 'did not open Trains');
    return 'ok';`)],
  ['Trains: stepping the delay re-runs the forecast at once', () => run(`
    const card = $$('main article')[0];
    const before = card.innerText;
    const plus = card.querySelector('button[aria-label="5 minutes later"]');
    expect(plus, 'no stepper');
    plus.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    plus.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    await sleep(500);
    expect(/Report 45 min late/.test(card.innerText), 'step did not move to 45');
    expect(card.innerText !== before, 'nothing re-ran');
    return 'ok';`)],
  ['Trains: Report saves the stepped delay', () => run(`
    const card = $$('main article')[0];
    await press(/^Report 45 min late$/); await sleep(900);
    expect(/Reported 45 min late/.test(text()), 'report not saved');
    expect(!/Report 45 min late/.test(card.innerText), 'report button still showing');
    return 'ok';`)],
  ['Trains: other riders\' newer report is shown and used', () => run(`
    const card = $$('main article').find((a) => /Back to campus/.test(a.innerText));
    expect(card, 'no Back to campus trip');
    expect(/3 other riders on this train agree: about 40 min late/.test(card.innerText), 'riders note missing');
    expect(/1 of them placed on the line by their phone/.test(card.innerText), 'phone-placed report not counted');
    expect(/Newer than yours, so the estimate uses it/.test(card.innerText), 'not used');
    expect(/3 other riders reported 40 min late/.test(card.innerText), 'workings do not use it');
    return 'ok';`)],
  ['Air: each ground card agrees with its chart now', () => run(`
    await tab('Air'); await sleep(1500);
    const bad = $$('article').filter((a) => {
      const card = Number(a.querySelector('.board.text-3xl')?.textContent);
      const chart = Number((a.querySelector('svg[role=slider]')?.getAttribute('aria-valuetext') ?? '').match(/AQI (\\d+)/)?.[1]);
      return chart && Math.abs(card - chart) > 2;
    });
    expect($$('article').length > 0, 'no grounds');
    expect(bad.length === 0, bad.length + ' cards disagree with their chart');
    return 'ok';`)],
  ['Air: a clean window moves only its own chart', () => run(`
    const charts = () => $$('svg[role=slider]').map((s) => s.getAttribute('aria-valuetext'));
    const before = charts();
    await press(/chance clean/);
    const after = charts();
    expect(after[0] !== before[0] && after.slice(1).join() === before.slice(1).join(), 'charts moved together');
    // A window that starts this hour leaves the chart at now: nothing to go back from.
    if ($$('button').some((b) => /^Back to now$/.test(b.textContent.trim()))) await press(/^Back to now$/);
    return 'ok';`)],
  ['Air: tap the map for a reading', async () => {
    await mouse(520, 320);
    await sleep(800);
    return run(`expect(/Forecast here: AQI \\d+/.test(text()), 'no reading'); return 'ok';`);
  }],
  ['Blankets: give flow, three steps to a thank-you', () => run(`
    await tab('Blankets');
    expect(/62 items, 3 shelters/.test(text()), 'no gap card');
    // The most urgent request opens Give with its shelter, kind and count already set.
    await press(/^Give caps there/);
    await press(/^Next: take them to Fatehpuri/);
    await press(/^I've handed them over/); await sleep(800);
    expect(/Thank you/.test(text()), 'no thank-you');
    await press(/^Done$/);
    return 'ok';`)],
  ['Blankets: claim a pickup, then deliver it', () => run(`
    await press(/^Deliver a load/); await sleep(800);
    await press(/^I'll take it$/); await sleep(900);
    expect(/Your pickups/.test(text()), 'claim did not show');
    await press(/^Delivered$/); await sleep(900);
    return 'ok';`)],
  ['Blankets: bed finder lists shelters with a chance of a bed', () => run(`
    await tab('Home'); await tab('Blankets');
    await press(/^Find a warm bed/); await sleep(800);
    expect(/chance, about \\d+ free/.test(text()), 'no bed chances');
    return 'ok';`)],
  ['No errors thrown in the page', async () => {
    if (errors.length) throw new Error(errors.slice(0, 3).join(' | '));
    return 'ok';
  }],
];

let failed = 0;
for (const [name, fn] of checks) {
  try {
    await Promise.race([fn(), sleep(45_000).then(() => { throw new Error('timed out'); })]);
    console.log(`  pass  ${name}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}: ${e.message}`);
  }
}
console.log(failed ? `\n${failed} of ${checks.length} checks failed` : `\nAll ${checks.length} checks passed`);
ws.close();
chrome.kill();
process.exit(failed ? 1 : 0);
