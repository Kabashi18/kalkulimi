import { describe, it, expect } from 'vitest';
import { useDatabase, expense, code, expectConsistent } from './helpers.js';

const db = useDatabase();
const history = (u, args = '') => db.as(u, `select * from search_history(${args})`);

describe('koshi', () => {
  it('arkivimi e heq nga bilanci dhe nga lista; rikthimi e sjell pa dublikata', async () => {
    const h = await db.household('Artan', 'Blerta');
    const [a, b] = h.users;
    const { result } = await db.op(a, 'expense.create', h.id, expense(h.users));
    const splits = () => db.sql('select * from expense_splits where expense_id = $1 order by user_id', [result.id]);
    const before = await splits();
    await db.op(a, 'expense.archive', h.id, { id: result.id, base_version: 1 });
    expect(await db.balance(b)).toEqual({});
    expect(await db.as(b, 'select * from expenses')).toEqual([]);
    expect(await db.as(b, 'select * from expense_splits')).toEqual([]);
    expect(await db.as(b, 'select title, can_restore from list_trash()')).toEqual([{ title: 'Market', can_restore: false }]);
    expect(await code(db.op(b, 'expense.restore', h.id, { id: result.id }))).toBe('KL004');

    await Promise.all(Array.from({ length: 5 }, () => db.op(a, 'expense.restore', h.id, { id: result.id })));
    expect(await splits()).toEqual(before);
    expect(await db.balance(b)).toEqual({ [a]: '-15.00' });
    expect((await history(b)).filter((x) => x.action === 'restored')).toHaveLength(1);
    await expectConsistent(db, h);
  });

  it('fshirja përfundimtare lejohet vetëm nga koshi', async () => {
    const h = await db.household('Artan');
    const { result } = await db.op(h.users[0], 'expense.create', h.id, expense(h.users));
    expect(await code(db.op(h.users[0], 'expense.purge', h.id, { id: result.id }))).toBe('KL004');
    await db.op(h.users[0], 'expense.archive', h.id, { id: result.id });
    await db.op(h.users[0], 'expense.purge', h.id, { id: result.id });
    expect(await db.sql('select 1 from expenses where id = $1', [result.id])).toEqual([]);
  });

  it('pastrimi respekton afatin e banesës dhe nuk prek asnjë foto të përdorur', async () => {
    const h = await db.household('Artan');
    const a = h.users[0];
    await db.as(a, 'select set_household_preferences(null, 90)');
    const make = async (path, age) => {
      const { result } = await db.op(a, 'expense.create', h.id, expense(h.users));
      await db.sql("insert into storage.objects (bucket_id, name, created_at) values ('receipts', $1, now() - interval '200 days')", [path]);
      await db.sql(`update expenses set receipt_url = $2, deleted_at = ${age === null ? 'null' : `now() - interval '${age} days'`} where id = $1`, [result.id, path]);
      return result.id;
    };
    const active = await make('aktiv.jpg', null);
    const recent = await make('kosh-i-ri.jpg', 60);
    const old = await make('kosh-i-vjeter.jpg', 91);
    await db.sql("insert into storage.objects (bucket_id, name, created_at) values ('receipts', 'jetim.jpg', now() - interval '8 days'), ('receipts', 'jetim-i-ri.jpg', now())");
    await db.sql('select purge_expired_trash()');
    const left = (await db.sql('select id from expenses where household_id = $1', [h.id])).map((r) => r.id);
    expect(left.sort()).toEqual([active, recent].sort());
    expect(left).not.toContain(old);
    expect((await db.sql('select path from list_removable_receipts()')).map((r) => r.path).sort()).toEqual(['jetim.jpg', 'kosh-i-vjeter.jpg']);
  });
});

describe('historiku', () => {
  it('ruan aktorin, vlerat para/pas dhe pjesët; ruajtja pa ndryshim nuk regjistrohet', async () => {
    const h = await db.household('Artan', 'Blerta');
    const [a, b] = h.users;
    const { result } = await db.op(a, 'expense.create', h.id, expense(h.users));
    await db.op(a, 'expense.update', h.id, expense([a], { id: result.id, total_amount: '40.00', category: 'Ujë' }));
    await db.op(a, 'expense.update', h.id, expense([a], { id: result.id, total_amount: '40.00', category: 'Ujë' }));
    const rows = await history(b);
    expect(rows.map((x) => x.action)).toEqual(['updated', 'created']);
    expect(rows[0]).toMatchObject({ actor_id: a, actor_name: 'Artan', old_values: { total_amount: 30, category: 'Ushqim', splits: { [a]: 15, [b]: 15 } }, new_values: { total_amount: 40, category: 'Ujë', splits: { [a]: 40 } } });
    expect(await history(b, "p_query => 'market', p_action => 'updated'")).toHaveLength(1);
    expect(await history(b, "p_query => 'nuk ekziston'")).toHaveLength(0);
    expect(await history(b, `p_before => ${rows[0].id}`)).toHaveLength(1);
  });

  it('shpenzimet personale nuk rrjedhin te banesa, as kur kthehen në të përbashkëta', async () => {
    const h = await db.household('Artan', 'Blerta');
    const [a, b] = h.users;
    const { result } = await db.op(a, 'expense.create', h.id, expense([], { is_personal: true, title: 'Dhuratë sekrete' }));
    expect(await history(b)).toEqual([]);
    expect(await history(a)).toHaveLength(1);
    await db.op(a, 'expense.update', h.id, expense(h.users, { id: result.id, title: 'Market' }));
    expect(JSON.stringify(await history(b))).not.toContain('sekrete');
    await db.op(a, 'expense.update', h.id, expense([], { id: result.id, is_personal: true, title: 'Sërish sekret' }));
    const seen = await history(b);
    expect(seen[0].action).toBe('made_private');
    expect(JSON.stringify(seen)).not.toContain('Sërish sekret');
  });

  it('frontend-i i vjetër (save_expense / delete / insert) regjistrohet gjithashtu', async () => {
    const h = await db.household('Artan', 'Blerta');
    const [a, b] = h.users;
    const e = (await db.as(a, 'select * from save_expense(null, $1, 20, $2, false, $3)', ['Vjetër', 'Ushqim', h.users]))[0];
    await db.as(b, 'insert into settlements (household_id, from_user, to_user, amount, created_by) values ($1, $2, $3, 10, $2)', [h.id, b, a]);
    await db.as(a, 'delete from expenses where id = $1', [e.id]);
    const rows = await history(b);
    expect(rows.map((x) => `${x.entity}.${x.action}`)).toEqual(['expense.purged', 'settlement.created', 'expense.created']);
    expect(rows[0].old_values).toMatchObject({ title: 'Vjetër', splits: { [a]: 10, [b]: 10 } });
  });

  it('askush nuk mund ta ndryshojë ose fshijë', async () => {
    const h = await db.household('Artan');
    await db.op(h.users[0], 'expense.create', h.id, expense(h.users));
    for (const q of ["update audit_log set actor_name = 'X'", 'delete from audit_log', "insert into audit_log (household_id, entity, entity_id, action) values (gen_random_uuid(), 'x', 'x', 'x')"])
      expect(await code(db.as(h.users[0], q))).toBe('42501');
    await expect(db.sql("update audit_log set actor_name = 'X'")).rejects.toThrow(/nuk mund të ndryshohet/);
  });
});
