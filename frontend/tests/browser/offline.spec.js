import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, devices } from '@playwright/test';
import { test, expect, login, addExpense, row, nav, menu, seed, titles, loaded, control, shellReady, url, emailOf } from './fixtures.js';
import { TEST_PASSWORD } from './backend.mjs';

test('pa internet: ruhet në pajisje, mbijeton rinisjen e shfletuesit dhe dërgohet një herë', async ({ db }) => {
  const h = await db.household('Arta', 'Beni');
  await seed(db, h, 'Buka', '10.00');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kalkulimi-profile-'));
  const open = () => chromium.launchPersistentContext(dir, { ...devices['Pixel 7'], channel: 'chrome', locale: 'sq-AL', timezoneId: 'Europe/Belgrade' });
  let ctx = await open();
  let page = ctx.pages()[0];
  await login(page, db, h.users[0]);
  await expect(row(page, 'Buka')).toBeVisible();
  await shellReady(page);

  await ctx.setOffline(true);
  await addExpense(page, 'Qumështi', '1.234,50');
  await expect(row(page, 'Qumështi')).toContainText('Në pritje të sinkronizimit');
  await expect(page.getByText('Ruajtur në pajisje (1)')).toBeVisible();
  // Bilanci dhe totali nuk ndryshojnë pa konfirmimin e serverit
  await expect(page.locator('section', { has: page.locator('#balance-title') })).toContainText('5,00');
  // Në disk nuk ka tekst të lexueshëm
  const raw = await page.evaluate(async (id) => {
    const db = await new Promise((r) => (indexedDB.open(`kalkulimi-${id}`).onsuccess = (e) => r(e.target.result)));
    const rows = await new Promise((r) => (db.transaction('queue').objectStore('queue').getAll().onsuccess = (e) => r(e.target.result)));
    db.close();
    return JSON.stringify(rows, (_, v) => (v instanceof ArrayBuffer || ArrayBuffer.isView(v) ? new TextDecoder('latin1').decode(v) : v));
  }, h.users[0]);
  expect(raw).not.toContain('Qum');
  await ctx.close();

  ctx = await open();
  await ctx.setOffline(true);
  page = ctx.pages()[0];
  await page.goto(url('app'));
  await expect(row(page, 'Qumështi')).toContainText('Në pritje');
  await expect(row(page, 'Buka')).toBeVisible();
  expect(await titles(db, h)).toEqual(['Buka']);

  await ctx.setOffline(false);
  await expect(row(page, 'Qumështi')).not.toContainText('Në pritje');
  await expect.poll(() => titles(db, h)).toEqual(['Buka', 'Qumështi']);
  expect((await db.sql(`select total_amount::text from expenses where title = 'Qumështi' and household_id = $1`, [h.id]))[0].total_amount).toBe('1234.50');
  await ctx.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('përgjigjja humbet pasi serveri e ruajti: asnjë dublikatë', async ({ page, db }) => {
  const h = await db.household('Arta', 'Beni');
  await login(page, db, h.users[0]);
  // Humbja simulohet te shfletuesi i këtij testi që të mos prekë testet paralele
  let lost = 0;
  await page.route('**/rpc/run_operation', async (route) => {
    if (lost++ < 2) {
      await route.fetch();
      return route.abort('connectionreset');
    }
    return route.continue();
  });
  await addExpense(page, 'Vaji', '8');
  await expect.poll(() => lost, { timeout: 20000 }).toBeGreaterThan(2);
  await expect(page.getByText(/Në pritje|Duke sinkronizuar/)).toHaveCount(0);
  await expect(row(page, 'Vaji')).toHaveCount(1);
  expect(await titles(db, h)).toEqual(['Vaji']);
});

test('menyja e hapur nuk mbyllet kur shpenzimi sinkronizohet', async ({ page, db }) => {
  const h = await db.household('Arta', 'Beni');
  await login(page, db, h.users[0]);
  // Mbahet pezull rileximi i listës pas ruajtjes: rreshti është ende ai i pajisjes, pastaj vjen ai i serverit
  let release;
  const held = new Promise((r) => (release = r));
  await page.route('**/rest/v1/expenses?**', async (route) => {
    await held;
    await route.continue();
  });
  await addExpense(page, 'Drita', '10');
  await row(page, 'Drita').getByLabel('Opsionet e shpenzimit').click();
  const edit = row(page, 'Drita').getByRole('button', { name: 'Ndrysho', exact: true });
  await expect(edit).toBeVisible();
  const reloaded = page.waitForResponse((r) => r.url().includes('/rest/v1/expenses?') && r.ok());
  release();
  await reloaded;
  await page.waitForTimeout(1000);
  await expect(edit).toBeVisible();
  await edit.click();
  await expect(page.locator('#amount')).toHaveValue(/^10/);
});

test('dy skeda: të njëjtat ndryshime dërgohen vetëm një herë dhe shihen në të dyja', async ({ context, page, db }) => {
  const h = await db.household('Arta', 'Beni');
  await login(page, db, h.users[0]);
  const second = await context.newPage();
  await second.goto(url('app'));
  await loaded(second);
  await context.setOffline(true);
  for (const t of ['Domate', 'Kripë', 'Speca']) await addExpense(page, t, '3');
  await expect(second.getByText('Ruajtur në pajisje (3)')).toBeVisible();
  await context.setOffline(false);
  await expect.poll(() => titles(db, h)).toEqual(['Domate', 'Kripë', 'Speca']);
  for (const p of [page, second]) for (const t of ['Domate', 'Kripë', 'Speca']) await expect(row(p, t)).not.toContainText('pritje');
});

test('dhjetë kalime offline/online: çdo ndryshim mbërrin saktësisht një herë', async ({ context, page, db }) => {
  const h = await db.household('Arta', 'Beni');
  await login(page, db, h.users[0]);
  const expected = [];
  for (let i = 0; i < 10; i++) {
    await context.setOffline(true);
    await addExpense(page, `N${i}`, '2');
    expected.push(`N${i}`);
    await context.setOffline(false);
  }
  await expect.poll(() => titles(db, h), { timeout: 20000 }).toEqual(expected);
  await expect(page.getByText(/Ruajtur në pajisje/)).toHaveCount(0);
});

// U pa në iPhone (dhjetor 2026): interneti ishte kthyer, por shpenzimi mbeti në pritje. Këtu telefoni nuk e lajmëron faqen.
const missedSignal = async ({ context, page, db }, title) => {
  await page.addInitScript(() => {
    window.addEventListener('online', (e) => window.__stuck && e.stopImmediatePropagation());
    const real = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine').get;
    Object.defineProperty(Navigator.prototype, 'onLine', { get() { return window.__stuck ? false : real.call(this); } });
  });
  const h = await db.household('Arta', 'Beni');
  await login(page, db, h.users[0]);
  await context.setOffline(true);
  await addExpense(page, title, '1,00');
  await expect(row(page, title)).toContainText('Në pritje');
  await page.evaluate(() => (window.__stuck = true));
  await context.setOffline(false);
  return h;
};

test('sinjali i lidhjes humbet: aplikacioni e provon vetë dhe e dërgon një herë', async ({ context, page, db }) => {
  const h = await missedSignal({ context, page, db }, 'Vetë');
  await expect.poll(() => titles(db, h), { timeout: 20000 }).toEqual(['Vetë']);
  await expect(row(page, 'Vetë')).not.toContainText('Në pritje');
  await expect(page.getByText(/Pa internet/)).toHaveCount(0);
});

test('sinjali i lidhjes humbet: butoni Sinkronizo e dërgon menjëherë', async ({ context, page, db }) => {
  const h = await missedSignal({ context, page, db }, 'Me buton');
  await nav(page, 'Cilësimet').click();
  await page.getByRole('button', { name: /^Sinkronizimi/ }).click();
  await page.getByRole('button', { name: 'Sinkronizo', exact: true }).click({ timeout: 5000 });
  await expect.poll(() => titles(db, h), { timeout: 5000 }).toEqual(['Me buton']);
});

test('konflikt: përdoruesi zgjedh versionin e vet ose të serverit', async ({ context, page, db }) => {
  const h = await db.household('Arta', 'Beni');
  const mine = await seed(db, h, 'Drita', '20.00');
  const theirs = await seed(db, h, 'Uji', '30.00');
  await login(page, db, h.users[0]);
  await expect(row(page, 'Uji')).toBeVisible();
  await context.setOffline(true);
  for (const [title, amount] of [['Drita', '21'], ['Uji', '31']]) {
    await menu(page, title, 'Ndrysho');
    await page.locator('#amount').fill(amount);
    await page.getByRole('button', { name: /^Ruaj ndryshimet/ }).click();
    await expect(row(page, title)).toContainText('Në pritje');
  }
  for (const [e, title, amount] of [[mine, 'Drita', '25.00'], [theirs, 'Uji', '35.00']])
    await db.op(h.users[0], 'expense.update', h.id, { id: e.result.id, base_version: 1, title, total_amount: amount, category: 'Ushqim', member_ids: h.users, split_mode: 'equal' });
  await context.setOffline(false);
  await page.getByText('Kontrolloni ndryshimet (2)').click();
  const op = (t) => page.getByTestId('operation').filter({ hasText: t });
  await expect(op('Drita')).toContainText('25,00');
  await op('Drita').getByRole('button', { name: 'Mbaj timen' }).click();
  await op('Uji').getByRole('button', { name: 'Mbaj të serverit' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Hiqe' }).click();
  await expect(page.getByText('Gjithçka është sinkronizuar')).toBeVisible();
  const rows = await db.sql('select title, total_amount::text as a from expenses where household_id = $1 order by title', [h.id]);
  expect(rows).toEqual([{ title: 'Drita', a: '21.00' }, { title: 'Uji', a: '35.00' }]);
});

test('pagesa pa internet: borxhi nuk ulet para konfirmimit dhe rikontrollohet nga serveri', async ({ context, page, db }) => {
  const h = await db.household('Arta', 'Beni');
  await seed(db, h, 'Qiraja', '100.00');
  await login(page, db, h.users[1]);
  const card = page.locator('section', { has: page.locator('#balance-title') });
  await expect(card).toContainText('50,00');
  await context.setOffline(true);
  await card.getByRole('button', { name: 'Laje borxhin' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Paguaj' }).click();
  await expect(card).toContainText('Në pritje');
  await expect(card).toContainText('Ti i ke 50,00');
  // Ndërkohë Beni paguan 30 € nga një pajisje tjetër: mbeten vetëm 20 €
  await db.op(h.users[1], 'settlement.create', h.id, { from_user: h.users[1], to_user: h.users[0], amount: '30.00' });
  await context.setOffline(false);
  await page.getByText('Kontrolloni ndryshimet (1)').click();
  await page.getByRole('button', { name: 'Paguaj 20,00' }).click();
  await expect(page.getByText('Gjithçka është sinkronizuar')).toBeVisible();
  expect(await db.balance(h.users[1])).toEqual({});
});

test('dalja me ndryshime të padërguara: ruaj, kyçu sërish, dërgohen; llogaria tjetër nuk i sheh', async ({ context, page, db }) => {
  const h = await db.household('Arta', 'Beni');
  await login(page, db, h.users[0]);
  await shellReady(page);
  await context.setOffline(true);
  await addExpense(page, 'Sekreti', '9');
  await nav(page, 'Cilësimet').click();
  await page.getByRole('button', { name: 'Dil nga llogaria' }).click();
  await expect(page.getByText('Një ndryshim nuk është dërguar')).toBeVisible();
  await page.getByRole('button', { name: 'Ruaji në pajisje dhe dil' }).click();
  await expect(page.locator('input[type=email]')).toBeVisible();
  await context.setOffline(false);

  await login(page, db, h.users[1]);
  await expect(page.getByText('Sekreti')).toHaveCount(0);
  await expect(page.getByText(/Ruajtur në pajisje|Në pritje/)).toHaveCount(0);
  await nav(page, 'Cilësimet').click();
  await page.getByRole('button', { name: 'Dil nga llogaria' }).click();
  await expect(page.locator('input[type=email]')).toBeVisible();
  expect(await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name))).toEqual([`kalkulimi-${h.users[0]}`]);
  expect(await titles(db, h)).toEqual([]);

  await login(page, db, h.users[0]);
  await expect(row(page, 'Sekreti')).toBeVisible();
  await expect.poll(() => titles(db, h)).toEqual(['Sekreti']);
});

test('dalja me hedhje kërkon dy konfirmime dhe pastron pajisjen', async ({ context, page, db }) => {
  const h = await db.household('Arta', 'Beni');
  await login(page, db, h.users[0]);
  await context.setOffline(true);
  await addExpense(page, 'Gabim', '9');
  await nav(page, 'Cilësimet').click();
  await page.getByRole('button', { name: 'Dil nga llogaria' }).click();
  await page.getByRole('button', { name: 'Fshiji ndryshimet dhe dil' }).click();
  await page.getByRole('button', { name: 'Po, fshiji përgjithmonë dhe dil' }).click();
  await expect(page.locator('input[type=email]')).toBeVisible();
  expect(await page.evaluate(async () => (await indexedDB.databases()).length)).toBe(0);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => /auth|finance-mode/.test(k)))).toEqual([]);
});

test('sesioni i skaduar: ndryshimet mbeten dhe dërgohen pas kyçjes', async ({ context, page, db }) => {
  const h = await db.household('Arta', 'Beni');
  await login(page, db, h.users[0]);
  await shellReady(page);
  await context.setOffline(true);
  await addExpense(page, 'Pas skadimit', '7');
  // Token-i ka skaduar dhe serveri nuk e rifreskon më
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.endsWith('-auth-token'));
    const s = JSON.parse(localStorage.getItem(key));
    localStorage.setItem(key, JSON.stringify({ ...s, expires_at: 1, access_token: `${s.access_token}x`, refresh_token: '00000000-0000-0000-0000-000000000000.x' }));
  });
  await context.setOffline(false);
  await page.reload();
  await expect(page.locator('input[type=email]')).toBeVisible({ timeout: 20000 });
  expect(await titles(db, h)).toEqual([]);
  await page.locator('input[type=email]').fill(await emailOf(db, h.users[0]));
  await page.locator('input[type=password]').fill(TEST_PASSWORD);
  await page.locator('button[type=submit]').click();
  await expect.poll(() => titles(db, h)).toEqual(['Pas skadimit']);
});

test('fotoja e faturës pa internet ngarkohet pas lidhjes', async ({ context, page, db }) => {
  const h = await db.household('Arta', 'Beni');
  await login(page, db, h.users[0]);
  await context.setOffline(true);
  await nav(page, 'Shto shpenzim').click();
  await page.locator('#amount').fill('4');
  await page.locator('#title').fill('Me faturë');
  await page.locator('input[type=file]').last().setInputFiles('public/icon-512.png');
  await expect(page.getByLabel('Hiq faturën')).toBeVisible();
  await page.getByRole('button', { name: /^Ruaj shpenzimin/ }).click();
  await expect(page.getByText('Ruajtur në pajisje (2)')).toBeVisible();
  await context.setOffline(false);
  await expect.poll(async () => (await db.sql('select receipt_url from expenses where household_id = $1', [h.id]))[0]?.receipt_url || '').toContain(h.id);
  await row(page, 'Me faturë').getByLabel('Shiko faturën e Me faturë').click();
  await expect.poll(() => page.locator('[role=dialog] img, img[alt*="atur"]').first().evaluate((i) => i.naturalWidth)).toBeGreaterThan(0);
});

test('realtime: ndryshimi i shokut shfaqet vetë, edhe pas shkëputjes', async ({ page, db }) => {
  const h = await db.household('Arta', 'Beni');
  await login(page, db, h.users[0]);
  await page.waitForTimeout(500);
  await seed(db, h, 'Nga Beni', '12.00');
  await expect(row(page, 'Nga Beni')).toBeVisible();
  await control('sockets');
  await seed(db, h, 'Gjatë shkëputjes', '14.00');
  await expect(row(page, 'Gjatë shkëputjes')).toBeVisible({ timeout: 25000 });
});
