import { inject, beforeAll, afterAll, expect } from 'vitest';
import { createDatabase } from './server.mjs';
import { computeBalancesForUser } from '../../src/utils/balances.js';

export const useDatabase = (template) => {
  const ref = {};
  beforeAll(async () => Object.assign(ref, await createDatabase(inject('pg'), template)));
  afterAll(() => ref.close?.());
  return ref;
};
export const expense = (members, extra = {}) => ({ title: 'Market', total_amount: '30.00', category: 'Ushqim', member_ids: members, split_mode: 'equal', expense_date: '2026-01-15', ...extra });
export const code = (promise) => promise.then(() => 'OK', (e) => e.code);

// Burim i pavarur krahasimi: të njëjtat rreshta, të llogaritur nga logjika JS e testuar veçmas
export const jsNet = async (db, hh, userId) => {
  const ex = await db.sql(`select e.*, (select json_agg(s) from expense_splits s where s.expense_id = e.id) splits from expenses e where household_id = $1 and deleted_at is null`, [hh]);
  const st = await db.sql('select * from settlements where household_id = $1', [hh]);
  const b = computeBalancesForUser(userId, ex.map((e) => ({ ...e, splits: e.splits || [] })), st);
  return Object.fromEntries(b.breakdown.map((r) => [r.userId, (r.type === 'owed_to_user' ? r.amount : -r.amount).toFixed(2)]));
};
export const expectConsistent = async (db, h) => {
  for (const u of h.users) expect(await db.balance(u)).toEqual(await jsNet(db, h.id, u));
  const ledger = await db.as(h.users[0], 'select sum(net)::text as total from household_ledger()');
  expect(Number(ledger[0].total)).toBe(0);
};
// Gjenerues i përsëritshëm numrash (i njëjti rezultat në çdo ekzekutim)
export const rng = (seed) => () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
