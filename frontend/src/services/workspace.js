// ==============================================================================
// HAPËSIRA E PËRDORUESIT TË KYÇUR: ruajtja në pajisje, radha, gjendja e lidhjes, sinjali i ndryshimeve
// ==============================================================================
import { useSyncExternalStore, useEffect, useRef } from 'react';
import { openUserStore, deleteUserStore } from '../lib/userStore';
import { isNetworkError } from '../lib/errors';
import { monitor } from '../lib/monitor';
import { sendOperation, fetchFinanceMode } from '../api/operationsApi';
import { createOperationQueue, STATUS } from './operationQueue';

export const FINANCE_V2 = import.meta.env.VITE_FINANCE_V2 === 'true';
const PROBE_EVERY_MS = 10000;
const MODE_KEY = 'kalkulimi-finance-mode';
export const MISSING_MESSAGE = 'Databaza ende nuk është përditësuar. Ky veprim është ndalur që të mos humbasë asgjë; njoftoni administratorin e aplikacionit.';

const initial = () => ({ userId: null, householdId: null, mode: FINANCE_V2 ? 'checking' : 'legacy', ops: [], syncing: false, online: globalThis.navigator?.onLine !== false, persistent: false, justSynced: 0 });
let state = initial();
let store = null;
let queue = null;
let channel = null;
let timer = null;
let connectionTimer = null;
let probing = null;
let opening = null;
let generation = 0; // një hapje e vjetër që mbaron vonë nuk guxon të prekë seancën e re
const subscribers = new Set();
const dataListeners = new Set();

const set = (patch) => {
  state = { ...state, ...patch };
  subscribers.forEach((f) => f());
};
const subscribe = (f) => {
  subscribers.add(f);
  return () => subscribers.delete(f);
};
export const getWorkspace = () => state;
export const useWorkspace = () => useSyncExternalStore(subscribe, getWorkspace);

/** Lajmëron ekranet e hapura që të dhënat ndryshuan (sinkronizim, realtime ose veprim lokal). */
export const emitDataChanged = () => dataListeners.forEach((f) => f());
export const useDataChanged = (callback) => {
  const latest = useRef(callback);
  latest.current = callback;
  useEffect(() => {
    const f = () => latest.current();
    dataListeners.add(f);
    return () => dataListeners.delete(f);
  }, []);
};

const refreshOps = async () => {
  if (!queue) return;
  const mine = queue;
  const ops = await mine.list().catch(() => state.ops);
  if (mine === queue) set({ ops });
};

const schedule = async () => {
  clearTimeout(timer);
  const at = await queue?.nextAttemptAt().catch(() => null);
  if (at !== null && at !== undefined && state.online) timer = setTimeout(() => syncNow(), Math.max(500, at - Date.now()));
};

export const syncNow = async ({ force = false } = {}) => {
  if (!state.online) {
    // "Pa internet" mund të jetë i vjetruar: kur e kërkon përdoruesi, lidhja provohet vërtet
    if (force) await recheckConnection();
    if (!state.online) return null;
  }
  if (!queue || state.mode !== 'v2') return null;
  const mine = queue;
  set({ syncing: true });
  try {
    const summary = await mine.sync({ force });
    if (mine !== queue) return summary;
    if (summary.synced > 0) {
      set({ justSynced: Date.now() });
      channel?.postMessage('data');
      emitDataChanged();
    }
    if (summary.failed > 0) monitor.report('sync', 'sync failed', { failed: summary.failed });
    return summary;
  } catch (err) {
    monitor.report('sync', err);
    return null;
  } finally {
    if (mine === queue) {
      set({ syncing: false });
      await refreshOps();
      schedule();
    }
  }
};

const readMode = (userId) => {
  try {
    return localStorage.getItem(MODE_KEY) === `v2:${userId}` ? 'v2' : null;
  } catch {
    return null;
  }
};

const checkMode = async (userId) => {
  if (!FINANCE_V2) return 'legacy';
  try {
    const mode = await fetchFinanceMode();
    try {
      localStorage.setItem(MODE_KEY, `${mode}:${userId}`);
    } catch {
      /* localStorage i bllokuar */
    }
    return mode;
  } catch (err) {
    // Pa internet: vlen përgjigjja e fundit e njohur; pa të, funksionet e reja mbeten të mbyllura
    if (!isNetworkError(err)) monitor.report('capabilities', err);
    return readMode(userId) || 'unknown';
  }
};

const onOnline = () => {
  set({ online: true });
  if (state.mode === 'unknown') checkMode(state.userId).then((mode) => (set({ mode }), syncNow({ force: true })));
  else syncNow({ force: true });
  emitDataChanged();
};
const onOffline = () => set({ online: false });

/**
 * Telefonat (sidomos iPhone) mund të mos e lajmërojnë faqen kur kthehet interneti, dhe `navigator.onLine` mund të mbetet
 * i gabuar. Prandaj vendos një kërkesë e vërtetë: nëse serveri përgjigjet, ka internet dhe radha dërgohet.
 */
const recheckConnection = () => {
  if (state.online || !state.userId) return null;
  if (probing) return probing;
  const mine = generation;
  probing = fetchFinanceMode()
    .then(() => true, (err) => err?.status === 401)
    .then((reached) => {
      probing = null;
      if (reached && mine === generation && !state.online) onOnline();
    });
  return probing;
};
const onVisible = () => {
  if (document.visibilityState !== 'visible') return;
  if (state.online) syncNow();
  else recheckConnection();
};
const onWorker = (e) => e.data?.type === 'SYNC' && syncNow({ force: true });

/** Hapet pas kyçjes. Thirrjet e përsëritura për të njëjtin përdorues përditësojnë vetëm banesën. */
export const openWorkspace = (userId, householdId = null) => {
  if (state.userId === userId) {
    if (householdId && householdId !== state.householdId) set({ householdId });
    return opening;
  }
  closeWorkspace();
  set({ ...initial(), userId, householdId, ...(FINANCE_V2 && readMode(userId) ? { mode: 'v2' } : {}) });
  const mine = generation;
  opening = (async () => {
    const opened = await openUserStore(userId);
    if (mine !== generation) return opened?.close();
    store = opened;
    if (store) {
      queue = createOperationQueue({ store, userId, send: sendOperation, onChange: () => { refreshOps(); channel?.postMessage('ops'); } });
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel(`kalkulimi-${userId}`);
        channel.onmessage = (e) => (refreshOps(), e.data === 'data' && emitDataChanged());
      }
    }
    set({ persistent: Boolean(store) });
    await refreshOps();
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pageshow', onVisible);
    clearInterval(connectionTimer);
    connectionTimer = setInterval(() => !state.online && onVisible(), PROBE_EVERY_MS);
    navigator.serviceWorker?.addEventListener?.('message', onWorker);
    const mode = await checkMode(userId);
    if (mine !== generation) return;
    set({ mode });
    syncNow({ force: true });
  })();
  return opening;
};

export const closeWorkspace = () => {
  generation += 1;
  clearTimeout(timer);
  clearInterval(connectionTimer);
  probing = null;
  window.removeEventListener('pageshow', onVisible);
  window.removeEventListener('online', onOnline);
  window.removeEventListener('offline', onOffline);
  document.removeEventListener('visibilitychange', onVisible);
  navigator.serviceWorker?.removeEventListener?.('message', onWorker);
  channel?.close();
  store?.close();
  store = queue = channel = null;
  opening = null;
  state = initial();
  subscribers.forEach((f) => f());
};

/**
 * Pastrimi te dalja. Të dhënat e lexuara fshihen gjithmonë. `keepPending` i lë ndryshimet e padërguara të
 * enkriptuara në pajisje, dhe dërgohen kur i njëjti përdorues kyçet sërish.
 */
export const clearWorkspace = async ({ keepPending = false } = {}) => {
  const { userId } = state;
  const mine = store;
  if (keepPending && mine) await mine.clear('snapshots').catch(() => {});
  closeWorkspace();
  if (!keepPending && userId) await deleteUserStore(userId);
  try {
    localStorage.removeItem(MODE_KEY);
  } catch {
    /* localStorage i bllokuar */
  }
};

// ------------------------------------------------------------------------------
// Veprimet
// ------------------------------------------------------------------------------
const outcomeOf = async (id) => {
  const op = await queue.find(id);
  if (!op) return { status: 'discarded', id };
  if (op.status === STATUS.FAILED || op.status === STATUS.CONFIRM) {
    // Përdoruesi është ende te formulari: gabimi shfaqet aty dhe veprimi hiqet (serveri nuk ka ruajtur asgjë)
    const error = Object.assign(new Error(op.lastError), { code: op.errorCode, server: op.server });
    await queue.discard(id);
    throw error;
  }
  return { status: op.status, id, result: op.result };
};

/**
 * Kryen një veprim: ruhet në pajisje, provohet menjëherë, dhe pa internet mbetet në pritje.
 * Kthen { status: 'synced' | 'pending' | 'conflict' | 'discarded', id, result }.
 */
export const submitOperation = async ({ type, payload, entity, label, blob }) => {
  if (state.mode !== 'v2') throw new Error(['checking', 'unknown'].includes(state.mode) ? 'Duke u lidhur me serverin. Provoni sërish pas pak.' : MISSING_MESSAGE);
  const { householdId } = state;
  if (!queue) {
    // Pa ruajtje në pajisje (dritare private): provohet 3 herë me të njëjtin çelës, vetëm sa është hapur faqja
    const op = { id: crypto.randomUUID(), type, householdId, payload };
    for (let attempt = 1; ; attempt++) {
      try {
        const result = await sendOperation(op, blob);
        emitDataChanged();
        return { status: STATUS.SYNCED, id: op.id, result };
      } catch (err) {
        if (!isNetworkError(err) || attempt === 3) throw isNetworkError(err) ? new Error('Nuk ka lidhje dhe ky shfletues nuk lejon ruajtjen në pajisje. Provoni sërish kur të ketë internet.') : err;
        await new Promise((r) => setTimeout(r, 1000 * attempt));
      }
    }
  }
  navigator.storage?.persist?.().catch(() => {});
  const id = await queue.enqueue({ type, householdId, payload, entity, label, blob });
  if (id === null) {
    emitDataChanged();
    return { status: 'discarded', id: null };
  }
  if (state.online) {
    await syncNow();
    // Një sinkronizim i nisur më herët mund ta ketë mbaruar listën para se të shtohej ky
    const op = await queue?.find(id);
    if (op?.status === STATUS.PENDING && !op.attempted && state.online) await syncNow();
  } else {
    // Android/Chrome: shfletuesi na zgjon kur kthehet interneti, nëse skeda është ende e hapur në sfond
    navigator.serviceWorker?.ready?.then((r) => r.sync?.register('kalkulimi-sync')).catch(() => {});
  }
  if (!queue) return { status: STATUS.PENDING, id };
  return outcomeOf(id);
};

export const retryOperation = async (id) => (await queue?.retry(id), syncNow({ force: true }));
export const discardOperation = async (id) => queue?.discard(id);
export const keepMyVersion = async (id) => (await queue?.keepMine(id), syncNow({ force: true }));
export const confirmOperationAmount = async (id, amount) => (await queue?.confirmAmount(id, amount), syncNow({ force: true }));

// ------------------------------------------------------------------------------
// Pamjet e ruajtura: të dhënat e fundit lexohen edhe pa internet
// ------------------------------------------------------------------------------
// Çelësat me '@' i përkasin përdoruesit (p.sh. profili), të tjerët banesës aktuale
const snapshotId = (key) => (key.startsWith('@') ? key : `${state.householdId}|${key}`);
const MAX_SNAPSHOTS = 40;
export const saveSnapshot = async (key, value) => {
  if (!store) return;
  const mine = store;
  const id = snapshotId(key);
  try {
    await mine.put('snapshots', id, value, { savedAt: Date.now() });
    const keys = await mine.keys('snapshots');
    if (keys.length > MAX_SNAPSHOTS) {
      const rows = (await mine.all('snapshots')).sort((a, b) => a.meta.savedAt - b.meta.savedAt);
      for (const r of rows.slice(0, rows.length - MAX_SNAPSHOTS)) await mine.remove('snapshots', r.id);
    }
  } catch {
    /* p.sh. pajisja është plot: aplikacioni vazhdon online */
  }
};
export const readSnapshot = async (key) => {
  if (!store) return null;
  const row = await store.get('snapshots', snapshotId(key)).catch(() => null);
  return row ? { data: row.value, savedAt: row.meta.savedAt } : null;
};
/** Ngarkon nga serveri; pa internet kthen pamjen e fundit të ruajtur me `savedAt`. */
export const loadWithSnapshot = async (key, load) => {
  await opening;
  // Pa internet pamja e ruajtur shfaqet menjëherë, pa pritur që kërkesat të dështojnë
  if (!state.online) {
    const snapshot = await readSnapshot(key);
    if (snapshot) return snapshot;
  }
  try {
    const data = await load();
    saveSnapshot(key, data);
    return { data, savedAt: null };
  } catch (err) {
    if (!isNetworkError(err)) throw err;
    const snapshot = await readSnapshot(key);
    if (snapshot) return snapshot;
    throw err;
  }
};
/** Pas largimit nga banesa: të dhënat e saj nuk mbeten në pajisje. */
export const forgetHousehold = async () => {
  await store?.clear('snapshots').catch(() => {});
  set({ householdId: null });
};
