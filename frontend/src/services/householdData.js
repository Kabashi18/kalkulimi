// ==============================================================================
// TË DHËNAT E BANESËS: një kopje e vetme në memorie për të gjitha ekranet
// ==============================================================================
// Ndërrimi i ekranit ose i muajit tregon menjëherë çfarë dihet dhe rifreskon në sfond. Kërkesat e njëpasnjëshme
// bashkohen; një përgjigje e vjetër nuk mbishkruan kurrë një më të re.
import { useSyncExternalStore, useEffect, useMemo } from 'react';
import { expenseApi } from '../api/expenseApi';
import { householdApi } from '../api/householdApi';
import { computeBalancesForUser, balancesFromRows, isInMonth, addMonths, todayISO, expenseDateOf } from '../utils/balances';
import { applyPending } from '../utils/pendingOverlay';
import { watchRequest, monitor } from '../lib/monitor';
import { useWorkspace, useDataChanged, loadWithSnapshot, emitDataChanged, getWorkspace, syncNow } from './workspace';

const MAX_MONTHS = 24;
const STALE_MS = 30000;
const EMPTY = { core: null, months: {}, loading: true, error: null, savedAt: null, loadedAt: 0 };

let scope = '';
let state = EMPTY;
let running = null;
let again = false;
let legacyAll = null; // pa migrime bilanci kërkon gjithë historikun
const listeners = new Set();
const set = (patch) => {
  state = { ...state, ...patch };
  listeners.forEach((f) => f());
};
const subscribe = (f) => {
  listeners.add(f);
  return () => listeners.delete(f);
};
const keyOf = (month) => todayISO(month).slice(0, 7);
export const resetHouseholdData = () => {
  scope = '';
  legacyAll = null;
  again = false;
  running = null;
  set(EMPTY);
};

const weekStart = () => {
  const d = new Date();
  return todayISO(new Date(d.getFullYear(), d.getMonth(), d.getDate() - 6));
};

const loadCore = async ({ householdId, userId, v2 }) => {
  if (!v2) {
    const [members, expenses, settlements] = await Promise.all([householdApi.getMembers(householdId), expenseApi.listExpenses(householdId), expenseApi.listSettlements(householdId)]);
    legacyAll = { expenses, settlements };
    const from = weekStart();
    return {
      members,
      balance: computeBalancesForUser(userId, expenses, settlements, members),
      settlements: settlements.slice(0, 20),
      week: expenses.filter((e) => e.expense_date >= from),
      hasAny: expenses.length > 0
    };
  }
  const [members, rows, settlements, week, hasAny] = await Promise.all([
    householdApi.getMembers(householdId),
    expenseApi.getBalances(),
    expenseApi.listSettlements(householdId, { limit: 20 }),
    expenseApi.listExpenses(householdId, { v2, from: weekStart() }),
    expenseApi.hasExpenses(householdId)
  ]);
  return { members, balance: balancesFromRows(rows, members), settlements, week, hasAny };
};

const loadMonth = async ({ householdId, v2 }, month) => {
  const next = addMonths(month, 1);
  if (!v2 && legacyAll) {
    return {
      expenses: legacyAll.expenses.filter((e) => isInMonth(e, month)),
      settlements: legacyAll.settlements.filter((s) => new Date(s.created_at) >= month && new Date(s.created_at) < next)
    };
  }
  const last = new Date(next.getFullYear(), next.getMonth(), 0);
  const [expenses, settlements] = await Promise.all([
    expenseApi.listExpenses(householdId, { v2, from: todayISO(month), to: todayISO(last) }),
    expenseApi.listSettlements(householdId, { from: month.toISOString(), before: next.toISOString() })
  ]);
  return { expenses, settlements };
};

const storeMonth = (key, value) => {
  const months = { ...state.months };
  delete months[key];
  months[key] = value;
  const keys = Object.keys(months);
  if (keys.length > MAX_MONTHS) delete months[keys[0]];
  set({ months });
};

let current = null; // { householdId, userId, v2, month }

const refresh = () => {
  if (!current) return null;
  if (running) {
    again = true;
    return running;
  }
  const mine = scope;
  const ctx = current;
  const key = keyOf(ctx.month);
  const run = (async () => {
    try {
      const startedAt = Date.now();
      const getMonth = () => watchRequest('month', () => loadWithSnapshot(`month-${key}`, () => loadMonth(ctx, ctx.month)));
      const early = ctx.v2 ? getMonth() : null; // pa migrime muaji nxirret nga i njëjti lexim i plotë
      early?.catch(() => {});
      const core = await watchRequest('dashboard', () => loadWithSnapshot('core', () => loadCore(ctx)));
      const month = await (early || getMonth());
      if (mine !== scope) return;
      // Muajt e tjerë të ruajtur mund të jenë vjetruar: mbeten të dukshëm, por rilexohen kur hapen
      const months = Object.fromEntries(Object.entries(state.months).map(([k, v]) => [k, { ...v, stale: true }]));
      state = { ...state, months };
      storeMonth(key, month.data);
      // Serveri u arrit: një dërgim me përgjigje të humbur sqarohet tani, jo në fund të pauzës së riprovimit
      if (!core.savedAt && getWorkspace().ops.some((o) => o.status === 'pending' && o.attempted)) syncNow({ force: true });
      set({ core: core.data, error: null, savedAt: core.savedAt || month.savedAt, loadedAt: core.savedAt || startedAt });
    } catch (err) {
      if (mine === scope) set({ error: err?.message || 'Nuk mund të lidhet me serverin. Kontrolloni internetin.' });
    } finally {
      if (mine === scope) {
        running = null;
        set({ loading: false });
        if (again) {
          again = false;
          refresh();
        }
      }
    }
  })();
  running = run;
  return run;
};

const openMonth = async (month) => {
  if (!current) return;
  const key = keyOf(month);
  const mine = scope;
  current = { ...current, month };
  const cached = state.months[key];
  if (!state.core || (cached && !cached.stale)) return;
  try {
    const { data } = await watchRequest('month', () => loadWithSnapshot(`month-${key}`, () => loadMonth(current, month)));
    if (mine === scope) storeMonth(key, data);
  } catch (err) {
    if (mine === scope) set({ error: err?.message });
  }
};

/** Realtime + rifreskimi pas kthimit nga sfondi. Thirret një herë, nga ekrani kryesor. */
export const useHouseholdSync = (household, userId) => {
  const { mode } = useWorkspace();
  const v2 = mode === 'v2';
  const ready = mode !== 'checking';
  useEffect(() => {
    if (!ready) return undefined;
    const next = `${household.id}|${userId}|${v2}`;
    if (scope !== next) {
      resetHouseholdData();
      scope = next;
      current = { householdId: household.id, userId, v2, month: current?.month || new Date(new Date().getFullYear(), new Date().getMonth(), 1) };
    }
    refresh();
    if (v2) expenseApi.syncHousehold().catch(() => {});
    const stop = expenseApi.subscribeToHousehold(household.id, emitDataChanged, { v2, userId, onProblem: (status) => monitor.report('realtime', status) });
    const onVisible = () => document.visibilityState === 'visible' && Date.now() - state.loadedAt > STALE_MS && emitDataChanged();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [household.id, userId, v2, ready]);
  useDataChanged(refresh);
};

export const useHouseholdData = (month, userId) => {
  const snapshot = useSyncExternalStore(subscribe, () => state);
  const { ops } = useWorkspace();
  const key = keyOf(month);
  useEffect(() => {
    openMonth(month);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const { core, loadedAt } = snapshot;
  const monthData = snapshot.months[key];
  const members = core?.members;

  const enrich = useMemo(() => {
    const names = Object.fromEntries((members || []).map((m) => [m.id, m.name]));
    const nameOf = (id) => names[id] || 'Ish-anëtar';
    const expense = (e) => ({
      ...e,
      paid_by_user_id: e.paid_by,
      paid_by_name: nameOf(e.paid_by),
      is_payer: e.paid_by === userId ? 1 : 0,
      // Ndryshimi / fshirja lejohet për paguesin dhe për atë që e regjistroi
      can_edit: e.paid_by === userId || e.created_by === userId,
      member_ids: e.splits.map((s) => s.user_id)
    });
    return { expense, settlement: (s) => ({ ...s, from_name: nameOf(s.from_user), to_name: nameOf(s.to_user) }) };
  }, [members, userId]);

  const confirmed = useMemo(() => monthData?.expenses || [], [monthData]);
  const expenses = useMemo(
    () => applyPending(confirmed, ops, { userId, loadedAt }).filter((e) => isInMonth(e, month)).map(enrich.expense),
    [confirmed, ops, userId, loadedAt, enrich, key] // eslint-disable-line react-hooks/exhaustive-deps
  );
  const week = useMemo(() => {
    const from = expenseDateOf({ expense_date: weekStart() });
    return applyPending(core?.week || [], ops, { userId, loadedAt }).filter((e) => expenseDateOf(e) >= from).map(enrich.expense);
  }, [core, ops, userId, loadedAt, enrich]);
  const settlements = useMemo(() => (core?.settlements || []).map(enrich.settlement), [core, enrich]);
  const pendingSettlements = useMemo(
    () => ops.filter((o) => o.type === 'settlement.create' && o.status !== 'synced').map((o) => enrich.settlement({ id: o.id, ...o.payload, status: o.status })),
    [ops, enrich]
  );

  return {
    loading: snapshot.loading && !core,
    monthLoading: !monthData,
    error: snapshot.error,
    savedAt: snapshot.savedAt,
    members: members || [],
    balance: core?.balance,
    settlements,
    pendingSettlements,
    // Totalet: vetëm të dhëna të konfirmuara nga serveri
    confirmed,
    monthSettlements: monthData?.settlements || [],
    expenses,
    week,
    hasAny: Boolean(core?.hasAny) || expenses.length > 0,
    enrich: enrich.expense
  };
};
