// Matja e performancës në Chrome me CPU 4x më të ngadaltë (afërsisht një telefon mesatar).
//   node tests/browser/perf.mjs                  100 ... 50.000 shpenzime, versioni i ri dhe ai i mëparshmi
//   node tests/browser/perf.mjs --soak 30        përdorim i vazhdueshëm 30 minuta
import fs from 'node:fs';
import { chromium, devices } from '@playwright/test';
import { start, PORTS } from './environment.mjs';
import { openDatabase } from '../db/server.mjs';
import { TEST_PASSWORD } from './backend.mjs';

const arg = (name) => (process.argv.includes(name) ? Number(process.argv[process.argv.indexOf(name) + 1]) : null);
const running = await fetch(`http://127.0.0.1:${PORTS.control}/info`).then((r) => r.json(), () => null);
const env = running ? { info: running, stop: async () => {} } : await start();
const db = openDatabase(env.info.connection, env.info.db);
const requests = (since, user) => fetch(`http://127.0.0.1:${PORTS.control}/requests`, { method: 'POST', body: JSON.stringify({ since, user }) }).then((r) => r.json());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const p95 = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length * 0.95)];

const fill = async (count) => {
  const h = await db.household('Arta', 'Beni', 'Cufa');
  const c = await db.pool.connect();
  await c.query('begin');
  await c.query('set local session_replication_role = replica');
  await c.query(
    `with e as (insert into expenses (household_id, paid_by, created_by, title, total_amount, category, is_personal, expense_date, split_mode, created_at)
       select $1, ($2::uuid[])[1 + g % 3], ($2::uuid[])[1 + g % 3], 'Blerja ' || g, 3 + (g % 97) * 0.33, (array['Ushqim','Rrymë','Internet','Ujë'])[1 + g % 4], false, current_date - (g % 1095), 'equal', now() - (g || ' seconds')::interval
       from generate_series(1, $3::int) g returning id, total_amount)
     insert into expense_splits (expense_id, user_id, amount_owed)
       select e.id, ($2::uuid[])[n], case when n = 1 then e.total_amount - 2 * trunc(e.total_amount / 3, 2) else trunc(e.total_amount / 3, 2) end from e, generate_series(1, 3) n`,
    [h.id, h.users, count]
  );
  await c.query('commit');
  c.release();
  await db.sql('analyze expenses');
  await db.sql('analyze expense_splits');
  return h;
};

const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-precise-memory-info', '--js-flags=--expose-gc'] });
const openPage = async (throttle = 4) => {
  const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'sq-AL', timezoneId: 'Europe/Belgrade' });
  await ctx.addInitScript(() => {
    window.__m = { long: [], lcp: 0, cls: 0, inp: [] };
    const watch = (type, f, extra) => { try { new PerformanceObserver((l) => l.getEntries().forEach(f)).observe({ type, buffered: true, ...extra }); } catch { /* pa mbështetje */ } };
    watch('longtask', (e) => window.__m.long.push(Math.round(e.duration)));
    watch('largest-contentful-paint', (e) => (window.__m.lcp = Math.round(e.startTime)));
    watch('layout-shift', (e) => !e.hadRecentInput && (window.__m.cls += e.value));
    watch('event', (e) => e.interactionId && window.__m.inp.push(e.duration), { durationThreshold: 16 });
  });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
  return { ctx, page, cdp };
};
const login = async (page, app, userId) => {
  const [{ email }] = await db.sql('select email from auth.users where id = $1', [userId]);
  await page.goto(`http://127.0.0.1:${PORTS[app]}`);
  await page.locator('input[type=email]').fill(email);
  await page.locator('input[type=password]').fill(TEST_PASSWORD);
  await page.locator('button[type=submit]').click();
  await page.getByRole('button', { name: 'Shto shpenzim' }).first().waitFor({ timeout: 60000 });
};
const ready = (page) => page.getByLabel(/^Anëtarët e banesës \([1-9]/).waitFor({ timeout: 90000 });
const memory = async (cdp) => {
  await cdp.send('HeapProfiler.collectGarbage');
  const { usedSize } = await cdp.send('Runtime.getHeapUsage');
  return Math.round(usedSize / 1e5) / 10;
};
// Klikimi matet brenda faqes: nga ngjarja deri te kuadri i radhës
const click = (page, selector) =>
  page.evaluate(async (sel) => {
    const el = [...document.querySelectorAll(sel)].find((x) => x.offsetParent !== null && !x.disabled);
    if (!el) return null;
    const t = performance.now();
    el.click();
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
    return performance.now() - t;
  }, selector);
const HOME = 'nav [aria-label="Dashboard"]';
const SETTINGS = 'nav [aria-label="Cilësimet"]';
const PREV = '[aria-label="Muaji i kaluar"]';

const measure = async (app, h, count) => {
  const { ctx, page, cdp } = await openPage();
  const trace = async (what) => process.env.TRACE && console.log(what, await memory(cdp), 'MB');
  await login(page, app, h.users[0]);
  await ready(page);
  const since = Date.now();
  const t = performance.now();
  await page.reload();
  await ready(page);
  const load = Math.round(performance.now() - t);
  await sleep(1500);
  const loaded = await requests(since, h.users[0]);
  const vitals = await page.evaluate(() => ({ lcp: window.__m.lcp, cls: Math.round(window.__m.cls * 1000) / 1000, longLoad: Math.max(0, ...window.__m.long) }));
  const heapStart = await memory(cdp);
  await page.evaluate(() => (window.__m.long.length = 0));

  const transitions = [];
  for (let i = 0; i < 100; i++) transitions.push(await click(page, i % 2 ? HOME : SETTINGS));
  await ready(page);
  await trace('pas 100 kalimeve');
  const months = [];
  const monthsSince = Date.now();
  for (let i = 0; i < 50; i++) months.push(await click(page, i < 25 ? PREV : '[aria-label="Muaji tjetër"]'));
  await trace('pas 50 muajve');
  await sleep(1000);
  await trace('+1 s');
  const monthRequests = (await requests(monthsSince, h.users[0])).length;
  const modals = [];
  const settle = page.getByRole('button', { name: /Shëno të marrë|Laje borxhin/ }).first();
  if (await settle.count()) {
    for (let i = 0; i < 100; i++) {
      modals.push(
        await page.evaluate(async () => {
          const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
          const s = performance.now();
          [...document.querySelectorAll('button')].find((b) => /Shëno të marrë|Laje borxhin/.test(b.textContent)).click();
          await frame();
          const d = document.querySelector('[role=dialog]');
          [...d.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Anulo').click();
          await frame();
          return performance.now() - s;
        })
      );
    }
  }
  await trace('pas modaleve');
  await click(page, '[aria-label="Të gjitha shpenzimet"]');
  await sleep(1500);
  await trace('lista');
  const dom = await page.evaluate(() => document.querySelectorAll('*').length);
  await click(page, SETTINGS);
  const after = await page.evaluate(() => ({ long: window.__m.long.length, longMax: Math.max(0, ...window.__m.long) }));
  // INP matet me prekje të vërteta të shfletuesit
  await page.evaluate(() => (window.__m.inp.length = 0));
  for (let i = 0; i < 12; i++) await page.getByRole('navigation', { name: 'Navigimi kryesor' }).getByRole('button', { name: i % 2 ? 'Cilësimet' : 'Dashboard' }).tap();
  await sleep(300);
  const inp = await page.evaluate(() => Math.max(0, ...window.__m.inp));
  const db95 = p95(loaded.map((r) => r.ms));
  const row = {
    app, count, load, ...vitals, requests: loaded.length, kB: Math.round(loaded.reduce((s, r) => s + r.bytes, 0) / 1024), slowestDb: Math.max(...loaded.map((r) => r.ms)), db95,
    transition: Math.round(median(transitions)), transition95: Math.round(p95(transitions)), month: Math.round(median(months)), month95: Math.round(p95(months)), monthRequests,
    modal: modals.length ? Math.round(median(modals)) : null, dom, long: after.long, longMax: after.longMax, inp, heapStart, heapEnd: await memory(cdp)
  };
  await ctx.close();
  return row;
};

const soak = async (minutes) => {
  const h = await fill(5000);
  const { ctx, page, cdp } = await openPage(2);
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('crash', () => problems.push('crash'));
  await login(page, 'app', h.users[0]);
  await ready(page);
  const samples = [];
  const counts = { cycles: 0, transitions: 0, modals: 0, months: 0, offline: 0, background: 0, created: 0 };
  const end = Date.now() + minutes * 60000;
  let next = 0;
  while (Date.now() < end) {
    for (const s of [SETTINGS, HOME, '[aria-label="Të gjitha shpenzimet"]', HOME]) (await click(page, s), counts.transitions++);
    for (const s of [PREV, PREV, '[aria-label="Muaji tjetër"]', '[aria-label="Muaji tjetër"]']) (await click(page, s), counts.months++);
    await page.getByRole('button', { name: /Shëno të marrë|Laje borxhin/ }).first().click();
    await page.getByRole('dialog').getByRole('button', { name: 'Anulo' }).click();
    counts.modals++;
    if (counts.cycles % 10 === 0) {
      await ctx.setOffline(true);
      await click(page, 'nav [aria-label="Shto shpenzim"]');
      await page.locator('#amount').fill('1');
      await page.locator('#title').fill(`Soak ${counts.created++}`);
      await page.getByRole('button', { name: /^Ruaj shpenzimin/ }).click();
      await page.locator('#amount').waitFor({ state: 'detached' });
      await ctx.setOffline(false);
      counts.offline++;
    }
    if (counts.cycles % 15 === 0) {
      const other = await ctx.newPage();
      await other.goto('about:blank');
      await other.bringToFront();
      await sleep(300);
      await other.close();
      await page.bringToFront();
      counts.background++;
    }
    counts.cycles++;
    if (Date.now() >= next) {
      next = Date.now() + 60000;
      const response = [];
      for (let i = 0; i < 10; i++) response.push(await click(page, i % 2 ? HOME : SETTINGS));
      samples.push({ minute: Math.round((Date.now() - end) / 60000 + minutes), heap: await memory(cdp), dom: await page.evaluate(() => document.querySelectorAll('*').length), response: Math.round(median(response)) });
      fs.writeFileSync('node_modules/.kalkulimi-tests/soak.json', JSON.stringify({ minutes, counts, problems, samples }, null, 1));
    }
    await sleep(400);
  }
  await sleep(4000);
  const [{ n }] = await db.sql(`select count(*)::int n from expenses where household_id = $1 and title like 'Soak %'`, [h.id]);
  const out = { minutes, counts, delivered: n, problems, samples };
  fs.writeFileSync('node_modules/.kalkulimi-tests/soak.json', JSON.stringify(out, null, 1));
  console.log(JSON.stringify({ ...out, samples: [samples[0], samples[Math.floor(samples.length / 2)], samples.at(-1)] }));
};

try {
  if (arg('--soak')) await soak(arg('--soak'));
  else {
    const rows = [];
    for (const count of (process.env.SIZES || '100,1000,5000,10000,50000').split(',').map(Number)) {
      const h = await fill(count);
      for (const app of process.env.APPS?.split(',') || (env.info.original ? ['app', 'original'] : ['app'])) {
        const row = await measure(app, h, count).catch((e) => ({ app, count, error: e.message.split('\n')[0] }));
        rows.push(row);
        console.log(JSON.stringify(row));
      }
    }
    fs.writeFileSync('node_modules/.kalkulimi-tests/perf.json', JSON.stringify(rows, null, 1));
  }
} finally {
  await browser.close();
  await db.close();
  await env.stop();
}
