import { describe, it, expect } from 'vitest';
import { useDatabase, expense } from './helpers.js';

const db = useDatabase();
const list = async (u) => (await db.as(u, 'select list_notifications() l'))[0].l;
const prefs = (u, p) => db.as(u, 'select save_notification_preferences($1)', [JSON.stringify(p)]);
const today = async () => (await db.sql('select current_date d'))[0].d;
const generate = (at) => db.sql('select generate_scheduled_notifications($1) n', [at]).then((r) => r[0].n);

describe('ngjarjet', () => {
  it('u shkojnë vetëm anëtarëve të tjerë, pa shuma në push', async () => {
    const h = await db.household('Artan Krasniqi', 'Blerta', 'Drini');
    const [a, b, d] = h.users;
    const stranger = await db.household('Zana');
    await db.op(a, 'expense.create', h.id, expense(h.users, { title: 'Qiraja', total_amount: '1200.00' }));
    expect((await list(b)).items[0]).toMatchObject({ category: 'expense_created', detail: 'Artan shtoi një shpenzim të ri: Qiraja (1.200,00 €)', link: 'expenses' });
    expect((await list(a)).items.filter((x) => x.category === 'expense_created')).toEqual([]);
    expect((await list(stranger.users[0])).items).toEqual([]);
    await db.sql("update notifications set push_after = now() - interval '1 minute' where category = 'expense_created'");
    const batch = (await db.sql('select * from claim_push_batch(100, now())')).filter((x) => x.category === 'expense_created');
    expect(batch.map((x) => x.user_id).sort()).toEqual([b, d].sort());
    expect(batch[0].body).toBe('Artan shtoi një shpenzim të ri.');
  });

  it('personalet nuk njoftojnë askënd; pagesa njofton vetëm palën tjetër', async () => {
    const h = await db.household('Artan', 'Blerta', 'Drini');
    const [a, b, d] = h.users;
    await db.op(a, 'expense.create', h.id, expense([], { is_personal: true }));
    await db.op(a, 'expense.create', h.id, expense(h.users));
    await db.op(b, 'settlement.create', h.id, { from_user: b, to_user: a, amount: '10.00' });
    expect((await list(a)).items.map((x) => x.category)).toContain('settlement');
    expect((await list(d)).items.map((x) => x.category)).not.toContain('settlement');
    expect((await list(d)).items.filter((x) => x.category === 'expense_created')).toHaveLength(1);
  });

  it('kategoritë e fikura nuk krijohen; shënimi si të lexuara', async () => {
    const h = await db.household('Artan', 'Blerta');
    const [a, b] = h.users;
    await prefs(b, { push_categories: { expense_created: false }, in_app_categories: { expense_created: false } });
    await db.op(a, 'expense.create', h.id, expense(h.users));
    expect((await list(b)).items).toEqual([]);
    await prefs(b, { in_app_categories: { expense_created: true } });
    const { result } = await db.op(a, 'expense.create', h.id, expense(h.users));
    await db.op(a, 'expense.archive', h.id, { id: result.id });
    const seen = await list(b);
    expect(seen.unread).toBe(2);
    await db.as(b, 'select mark_notifications_read($1)', [[seen.items[0].id]]);
    expect((await list(b)).unread).toBe(1);
    await db.as(b, 'select mark_notifications_read()');
    expect((await list(b)).unread).toBe(0);
    await expect(prefs(b, { push_categories: { hack: true } })).rejects.toThrow(/panjohur/);
    await expect(prefs(b, { reminder_days: [] })).rejects.toThrow(/një ditë/);
  });
});

describe('koha e push-it', () => {
  const at = async (p, now) => (await db.sql("select _push_time(jsonb_populate_record(_prefs(gen_random_uuid()), $1), $2) t", [JSON.stringify(p), now]))[0].t.toISOString();
  it('orët e qeta, edhe kur kalojnë mesnatën dhe në ndërrimin e orës', async () => {
    expect(await at({}, '2026-01-15T12:00Z')).toBe('2026-01-15T12:00:00.000Z');
    expect(await at({}, '2026-01-15T22:30Z')).toBe('2026-01-16T07:00:00.000Z'); // 23:30 -> 08:00 lokale
    expect(await at({}, '2026-01-16T03:00Z')).toBe('2026-01-16T07:00:00.000Z');
    expect(await at({}, '2026-03-28T22:30Z')).toBe('2026-03-29T06:00:00.000Z'); // ora verore: 08:00 = 06:00 UTC
    expect(await at({ quiet_start: '13:00', quiet_end: '15:00' }, '2026-01-15T13:00Z')).toBe('2026-01-15T14:00:00.000Z');
    expect(await at({ timezone: 'America/New_York' }, '2026-01-15T12:00Z')).toBe('2026-01-15T13:00:00.000Z');
  });
  it('përmbledhja ditore shkon në orën e zgjedhur', async () => {
    expect(await at({ push_frequency: 'daily', reminder_time: '18:00' }, '2026-01-15T12:00Z')).toBe('2026-01-15T17:00:00.000Z');
    expect(await at({ push_frequency: 'daily', reminder_time: '18:00' }, '2026-01-15T18:00Z')).toBe('2026-01-16T17:00:00.000Z');
  });
});

describe('radha', () => {
  it('dy dërgues paralelë nuk marrin të njëjtin njoftim; dështimi riprovohet me vonesë, deri në 5 herë', async () => {
    await db.sql("update notifications set push_state = 'none'");
    const h = await db.household('Artan', 'Blerta', 'Drini', 'Era');
    await db.op(h.users[0], 'expense.create', h.id, expense(h.users));
    let now = new Date(Date.now() + 864e5).toISOString();
    await db.sql("update notifications set push_state = 'none' where category <> 'expense_created'");
    const [x, y] = await Promise.all([1, 2].map(() => db.sql('select id from claim_push_batch(2, $1)', [now])));
    const ids = [...x, ...y].map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const r of await db.sql('select id from claim_push_batch(50, $1)', [now])) ids.push(r.id);
    expect(new Set(ids).size).toBe(3);
    await db.sql('select complete_push($1, true, $2)', [ids.slice(1), now]);
    for (let i = 1; i <= 5; i++) {
      await db.sql('select complete_push($1, false, $2)', [[ids[0]], now]);
      const s = (await db.sql('select push_state, push_attempts, push_after from notifications where id = $1', [ids[0]]))[0];
      expect(s.push_state).toBe(i === 5 ? 'failed' : 'pending');
      if (i < 5) {
        expect(await db.sql('select * from claim_push_batch(50, $1)', [now])).toEqual([]);
        now = s.push_after.toISOString();
        expect(await db.sql('select * from claim_push_batch(50, $1)', [now])).toHaveLength(1);
      }
    }
  });
  it('zgjon send-push vetëm kur sekretet ekzistojnë', async () => {
    const h = await db.household('Artan', 'Blerta');
    await db.sql('update notification_preferences set quiet_start = null');
    for (const u of h.users) await prefs(u, { quiet_start: null, quiet_end: null });
    await db.op(h.users[0], 'expense.create', h.id, expense(h.users));
    expect(await db.sql('select * from net.calls')).toEqual([]);
    await db.sql("insert into vault.decrypted_secrets values ('push_function_url', 'http://fn'), ('push_webhook_secret', 's')");
    await db.op(h.users[0], 'expense.create', h.id, expense(h.users));
    expect((await db.sql('select body from net.calls'))[0].body).toEqual({ type: 'DISPATCH' });
    await db.sql('delete from vault.decrypted_secrets');
  });
});

describe('kujtesat e planifikuara', () => {
  it('borxhi një herë në javë, qiraja që afrohet, konfirmimi dhe vonesa, pa dublikata', async () => {
    const h = await db.household('Artan', 'Blerta');
    const [a, b] = h.users;
    await db.op(a, 'expense.create', h.id, expense(h.users));
    const { result } = await db.op(a, 'recurring.save', h.id, { title: 'Qiraja', kind: 'rent', category: 'Banesë', amount: '300', member_ids: h.users, frequency: 'monthly', start_date: '2031-01-10', remind_days: 2 });
    const cats = async (u) => (await list(u)).items.map((x) => x.category).filter((c) => !['expense_created', 'member_joined'].includes(c)).sort();

    await generate('2031-01-08T07:00Z'); // 08:00, para orës së kujtesave (10:00)
    expect(await cats(b)).toEqual([]);
    await Promise.all([1, 2, 3].map(() => generate('2031-01-08T10:00Z')));
    expect(await cats(b)).toEqual(['debt_reminder']);
    expect(await cats(a)).toEqual(['payment_upcoming']);
    expect((await list(a)).items[0].detail).toContain('10.01.2031');
    await db.sql("select process_recurring('2031-01-10T08:00Z', $1)", [h.id]);
    await generate('2031-01-10T10:00Z');
    expect(await cats(a)).toEqual(['payment_upcoming', 'recurring']);
    await generate('2031-01-11T10:00Z');
    await generate('2031-01-13T10:00Z');
    await generate('2031-01-14T10:00Z');
    expect(await cats(a)).toEqual(['payment_overdue', 'payment_upcoming', 'recurring']);
    expect(await cats(b)).toEqual(['debt_reminder', 'debt_reminder']); // java e re
    expect(result.id).toBeTruthy();
  });

  it('përmbledhja javore dhe mujore', async () => {
    const h = await db.household('Artan');
    await db.sql("insert into expenses (household_id, paid_by, created_by, title, total_amount, expense_date) values ($1, $2, $2, 'X', 42.50, '2031-08-30')", [h.id, h.users[0]]);
    await db.sql('insert into expense_splits select id, paid_by, total_amount from expenses where household_id = $1', [h.id]);
    await generate('2031-09-01T10:00Z'); // e hënë dhe data 1
    expect((await list(h.users[0])).items.map((x) => x.detail)).toEqual(expect.arrayContaining(['Javën e kaluar banesa shpenzoi 42,50 €.', 'Muajin e kaluar shpenzove 42,50 €.']));
  });

  it('buxheti paralajmëron një herë te kufiri dhe një herë kur tejkalohet', async () => {
    const h = await db.household('Artan', 'Blerta');
    const [a, b] = h.users;
    const d = await today();
    await db.op(a, 'budget.save', h.id, { scope: 'household', month: d, amount: '100' });
    const seen = async (u) => (await list(u)).items.map((x) => x.category).filter((c) => c.startsWith('budget'));
    await db.op(a, 'expense.create', h.id, expense(h.users, { total_amount: '79.99', expense_date: d }));
    expect(await seen(b)).toEqual([]);
    await db.op(a, 'expense.create', h.id, expense(h.users, { total_amount: '0.01', expense_date: d }));
    await db.op(a, 'expense.create', h.id, expense(h.users, { total_amount: '5', expense_date: d }));
    expect(await seen(b)).toEqual(['budget_warning']);
    await db.op(a, 'expense.create', h.id, expense(h.users, { total_amount: '15.01', expense_date: d }));
    await db.sql('select run_hourly()');
    expect(await seen(b)).toEqual(['budget_exceeded', 'budget_warning']);
  });
});

describe('preferencat', () => {
  it('ndryshimet e njëkohshme nga disa pajisje ruhen të gjitha', async () => {
    const [a] = (await db.household('Artan', 'Blerta')).users;
    const categories = ['expense_created', 'settlement', 'member_joined', 'debt_reminder', 'recurring', 'monthly_summary'];
    await Promise.all([
      ...categories.map((c) => prefs(a, { in_app_categories: { [c]: false } })),
      ...categories.map((c) => prefs(a, { push_categories: { [c]: false } })),
      prefs(a, { quiet_start: null, quiet_end: null }),
      prefs(a, { reminder_time: '07:30' })
    ]);
    const [{ p }] = await db.as(a, 'select get_notification_preferences() p');
    const off = Object.fromEntries(categories.map((c) => [c, false]));
    expect(p).toMatchObject({ in_app_categories: off, push_categories: off, quiet_start: null, quiet_end: null, reminder_time: '07:30:00' });
  });
});
