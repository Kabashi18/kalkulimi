import { test as base, expect } from '@playwright/test';
import { openDatabase } from '../db/server.mjs';
import { TEST_PASSWORD } from './backend.mjs';
import { PORTS } from './environment.mjs';

export { expect, PORTS };
export const info = JSON.parse(process.env.KALKULIMI_TEST_INFO || '{}');
export const url = (name) => `http://127.0.0.1:${PORTS[name]}`;
export const control = (path, body = {}) => fetch(`http://127.0.0.1:${PORTS.control}/${path}`, { method: 'POST', body: JSON.stringify(body) }).then((r) => r.json());
export const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Belgrade' });

export const test = base.extend({
  db: [
    async ({}, use) => {
      const db = openDatabase(info.connection, info.db);
      await use(db);
      await db.close();
    },
    { scope: 'worker' }
  ],
  oldDb: [
    async ({}, use) => {
      const db = openDatabase(info.connection, info.oldDb);
      await use(db);
      await db.close();
    },
    { scope: 'worker' }
  ],
  /** Gabimet e faqes dështojnë testin (përveç gabimeve të rrjetit, që testet i shkaktojnë vetë). */
  errors: [
    async ({ context }, use) => {
      const errors = [];
      context.on('weberror', (e) => errors.push(e.error().message));
      context.on('console', (m) => m.type() === 'error' && (/Content Security Policy/i.test(m.text()) || !/Failed to load resource|WebSocket|net::ERR|fetch/i.test(m.text())) && errors.push(m.text()));
      await use(errors);
      expect(errors).toEqual([]);
    },
    { auto: true }
  ]
});

export const emailOf = async (db, id) => (await db.sql('select email from auth.users where id = $1', [id]))[0].email;
export const login = async (page, db, userId, app = 'app') => {
  await page.goto(url(app));
  await page.locator('input[type=email]').fill(await emailOf(db, userId));
  await page.locator('input[type=password]').fill(TEST_PASSWORD);
  await page.locator('button[type=submit]').click();
  await loaded(page);
};
/** Pret derisa të dhënat e banesës të jenë në ekran. */
export const loaded = (page) => expect(page.getByLabel(/^Anëtarët e banesës \([1-9]/)).toBeVisible();
/** Pret që service worker-i të kontrollojë faqen dhe ta ketë ruajtur aplikacionin. */
export const shellReady = (page) =>
  page.waitForFunction(async () => {
    const r = await navigator.serviceWorker.ready;
    return r.active?.state === 'activated' && navigator.serviceWorker.controller && (await caches.keys()).length > 0;
  });
export const nav = (page, label) => page.getByRole('navigation', { name: 'Navigimi kryesor' }).getByRole('button', { name: label });
export const tool = (page, label) => page.getByRole('navigation', { name: 'Mjetet' }).getByRole('button', { name: label });
export const row = (page, title) => page.getByTestId('expense').filter({ hasText: title });
export const addExpense = async (page, title, amount) => {
  await nav(page, 'Shto shpenzim').click();
  await page.locator('#amount').fill(amount);
  await page.locator('#title').fill(title);
  await page.getByRole('button', { name: /^Ruaj shpenzimin/ }).click();
  await expect(page.locator('#amount')).toHaveCount(0);
};
export const menu = async (page, title, action) => {
  await row(page, title).getByLabel('Opsionet e shpenzimit').click();
  await row(page, title).getByRole('button', { name: action, exact: true }).click();
};
export const seed = (db, h, title, amount, extra = {}) => db.op(h.users[0], 'expense.create', h.id, { title, total_amount: amount, category: 'Ushqim', member_ids: h.users, split_mode: 'equal', expense_date: today(), ...extra });
export const titles = async (db, h) => (await db.sql('select title from expenses where household_id = $1 and deleted_at is null order by title', [h.id])).map((r) => r.title);
