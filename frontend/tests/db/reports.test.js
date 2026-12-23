import { describe, it, expect } from 'vitest';
import { useDatabase, expense, rng, expectConsistent } from './helpers.js';

const db = useDatabase();
const report = async (u, ...args) => (await db.as(u, `select financial_report(${args.map((_, i) => `$${i + 1}`).join(', ')}) r`, args))[0].r;

describe('raportet', () => {
  it('kufijtë e muajit, filtrat, krahasimet dhe pjesët', async () => {
    const h = await db.household('Artan', 'Blerta');
    const [a, b] = h.users;
    for (const [d, amt, cat, who] of [['2024-02-29', '10', 'Ujë', a], ['2025-01-31', '20', 'Ushqim', a], ['2025-02-01', '30', 'Ushqim', a], ['2025-02-28', '40.01', 'Ujë', b], ['2025-03-01', '50', 'Ujë', b]])
      await db.op(who, 'expense.create', h.id, expense(h.users, { expense_date: d, total_amount: amt, category: cat }));
    await db.op(a, 'expense.create', h.id, expense([], { is_personal: true, expense_date: '2025-02-10', total_amount: '5' }));
    const r = await report(a, '2025-02-01', '2025-02-28');
    expect(r).toMatchObject({ total: 70.01, count: 2, days: 28, average_daily: 2.5, previous: { from: '2025-01-01', to: '2025-01-31', total: 20 }, previous_year: { total: 0 } });
    expect(r.categories).toEqual([{ category: 'Ujë', total: 40.01, count: 1, previous: 0 }, { category: 'Ushqim', total: 30, count: 1, previous: 20 }]);
    expect(r.trend).toHaveLength(28);
    expect(r.trend.reduce((s, x) => s + Math.round(x.total * 100), 0)).toBe(7001);
    const shares = r.members.reduce((s, m) => s + Math.round(m.share * 100), 0);
    expect(shares).toBe(7001);
    expect((await report(a, '2025-02-01', '2025-02-28', 'personal')).total).toBe(5 + 15 + 20);
    expect((await report(a, '2025-02-01', '2025-02-28', 'household', 'Ujë')).total).toBe(40.01);
    expect((await report(a, '2025-02-01', '2025-02-28', 'household', null, b)).total).toBe(40.01);
    expect((await report(a, '2025-02-01', '2025-02-10')).previous).toMatchObject({ from: '2025-01-22', to: '2025-01-31', total: 20 });
    expect((await report(a, '2025-01-01', '2025-12-31')).trend).toHaveLength(12);
    expect((await report(a, '2025-02-01', '2025-02-28')).previous_year.total).toBe(0);
    expect((await report(a, '2025-01-01', '2025-12-31')).previous_year.total).toBe(10);
  });

  it('50.000 shpenzime: bilanci, raporti dhe lista mbeten të sakta dhe të shpejta', async () => {
    const h = await db.household('Artan', 'Blerta', 'Drini');
    const r = rng(5);
    const rows = Array.from({ length: 50000 }, () => [h.users[Math.floor(r() * 3)], (3 * (1 + Math.floor(r() * 5000)) / 100).toFixed(2), 1 + Math.floor(r() * 2100)]);
    // Mbushje masive pa triggerë (në prodhim çdo shpenzim shkruhet veçmas)
    const c = await db.pool.connect();
    await c.query('set session_replication_role = replica');
    await c.query(`insert into expenses (household_id, paid_by, created_by, title, total_amount, expense_date) select $1, u, u, 'Shpenzim', a, current_date - d from unnest($2::uuid[], $3::numeric[], $4::int[]) x (u, a, d)`,
      [h.id, rows.map((x) => x[0]), rows.map((x) => x[1]), rows.map((x) => x[2])]);
    await c.query('insert into expense_splits select e.id, u, e.total_amount / 3 from expenses e, unnest($2::uuid[]) u where e.household_id = $1', [h.id, h.users]);
    await c.query('set session_replication_role = default');
    c.release();
    await db.sql('analyze');
    await expectConsistent(db, h);
    // Fundi i serisë historike duhet të jetë saktësisht bilanci i sotëm
    const series = await db.as(h.users[0], 'select net::text from debt_history(current_date - 1825, current_date)');
    const now = Object.values(await db.balance(h.users[0])).reduce((s, x) => s + Math.round(Number(x) * 100), 0);
    expect(Math.round(Number(series.at(-1).net) * 100)).toBe(now);
    const timings = {};
    for (const [name, q] of [['my_balances', 'select * from my_balances()'], ['household_ledger', 'select * from household_ledger()'], ['raporti vjetor', "select financial_report((current_date - 365), current_date)"],
      ['debt_history 5 vjet', 'select * from debt_history(current_date - 1825, current_date)'], ['muaji (lista)', 'select e.*, (select json_agg(s) from expense_splits s where s.expense_id = e.id) from expenses e where expense_date >= current_date - 30 and household_id = my_household_id() order by expense_date desc']]) {
      const t = performance.now();
      await db.as(h.users[0], q);
      timings[name] = Math.round(performance.now() - t);
    }
    console.log('50.000 shpenzime (ms):', JSON.stringify(timings));
    for (const [k, ms] of Object.entries(timings)) expect(ms, k).toBeLessThan(3000);
  }, 60000);
});
