import { describe, it, expect } from 'vitest';
import { useDatabase, expense, code, expectConsistent, rng } from './helpers.js';

const db = useDatabase();
const count = async (t, hh) => (await db.sql(`select count(*) n from ${t} where household_id = $1`, [hh]))[0].n;

describe('run_operation: pa dublikata', () => {
  it('i njëjti çelës i dërguar 20 herë njëkohësisht krijon një shpenzim të vetëm', async () => {
    const h = await db.household('Artan', 'Blerta');
    const key = crypto.randomUUID();
    const all = await Promise.all(Array.from({ length: 20 }, () => db.op(h.users[0], 'expense.create', h.id, expense(h.users), key)));
    expect(await count('expenses', h.id)).toBe(1);
    expect(new Set(all.map((r) => r.result.id)).size).toBe(1);
    expect(all.filter((r) => !r.replayed)).toHaveLength(1);
  });

  it('i njëjti çelës me përmbajtje tjetër refuzohet (KL001)', async () => {
    const h = await db.household('Artan');
    const key = crypto.randomUUID();
    await db.op(h.users[0], 'expense.create', h.id, expense(h.users), key);
    expect(await code(db.op(h.users[0], 'expense.create', h.id, expense(h.users, { total_amount: '31.00' }), key))).toBe('KL001');
    expect(await count('expenses', h.id)).toBe(1);
  });

  it('gabimi në mes nuk lë asgjë pas dhe çelësi mund të përdoret sërish', async () => {
    const h = await db.household('Artan', 'Blerta');
    const key = crypto.randomUUID();
    const bad = expense(h.users, { split_mode: 'exact', split_amounts: ['10.00', '10.00'] });
    await expect(db.op(h.users[0], 'expense.create', h.id, bad, key)).rejects.toThrow(/nuk janë të barabarta/);
    expect(await count('expenses', h.id)).toBe(0);
    expect((await db.op(h.users[0], 'expense.create', h.id, expense(h.users), key)).replayed).toBe(false);
  });

  it('dy çelësa të ndryshëm janë dy shpenzime; të njëjtin çelës mund ta ketë përdorues tjetër', async () => {
    const h = await db.household('Artan', 'Blerta');
    const key = crypto.randomUUID();
    await Promise.all([db.op(h.users[0], 'expense.create', h.id, expense(h.users), key), db.op(h.users[1], 'expense.create', h.id, expense(h.users), key), db.op(h.users[0], 'expense.create', h.id, expense(h.users))]);
    expect(await count('expenses', h.id)).toBe(3);
  });

  it('veprimi i një banese të lënë refuzohet (KL003), lloji i panjohur gjithashtu (KL006)', async () => {
    const h = await db.household('Artan');
    const other = await db.household('Drini');
    expect(await code(db.op(h.users[0], 'expense.create', other.id, expense(other.users)))).toBe('KL003');
    expect(await code(db.op(h.users[0], 'expense.explode', h.id, {}))).toBe('KL006');
    expect(await code(db.op(h.users[0], "x'); drop table expenses; --", h.id, {}))).toBe('KL006');
  });
});

describe('versionet dhe konfliktet', () => {
  it('dy pajisje që ndryshojnë të njëjtin version: vetëm njëra fiton, tjetra merr KL002 me vlerën aktuale', async () => {
    const h = await db.household('Artan', 'Blerta');
    const { result } = await db.op(h.users[0], 'expense.create', h.id, expense(h.users));
    const edits = await Promise.allSettled(['40.00', '50.00'].map((total_amount) => db.op(h.users[0], 'expense.update', h.id, expense(h.users, { id: result.id, base_version: 1, total_amount }))));
    const lost = edits.find((r) => r.status === 'rejected').reason;
    expect(edits.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(lost.code).toBe('KL002');
    expect(JSON.parse(lost.detail).version).toBe(2);
    await expectConsistent(db, h);
  });

  it('ndryshimi i vetëm i pjesëve rrit versionin; lidhja e faturës jo', async () => {
    const h = await db.household('Artan', 'Blerta');
    const p = expense(h.users, { split_mode: 'exact', split_amounts: ['10.00', '20.00'] });
    const { result } = await db.op(h.users[0], 'expense.create', h.id, p);
    const second = await db.op(h.users[0], 'expense.update', h.id, { ...p, id: result.id, base_version: 1, split_amounts: ['15.00', '15.00'] });
    expect(second.result.version).toBe(2);
    await db.sql("update expenses set receipt_url = 'x' where id = $1", [result.id]);
    expect((await db.sql('select version from expenses where id = $1', [result.id]))[0].version).toBe(2);
  });

  it('ndryshimi i një shpenzimi të vjetër ruan pjesën e ish-anëtarit', async () => {
    const h = await db.household('Artan', 'Blerta', 'Drini');
    const [a, b, d] = h.users;
    const { result } = await db.op(a, 'expense.create', h.id, expense(h.users));
    await db.op(d, 'settlement.create', h.id, { from_user: d, to_user: a, amount: '10.00' });
    await db.as(d, 'select leave_household()');
    await db.op(a, 'expense.update', h.id, expense([a, b, d], { id: result.id, base_version: 1, title: 'Market (i saktë)' }));
    expect(await db.balance(a)).toEqual({ [b]: '10.00' });
    // Një ish-anëtar nuk mund të shtohet në shpenzime të reja
    expect(await code(db.op(a, 'expense.create', h.id, expense([a, d])))).toBe('KL007');
  });
});

describe('pagesat', () => {
  it('dhjetë pagesa të njëkohshme nuk e kalojnë dot borxhin', async () => {
    const h = await db.household('Artan', 'Blerta');
    const [a, b] = h.users;
    await db.op(a, 'expense.create', h.id, expense(h.users)); // Blerta i ka borxh 15
    const r = await Promise.allSettled(Array.from({ length: 10 }, () => db.op(b, 'settlement.create', h.id, { from_user: b, to_user: a, amount: '5.00' })));
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(3);
    expect(r.filter((x) => x.status === 'rejected').every((x) => x.reason.code === 'KL005')).toBe(true);
    expect(await db.balance(b)).toEqual({});
    await expectConsistent(db, h);
  });

  it('pagesa e pjesshme, e plotë dhe anulimi', async () => {
    const h = await db.household('Artan', 'Blerta');
    const [a, b] = h.users;
    await db.op(a, 'expense.create', h.id, expense(h.users));
    const { result } = await db.op(b, 'settlement.create', h.id, { from_user: b, to_user: a, amount: '4.99' });
    expect(await db.balance(b)).toEqual({ [a]: '-10.01' });
    await db.op(a, 'settlement.create', h.id, { from_user: b, to_user: a, amount: '10.01' });
    expect(await db.balance(b)).toEqual({});
    expect(await code(db.op(a, 'settlement.delete', h.id, { id: result.id }))).toBe('KL004'); // vetëm ai që e regjistroi
    await db.op(b, 'settlement.delete', h.id, { id: result.id });
    expect(await db.balance(b)).toEqual({ [a]: '-4.99' });
  });

  it('një i tretë nuk regjistron dot pagesa të të tjerëve', async () => {
    const h = await db.household('Artan', 'Blerta', 'Drini');
    const [a, b, d] = h.users;
    await db.op(a, 'expense.create', h.id, expense(h.users));
    expect(await code(db.op(d, 'settlement.create', h.id, { from_user: b, to_user: a, amount: '1.00' }))).toBe('KL004');
  });
});

describe('ndarja në centë', () => {
  it.each([['0.01', 3], ['0.02', 3], ['10.00', 3], ['100.00', 7], ['99999999.99', 6]])('%s € mes %i vetëve jep saktësisht totalin', async (total, n) => {
    const h = await db.household(...Array.from({ length: n }, (_, i) => `P${i}`));
    const { result } = await db.op(h.users[0], 'expense.create', h.id, expense(h.users, { total_amount: total }));
    expect((await db.sql('select sum(amount_owed)::text s from expense_splits where expense_id = $1', [result.id]))[0].s).toBe(total);
    await expectConsistent(db, h);
  });

  it('300 veprime të rastësishme: databaza dhe llogaritja e pavarur JS përputhen, shuma e bilanceve është 0', async () => {
    const h = await db.household('Artan', 'Blerta', 'Drini', 'Era');
    const r = rng(7);
    const live = [];
    for (let i = 0; i < 300; i++) {
      const u = h.users[Math.floor(r() * 4)];
      const members = h.users.filter(() => r() > 0.3);
      const people = members.length ? members : h.users;
      const cents = 1 + Math.floor(r() * 50000);
      const dice = r();
      if (dice < 0.6) {
        const exact = r() > 0.6;
        let left = cents;
        const parts = people.map((_, k) => { const c = k === people.length - 1 ? left : Math.floor(left * r()); left -= c; return (c / 100).toFixed(2); });
        const res = await db.op(u, 'expense.create', h.id, expense(people, { total_amount: (cents / 100).toFixed(2), is_personal: r() > 0.85, ...(exact ? { split_mode: 'exact', split_amounts: parts } : {}) }));
        live.push({ u, id: res.result.id });
      } else if (dice < 0.7 && live.length) {
        const e = live[Math.floor(r() * live.length)];
        await code(db.op(e.u, 'expense.update', h.id, expense(people, { id: e.id, total_amount: (cents / 100).toFixed(2) })));
      } else if (dice < 0.8 && live.length) {
        const e = live[Math.floor(r() * live.length)];
        await db.op(e.u, r() > 0.4 ? 'expense.archive' : 'expense.restore', h.id, { id: e.id });
      } else {
        const debt = Object.entries(await db.balance(u)).find(([, n]) => Number(n) < 0);
        if (debt) await db.op(u, 'settlement.create', h.id, { from_user: u, to_user: debt[0], amount: Math.max(0.01, -Number(debt[1]) * (r() > 0.5 ? 1 : 0.37)).toFixed(2) });
      }
    }
    await expectConsistent(db, h);
  }, 60000);
});
