// ==============================================================================
// RADHA E VEPRIMEVE (offline-first)
// ==============================================================================
// Çdo ndryshim financiar ruhet së pari në pajisje me një çelës unik dhe pastaj dërgohet. Serveri e njeh çelësin
// (run_operation), ndaj ridërgimi pas një lidhjeje të prerë nuk krijon kurrë dublikatë.
//
// Statuset: pending (në pritje) -> syncing -> synced | failed | conflict | confirm (kërkon konfirmim)

import { classifyError, parseDetail } from '../lib/errors';

export const STATUS = { PENDING: 'pending', SYNCING: 'syncing', SYNCED: 'synced', FAILED: 'failed', CONFLICT: 'conflict', CONFIRM: 'confirm' };
const KEEP_SYNCED_MS = 7 * 24 * 3600 * 1000;
// Pas kësaj kohe një "syncing" i mbetur (skeda u mbyll në mes) konsiderohet i braktisur
const STALE_SYNC_MS = 90 * 1000;

export const localId = (opId) => `local:${opId}`;
export const isLocalId = (id) => typeof id === 'string' && id.startsWith('local:');
/** 2 s, 4 s, 8 s ... deri në 5 minuta, me pak rastësi që pajisjet të mos godasin njëkohësisht. */
export const backoffMs = (retries, random = Math.random) => Math.min(300000, 1000 * 2 ** Math.min(retries, 9)) * (0.8 + 0.4 * random());

export const createOperationQueue = ({ store, userId, send, onChange = () => {}, now = Date.now, locks = globalThis.navigator?.locks, random = Math.random }) => {
  let running = null;
  let lastSeq = 0;

  const list = async () => {
    const rows = await store.all('queue');
    return rows
      .map(({ id, meta, value }) => ({ id, ...meta, ...value }))
      .filter((op) => op.userId === userId)
      .sort((a, b) => a.seq - b.seq);
  };
  const isOpen = (op) => op.status !== STATUS.SYNCED;
  const untouched = (meta) => meta.status === STATUS.PENDING && !meta.attempted;

  const add = async ({ type, householdId, payload, entity, label = '', blob = null, chain = null, id = crypto.randomUUID() }) => {
    lastSeq = Math.max(now(), lastSeq + 1);
    if (blob) await store.put('blobs', id, blob);
    await store.put(
      'queue', id, { payload, label },
      { seq: lastSeq, userId, householdId, type, entity: entity || localId(id), chain, status: STATUS.PENDING, createdAt: now(), retries: 0, nextAt: 0, attempted: false, lastError: null }
    );
    onChange();
    return id;
  };

  const drop = async (id) => {
    await store.remove('queue', id);
    await store.remove('blobs', id);
  };

  /**
   * Radhit një veprim. Ndryshimet mbi diçka që ende s'është dërguar bashkohen me të; përndryshe lidhen pas saj (`chain`),
   * që versioni dhe id-ja të merren nga përgjigjja e serverit.
   */
  const enqueue = async (op) => {
    const sameEntity = op.entity ? (await list()).filter((o) => o.entity === op.entity) : [];
    const last = sameEntity.at(-1);
    if (last && isOpen(last)) {
      const merge = op.type === 'expense.update' && ['expense.create', 'expense.update'].includes(last.type);
      if (merge) {
        const payload = { ...op.payload, id: last.payload.id, base_version: last.payload.base_version };
        if (await store.update('queue', last.id, untouched, {}, { payload, label: op.label ?? last.label })) {
          onChange();
          return last.id;
        }
      }
      if (op.type === 'expense.archive' && isLocalId(op.entity) && sameEntity.every((o) => untouched(o))) {
        // Nuk ka arritur kurrë te serveri: mjafton të hiqet nga radha
        for (const o of sameEntity) await drop(o.id);
        onChange();
        return null;
      }
    }
    return add({ ...op, chain: last?.id || null });
  };

  // Plotëson id-në dhe versionin nga veprimi i mëparshëm mbi të njëjtin shpenzim
  const resolvePayload = (op, byId) => {
    const payload = { ...op.payload };
    // Lidhja e një fature nuk e kthen versionin, ndaj ai kërkohet më tej mbrapa në zinxhir
    let needsVersion = payload.base_version !== undefined;
    for (let prev = byId.get(op.chain); prev; prev = byId.get(prev.chain)) {
      if (!prev.result?.id) continue;
      if ('id' in payload) payload.id = prev.result.id;
      if (needsVersion && prev.result.version) {
        payload.base_version = prev.result.version;
        needsVersion = false;
      }
      if (!needsVersion) break;
    }
    if (isLocalId(payload.id)) {
      const e = new Error('Shpenzimi bazë nuk u ruajt në server.');
      e.code = 'KL004';
      throw e;
    }
    return payload;
  };

  // Me Web Locks dërgon vetëm një skedë: një "syncing" që gjendet nga ajo është mbetur nga një faqe që u mbyll në mes
  const abandoned = (m, exclusive) => m.status === STATUS.SYNCING && (exclusive || now() - m.startedAt > STALE_SYNC_MS);

  const sendOne = async (op, byId, exclusive) => {
    let payload = op.payload;
    try {
      // Përmbajtja ngurtësohet para dërgimit të parë: çdo riprovim dërgon saktësisht të njëjtën gjë
      if (!op.attempted) payload = resolvePayload(op, byId);
    } catch (err) {
      await store.update('queue', op.id, () => true, { status: STATUS.FAILED, lastError: err.message, errorCode: err.code });
      return 'failed';
    }
    const claimed = await store.update(
      'queue', op.id, (m) => m.status === STATUS.PENDING || abandoned(m, exclusive),
      { status: STATUS.SYNCING, startedAt: now(), attempted: true }, { payload, label: op.label }
    );
    if (!claimed) return 'skipped';
    onChange();
    try {
      const blob = (await store.get('blobs', op.id))?.value || null;
      const result = await send({ ...op, payload }, blob);
      await store.update('queue', op.id, () => true, { status: STATUS.SYNCED, syncedAt: now(), result: result || {}, lastError: null, errorCode: null });
      await store.remove('blobs', op.id);
      return 'synced';
    } catch (err) {
      const kind = classifyError(err);
      const base = { lastError: err?.message || 'Gabim i panjohur', errorCode: err?.code || null };
      if (kind === 'retry' || kind === 'auth') {
        const retries = op.retries + 1;
        await store.update('queue', op.id, () => true, { ...base, status: STATUS.PENDING, retries, nextAt: kind === 'auth' ? 0 : now() + backoffMs(retries, random) });
        return kind;
      }
      const status = kind === 'conflict' ? STATUS.CONFLICT : kind === 'confirm' ? STATUS.CONFIRM : STATUS.FAILED;
      await store.update('queue', op.id, () => true, { ...base, status, server: parseDetail(err) });
      return kind;
    } finally {
      onChange();
    }
  };

  const drain = async (force, exclusive) => {
    const summary = { synced: 0, failed: 0, stopped: null };
    const seen = new Set();
    for (;;) {
      const ops = await list();
      const byId = new Map(ops.map((o) => [o.id, o]));
      // Një veprim pret nëse para tij ka një tjetër të pambyllur mbi të njëjtin shpenzim
      const blocked = new Set();
      const next = ops.find((op) => {
        if (!isOpen(op)) return false;
        const wait = blocked.has(op.entity);
        blocked.add(op.entity);
        if (wait || seen.has(op.id)) return false;
        if (op.status === STATUS.SYNCING) return abandoned(op, exclusive);
        return op.status === STATUS.PENDING && (force || op.nextAt <= now());
      });
      if (!next) break;
      seen.add(next.id);
      const outcome = await sendOne(next, byId, exclusive);
      if (outcome === 'synced') summary.synced += 1;
      else if (outcome === 'retry' || outcome === 'auth') {
        summary.stopped = outcome;
        break; // pa lidhje ose pa sesion: edhe të tjerat do të dështonin
      } else if (outcome !== 'skipped') summary.failed += 1;
    }
    for (const op of await list()) if (op.status === STATUS.SYNCED && now() - op.syncedAt > KEEP_SYNCED_MS) await drop(op.id);
    return summary;
  };

  /** Dërgon radhën. Vetëm një skedë njëkohësisht (Web Locks); pa to, mbron `update` atomik + çelësi në server. */
  const sync = ({ force = false } = {}) => {
    if (running) return running;
    running = (locks?.request ? locks.request(`kalkulimi-sync-${userId}`, () => drain(force, true)) : drain(force, false)).finally(() => {
      running = null;
    });
    return running;
  };

  const find = async (id) => (await list()).find((o) => o.id === id);

  const replace = async (op, payload) => {
    const later = (await list()).filter((o) => o.chain === op.id);
    const id = await add({ type: op.type, householdId: op.householdId, entity: op.entity, label: op.label, payload });
    // Veprimet që prisnin pas të vjetrit tani presin pas të riut, dhe duhet të dërgohen pas tij
    for (const o of later) {
      lastSeq += 1;
      await store.update('queue', o.id, () => true, { chain: id, seq: lastSeq });
    }
    await drop(op.id);
    onChange();
    return id;
  };

  return {
    enqueue,
    list,
    sync,
    find,
    openCount: async () => (await list()).filter(isOpen).length,
    /** Koha e riprovimit të radhës (null = asgjë në pritje). */
    nextAttemptAt: async () => {
      const times = (await list()).flatMap((o) => (o.status === STATUS.PENDING ? [o.nextAt] : o.status === STATUS.SYNCING ? [o.startedAt + STALE_SYNC_MS] : []));
      return times.length ? Math.min(...times) : null;
    },
    retry: async (id) => {
      await store.update('queue', id, (m) => m.status === STATUS.FAILED || m.status === STATUS.PENDING, { status: STATUS.PENDING, nextAt: 0 });
      onChange();
    },
    /** Heq një veprim bashkë me ato që varen prej tij. */
    discard: async (id) => {
      const ops = await list();
      const target = ops.find((o) => o.id === id);
      if (!target || target.status === STATUS.SYNCING) return false;
      const dependents = isLocalId(target.entity) && target.type === 'expense.create' ? ops.filter((o) => o.entity === target.entity) : [target];
      for (const o of dependents) await drop(o.id);
      onChange();
      return true;
    },
    /** Konflikt: "mbaj timen" dërgon një veprim të ri mbi versionin aktual të serverit. */
    keepMine: async (id) => {
      const op = await find(id);
      if (op?.status !== STATUS.CONFLICT) return null;
      return replace(op, { ...op.payload, base_version: op.server?.version });
    },
    /** Pagesë që e kalon borxhin e sotëm: përdoruesi konfirmon shumën e re. */
    confirmAmount: async (id, amount) => {
      const op = await find(id);
      if (op?.status !== STATUS.CONFIRM) return null;
      return replace(op, { ...op.payload, amount });
    },
    clear: async () => {
      await store.clear('queue');
      await store.clear('blobs');
      onChange();
    }
  };
};
