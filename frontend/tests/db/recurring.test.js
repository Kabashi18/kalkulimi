import { describe, it, expect } from 'vitest';
import { useDatabase, code, expectConsistent } from './helpers.js';
import { computeSplitAmounts } from '../../src/utils/balances.js';

const db = useDatabase();
const run = (at, hh = null) => db.sql('select process_recurring($1, $2) n', [at, hh]).then((r) => r[0].n);
const plan = (members, extra = {}) => ({ title: 'Qiraja', category: 'Banesë', kind: 'rent', amount: '300.00', member_ids: members, split_mode: 'equal', frequency: 'monthly', every_n: 1, start_date: '2030-01-31', remind_days: 3, ...extra });
const save = async (h, extra, u = h.users[0]) => (await db.op(u, 'recurring.save', h.id, plan(h.users, extra))).result;
const dates = (id) => db.sql('select due_date, status from recurring_occurrences where plan_id = $1 order by due_date', [id]);
const expenses = (hh) => db.sql('select id, title, total_amount::text amount, expense_date from expenses where household_id = $1 and deleted_at is null order by id', [hh]);
const series = async (start, freq, every, n) => (await db.sql('select _occurrence_date($1, $2, $3, i) d from generate_series(0, $4) i', [start, freq, every, n - 1])).map((r) => r.d);

describe('datat', () => {
  it('muajt me më pak se 31 ditë dhe kthimi te dita 31', async () => {
    expect(await series('2030-01-31', 'monthly', 1, 5)).toEqual(['2030-01-31', '2030-02-28', '2030-03-31', '2030-04-30', '2030-05-31']);
  });
  it('29 shkurti: 28 shkurt në vitet e zakonshme, 29 në ato të brishta', async () => {
    expect(await series('2028-02-29', 'yearly', 1, 5)).toEqual(['2028-02-29', '2029-02-28', '2030-02-28', '2031-02-28', '2032-02-29']);
  });
  it('intervalet e personalizuara dhe _next_occurrence përputhen për 2 vjet të plota', async () => {
    for (const [f, n] of [['daily', 3], ['weekly', 2], ['monthly', 3], ['yearly', 1], ['monthly', 1]]) {
      const all = await series('2027-12-31', f, n, 800);
      const rows = await db.sql("select d::date d, _next_occurrence('2027-12-31', $1, $2, null, d::date) nx from generate_series('2027-12-01'::date, '2029-12-31', '1 day') d", [f, n]);
      for (const { d, nx } of rows) expect(nx).toBe(all.find((x) => x >= d));
    }
  });
});

describe('përpunimi', () => {
  it('parazgjedhja është konfirmimi manual: nuk krijohet shpenzim pa pëlqim', async () => {
    const h = await db.household('Artan', 'Blerta');
    const p = await save(h);
    await run('2030-01-31T09:00Z');
    expect(await dates(p.id)).toEqual([{ due_date: '2030-01-31', status: 'pending' }]);
    expect(await expenses(h.id)).toEqual([]);
  });

  it('automatik: 10 ekzekutime paralele krijojnë një shpenzim për datë dhe kapin datat e humbura', async () => {
    const h = await db.household('Artan', 'Blerta');
    const p = await save(h, { auto_register: true, start_date: (await db.sql('select current_date - 1 d'))[0].d, frequency: 'daily' });
    // Plani i ri fillon nga sot; serveri "ishte i ndalur" 6 ditë
    const later = (await db.sql("select now() + interval '6 days' t"))[0].t;
    await Promise.all(Array.from({ length: 10 }, () => run(later)));
    const d = await dates(p.id);
    expect(d).toHaveLength(7);
    expect(d.every((x) => x.status === 'registered')).toBe(true);
    expect(await expenses(h.id)).toHaveLength(7);
    expect(await run(later)).toBe(0);
    await expectConsistent(db, h);
  });

  it('dita llogaritet në zonën kohore të banesës, edhe në ndërrimin e orës', async () => {
    const h = await db.household('Artan');
    const p = await save(h, { start_date: '2030-03-31', frequency: 'daily' }); // nata e orës verore në Evropë
    await run('2030-03-30T22:59Z', h.id); // 23:59 në Beograd
    expect(await dates(p.id)).toEqual([]);
    await run('2030-03-30T23:01Z', h.id); // 00:01 më 31 mars
    await run('2030-03-31T21:59Z', h.id); // 23:59 (tani UTC+2)
    expect(await dates(p.id)).toHaveLength(1);
    await run('2030-03-31T22:01Z', h.id);
    expect((await dates(p.id)).map((x) => x.due_date)).toEqual(['2030-03-31', '2030-04-01']);
  });

  it('kur një anëtar largohet, plani automatik pret pronarin në vend që t’i ndërrojë pjesët vetë', async () => {
    const h = await db.household('Artan', 'Blerta');
    const today = (await db.sql('select current_date d'))[0].d;
    const p = await save(h, { auto_register: true, start_date: today });
    await db.as(h.users[1], 'select leave_household()');
    await run(new Date().toISOString(), h.id);
    const row = (await db.sql('select status, note from recurring_occurrences where plan_id = $1', [p.id]))[0];
    expect(row.status).toBe('pending');
    expect(row.note).toMatch(/nuk është anëtar/);
    expect(await expenses(h.id)).toEqual([]);
  });

  it('data e mbarimit respektohet', async () => {
    const h = await db.household('Artan');
    const p = await save(h, { end_date: '2030-03-15' });
    await run('2031-01-01T12:00Z', h.id);
    expect((await dates(p.id)).map((x) => x.due_date)).toEqual(['2030-01-31', '2030-02-28']);
    expect((await db.sql('select next_date from recurring_plans where id = $1', [p.id]))[0].next_date).toBeNull();
  });
});

describe('veprimet e përdoruesit', () => {
  it('konfirmimi me shumë të ndryshueshme; dy pajisje njëkohësisht japin një shpenzim', async () => {
    const h = await db.household('Artan', 'Blerta', 'Drini');
    const today = (await db.sql('select current_date d'))[0].d;
    const p = await save(h, { amount: null, start_date: today, split_mode: 'percent', split_values: ['33.33', '33.33', '33.34'] });
    await run(new Date().toISOString(), h.id);
    await expect(db.op(h.users[0], 'recurring.confirm', h.id, { id: p.id, due_date: today })).rejects.toThrow(/Shkruani shumën/);
    const both = await Promise.all([1, 2].map(() => db.op(h.users[0], 'recurring.confirm', h.id, { id: p.id, due_date: today, amount: '100.01' })));
    expect(both[0].result.expense_id).toBe(both[1].result.expense_id);
    expect(await expenses(h.id)).toHaveLength(1);
    await expectConsistent(db, h);
    expect(await code(db.op(h.users[1], 'recurring.confirm', h.id, { id: p.id, due_date: today, amount: '1' }))).toBe('KL004');
  });

  it('përqindjet në server janë të njëjta si në frontend', async () => {
    for (const [total, pct] of [['100.01', [33.33, 33.33, 33.34]], ['0.05', [50, 25, 25]], ['77.77', [10, 20, 70]], ['10.00', [33.33, 33.33, 33.33]]]) {
      const server = (await db.sql('select _percent_amounts($1, $2)::text[] a', [total, pct]))[0].a.map(Number);
      const ids = pct.map((_, i) => `${i}`);
      expect(server).toEqual(computeSplitAmounts(total, ids, 'percent', Object.fromEntries(pct.map((p, i) => [`${i}`, p]))).amounts);
    }
  });

  it('pauza nuk krijon datat e kaluara; kapërcimi dhe anulimi', async () => {
    const h = await db.household('Artan');
    const u = h.users[0];
    const start = (await db.sql('select current_date - 10 d'))[0].d;
    const p = await save(h, { start_date: start, frequency: 'daily' });
    await db.op(u, 'recurring.pause', h.id, { id: p.id });
    await run(new Date(Date.now() + 5 * 864e5).toISOString(), h.id);
    expect(await dates(p.id)).toEqual([]);
    await db.op(u, 'recurring.resume', h.id, { id: p.id });
    const next = (await db.sql('select next_date, _household_today($2) t from recurring_plans where id = $1', [p.id, h.id]))[0];
    expect(next.next_date).toBe(next.t);
    await db.op(u, 'recurring.skip', h.id, { id: p.id, due_date: next.next_date });
    await run(new Date().toISOString(), h.id);
    expect(await dates(p.id)).toEqual([{ due_date: next.t, status: 'skipped' }]);
    await db.op(u, 'recurring.cancel', h.id, { id: p.id });
    expect(await run('2040-01-01T00:00Z', h.id)).toBe(0);
    await expect(db.op(u, 'recurring.resume', h.id, { id: p.id })).rejects.toThrow(/anuluar/);
  });

  it('ndryshimi prek vetëm datat e ardhshme', async () => {
    const h = await db.household('Artan');
    const today = (await db.sql('select current_date d'))[0].d;
    const p = await save(h, { auto_register: true, start_date: today, frequency: 'daily', amount: '10.00' });
    await run(new Date().toISOString(), h.id);
    const edited = await save(h, { id: p.id, base_version: 1, auto_register: true, start_date: today, frequency: 'daily', amount: '25.00' });
    expect(edited.version).toBe(2);
    await run(new Date(Date.now() + 864e5).toISOString(), h.id);
    expect((await expenses(h.id)).map((e) => e.amount)).toEqual(['10.00', '25.00']);
    expect(await code(db.op(h.users[0], 'recurring.save', h.id, plan(h.users, { id: p.id, base_version: 1 })))).toBe('KL002');
  });

  it('planet personale nuk i sheh askush tjetër; automatiku pa shumë refuzohet', async () => {
    const h = await db.household('Artan', 'Blerta');
    await save(h, { is_personal: true, title: 'Netflix' });
    expect((await db.as(h.users[1], 'select list_recurring() l'))[0].l).toEqual([]);
    expect(await db.as(h.users[1], 'select * from recurring_plans')).toEqual([]);
    expect((await db.as(h.users[0], 'select list_recurring() l'))[0].l).toHaveLength(1);
    await expect(save(h, { amount: null, auto_register: true })).rejects.toThrow(/shumë fikse/);
  });
});
