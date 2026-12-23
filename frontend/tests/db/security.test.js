import { describe, it, expect } from 'vitest';
import { useDatabase, expense, code } from './helpers.js';

const db = useDatabase();

// Çdo funksion që mund ta thërrasë një përdorues i kyçur. Shtimi i një funksioni të ri kërkon ndryshim të vetëdijshëm këtu.
const PUBLIC_API = ['app_capabilities', 'budget_status', 'create_household', 'debt_history', 'delete_expo_push_token', 'delete_push_subscription', 'financial_report',
  'get_notification_preferences', 'household_ledger', 'join_household', 'leave_household', 'list_notifications', 'list_recurring', 'list_trash', 'log_client_events',
  'mark_notifications_read', 'my_balances', 'my_household_id', 'regenerate_household_code', 'run_operation', 'save_expense', 'save_expo_push_token', 'save_notification_preferences',
  'save_push_subscription', 'search_history', 'set_expense_receipt', 'set_household_preferences', 'set_my_avatar', 'sync_my_household'];

const callable = async (role) =>
  (await db.sql(`select distinct p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and has_function_privilege($1, p.oid, 'execute') order by 1`, [role])).map((r) => r.proname);

describe('sipërfaqja publike', () => {
  it('përdoruesi i kyçur thërret vetëm funksionet e listuara', async () => {
    expect((await callable('authenticated')).filter((f) => f !== 'handle_new_user')).toEqual(PUBLIC_API);
  });
  it('një vizitor i pakyçur nuk thërret asnjë funksion me të dhëna', async () => {
    expect((await callable('anon')).filter((f) => !['handle_new_user', 'my_household_id'].includes(f))).toEqual([]);
  });
  it('çdo tabelë ka RLS dhe tabelat e reja nuk shkruhen dot drejtpërdrejt', async () => {
    expect(await db.sql("select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity")).toEqual([]);
    const h = await db.household('Artan');
    for (const t of ['financial_operations', 'audit_log', 'recurring_plans', 'recurring_occurrences', 'budgets', 'notifications', 'notification_preferences', 'sync_state', 'client_events', 'client_event_quota', 'receipt_cleanup_queue', 'app_migrations']) {
      expect(await code(db.as(h.users[0], `delete from ${t}`)), t).toBe('42501');
      expect(await code(db.as(h.users[0], `insert into ${t} default values`)), t).toBe('42501');
    }
  });
  it('funksionet security definer kanë search_path të fiksuar', async () => {
    expect(await db.sql("select proname from pg_proc where pronamespace = 'public'::regnamespace and prosecdef and not exists (select 1 from unnest(coalesce(proconfig, '{}')) c where c like 'search_path=%')")).toEqual([]);
  });
});

describe('izolimi mes banesave', () => {
  it('një banesë tjetër nuk sheh dhe nuk ndryshon asgjë', async () => {
    const h = await db.household('Artan', 'Blerta');
    const [a] = h.users;
    const intruder = (await db.household('Zana')).users[0];
    const { result } = await db.op(a, 'expense.create', h.id, expense(h.users));
    const personal = (await db.op(a, 'expense.create', h.id, expense([], { is_personal: true }))).result;
    const { result: budget } = await db.op(a, 'budget.save', h.id, { scope: 'household', month: '2026-01-01', amount: '10' });
    const { result: plan } = await db.op(a, 'recurring.save', h.id, { title: 'X', amount: '1', member_ids: h.users, frequency: 'monthly', start_date: '2030-01-01' });
    for (const t of ['expenses', 'expense_splits', 'settlements', 'audit_log', 'recurring_plans', 'recurring_occurrences', 'budgets', 'notifications'])
      expect(await db.as(intruder, `select * from ${t}`), t).toEqual([]);
    expect((await db.as(intruder, 'select scope_id from sync_state')).every((r) => r.scope_id !== h.id && !h.users.includes(r.scope_id))).toBe(true);
    const own = (await db.as(intruder, 'select my_household_id() id'))[0].id;
    for (const [type, p] of [['expense.update', { ...expense([intruder]), id: result.id }], ['expense.archive', { id: result.id }], ['budget.delete', { id: budget.id }], ['recurring.cancel', { id: plan.id }]]) {
      expect(await code(db.op(intruder, type, h.id, p)), type).toBe('KL003');
      expect(await code(db.op(intruder, type, own, p)), type).toBe('KL004');
    }
    expect((await db.as(intruder, "select financial_report('2020-01-01', '2030-01-01') r"))[0].r.total).toBe(0);
    // Brenda banesës: personalet mbeten private edhe në raport, ndryshim dhe kosh
    const b = h.users[1];
    expect(await code(db.op(b, 'expense.archive', h.id, { id: personal.id }))).toBe('KL004');
    expect((await db.as(b, "select financial_report('2020-01-01', '2030-01-01', 'personal') r"))[0].r.total).toBe(15);
  });

  it('ai që e regjistroi nuk e ndryshon dot shpenzimin pasi paguesi e ka bërë personal', async () => {
    const h = await db.household('Artan', 'Blerta');
    const [a, b] = h.users;
    const { result } = await db.op(a, 'expense.create', h.id, expense(h.users, { paid_by: b }));
    await db.op(b, 'expense.update', h.id, expense([], { id: result.id, is_personal: true }));
    expect(await code(db.op(a, 'expense.update', h.id, expense(h.users, { id: result.id })))).toBe('KL004');
    expect(await code(db.op(a, 'expense.archive', h.id, { id: result.id }))).toBe('KL004');
  });

  it('nuk ndërrohet banesa me borxhe të hapura; kodet e reja kanë 8 shifra dhe mund të ndërrohen', async () => {
    const h = await db.household('Artan', 'Blerta');
    const other = await db.household('Zana');
    expect(h.code).toMatch(/^BANESA-\d{8}$/);
    await db.op(h.users[0], 'expense.create', h.id, expense(h.users));
    await expect(db.as(h.users[1], 'select join_household($1)', [other.code])).rejects.toThrow(/borxhet/);
    await expect(db.as(h.users[1], "select create_household('X')")).rejects.toThrow(/borxhet/);
    const fresh = (await db.as(h.users[0], 'select regenerate_household_code() c'))[0].c;
    expect(fresh).not.toBe(h.code);
    await expect(db.as(other.users[0], 'select join_household($1)', [h.code])).rejects.toThrow(/nuk ekziston/);
  });

  it('faturat: i lexon vetëm banesa, dhe jo për shpenzime personale', async () => {
    const h = await db.household('Artan', 'Blerta');
    const [a, b] = h.users;
    const z = (await db.household('Zana')).users[0];
    const put = async (payload) => {
      const path = `${h.id}/${a}/${crypto.randomUUID()}.jpg`;
      const { result } = await db.op(a, 'expense.create', h.id, payload);
      await db.as(a, "insert into storage.objects (bucket_id, name) values ('receipts', $1)", [path]);
      await db.as(a, 'select set_expense_receipt($1, $2)', [result.id, path]);
      return path;
    };
    const shared = await put(expense(h.users));
    await put(expense([], { is_personal: true }));
    expect((await db.as(b, 'select name from storage.objects')).map((r) => r.name)).toEqual([shared]);
    expect(await db.as(z, 'select name from storage.objects')).toEqual([]);
    expect(await code(db.as(z, "insert into storage.objects (bucket_id, name) values ('receipts', $1)", [`${h.id}/${z}/x.jpg`]))).toBe('42501');
  });

  it('gabimet teknike kanë kuotë dhe nuk lexohen dot nga përdoruesit', async () => {
    const h = await db.household('Artan');
    const send = async () => (await db.as(h.users[0], 'select log_client_events($1) n', [JSON.stringify(Array.from({ length: 50 }, () => ({ kind: 'error', message: 'x' })))]))[0].n;
    const sent = [];
    for (let i = 0; i < 7; i++) sent.push(await send());
    expect(sent).toEqual([20, 20, 20, 20, 20, 0, 0]);
    expect(await code(db.as(h.users[0], 'select * from client_events'))).toBe('42501');
  });
});
