import { describe, it, expect } from 'vitest';
import { useDatabase, expense, code } from './helpers.js';

const db = useDatabase();
const status = async (u, m = '2026-01-01') => (await db.as(u, 'select budget_status($1) s', [m]))[0].s;
const save = (h, u, extra = {}) => db.op(u, 'budget.save', h.id, { scope: 'household', month: '2026-01-01', amount: '100.00', ...extra });

describe('buxhetet', () => {
  it('personali numëron pjesën time, i banesës shumën e plotë; të huajt nuk e shohin personalin', async () => {
    const h = await db.household('Artan', 'Blerta');
    const [a, b] = h.users;
    await db.op(a, 'expense.create', h.id, expense(h.users, { total_amount: '30.01' }));
    await db.op(a, 'expense.create', h.id, expense([], { is_personal: true, total_amount: '7.10' }));
    await db.op(a, 'expense.create', h.id, expense(h.users, { expense_date: '2025-12-31', total_amount: '20.00' }));
    await save(h, a);
    await save(h, a, { scope: 'personal', category: 'Ushqim', amount: '50.00' });
    const mine = await status(a);
    expect(mine.map((x) => [x.scope, x.spent, x.previous_spent])).toEqual([['household', 30.01, 20], ['personal', 22.1, 10]]);
    expect((await status(b)).map((x) => x.scope)).toEqual(['household']);
    expect(await db.as(b, 'select * from budgets where owner_id is not null')).toEqual([]);
    expect(JSON.stringify(await db.as(b, 'select * from search_history()'))).not.toContain('"is_personal":true');
  });

  it('dy pajisje me vlera të ndryshme: konflikt me vlerën e serverit, jo mbishkrim', async () => {
    const h = await db.household('Artan', 'Blerta');
    const [a, b] = h.users;
    const r = await Promise.allSettled([save(h, a, { amount: '100.00' }), save(h, b, { amount: '200.00' })]);
    const lost = r.find((x) => x.status === 'rejected').reason;
    expect(lost.code).toBe('KL002');
    const current = (await status(a))[0];
    expect(JSON.parse(lost.detail).amount).toBe(current.amount);
    await save(h, b, { amount: '250.00', base_version: current.version });
    expect((await status(a))[0].amount).toBe(250);
    // E njëjta vlerë nga pajisja tjetër nuk është konflikt
    expect(await code(save(h, a, { amount: '250.00' }))).toBe('OK');
  });

  it('rinovimi mujor: një herë, nga muaji më i afërt, dhe jo pas fshirjes', async () => {
    const h = await db.household('Artan');
    const a = h.users[0];
    await save(h, a, { month: '2026-01-01' });
    await save(h, a, { month: '2026-01-01', category: 'Ujë', auto_renew: false });
    await Promise.all([1, 2, 3].map(() => db.sql("select renew_budgets('2026-03-05T10:00Z', $1)", [h.id])));
    const march = await status(a, '2026-03-01');
    expect(march.map((x) => [x.category, x.amount])).toEqual([[null, 100]]);
    await db.op(a, 'budget.delete', h.id, { id: march[0].id });
    await db.sql("select renew_budgets('2026-03-06T10:00Z', $1)", [h.id]);
    expect(await status(a, '2026-03-01')).toEqual([]);
    expect(await status(a, '2026-01-01')).toHaveLength(2);
  });

  it('një anëtar nuk fshin dot buxhetin personal të tjetrit', async () => {
    const h = await db.household('Artan', 'Blerta');
    const { result } = await save(h, h.users[0], { scope: 'personal' });
    expect(await code(db.op(h.users[1], 'budget.delete', h.id, { id: result.id }))).toBe('KL004');
  });
});
