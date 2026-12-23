import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createOperationQueue, STATUS, backoffMs, localId } from './operationQueue';
import { openUserStore, databaseName } from '../lib/userStore';

const err = (message, extra) => Object.assign(new Error(message), extra);
const offline = () => err('Failed to fetch', { status: 0 });

// Server i vogël me të njëjtat rregulla si run_operation: i njëjti çelës -> i njëjti rezultat
const fakeServer = () => {
  const done = new Map();
  const rows = new Map();
  let id = 0;
  return {
    rows,
    apply: (op) => {
      if (done.has(op.id)) {
        if (done.get(op.id).body !== JSON.stringify(op.payload)) throw err('payload', { code: 'KL001' });
        return done.get(op.id).result;
      }
      let result;
      if (op.type === 'expense.create') rows.set(++id, { ...op.payload, version: 1 }), (result = { id, version: 1 });
      else {
        const row = rows.get(op.payload.id);
        if (!row) throw err('nuk u gjet', { code: 'KL004' });
        if (op.payload.base_version !== row.version) throw err('konflikt', { code: 'KL002', details: JSON.stringify({ version: row.version, title: row.title }) });
        rows.set(op.payload.id, { ...row, ...op.payload, version: row.version + 1, deleted: op.type === 'expense.archive' });
        result = { id: op.payload.id, version: row.version + 1 };
      }
      done.set(op.id, { body: JSON.stringify(op.payload), result });
      return result;
    }
  };
};

let userId, server, net, clock;
const HH = 'hh-1';
const make = async (opts = {}) => {
  const store = await openUserStore(opts.userId || userId);
  const send = opts.send || (async (op) => {
    if (net === 'down') throw offline();
    const r = server.apply(op);
    if (net === 'lost-reply') throw offline(); // serveri e kreu, por përgjigjja humbi
    return r;
  });
  return Object.assign(createOperationQueue({ store, userId: opts.userId || userId, send, now: () => clock, random: () => 0.5, locks: opts.locks || null }), { store });
};
const create = (q, title = 'Market') => q.enqueue({ type: 'expense.create', householdId: HH, payload: { title, total_amount: '10' }, label: title });

beforeEach(() => {
  userId = crypto.randomUUID();
  server = fakeServer();
  net = 'up';
  clock = 1_000_000;
});

describe('radha e veprimeve', () => {
  it('mbijeton mbylljen e shfletuesit dhe dërgohet pas rihapjes', async () => {
    net = 'down';
    const q = await make();
    await create(q);
    expect((await q.sync()).stopped).toBe('retry');
    q.store.close();
    net = 'up';
    clock += 60_000;
    const reopened = await make();
    expect((await reopened.list())[0]).toMatchObject({ status: STATUS.PENDING, retries: 1, householdId: HH, userId });
    await reopened.sync();
    expect(server.rows.size).toBe(1);
    expect((await reopened.list())[0].status).toBe(STATUS.SYNCED);
  });

  it('përgjigjja e humbur nuk krijon dublikatë', async () => {
    const q = await make();
    net = 'lost-reply';
    await create(q);
    for (let i = 0; i < 3; i++) await q.sync({ force: true });
    net = 'up';
    await q.sync({ force: true });
    expect(server.rows.size).toBe(1);
    expect(await q.openCount()).toBe(0);
  });

  it('dy skeda që sinkronizojnë njëkohësisht dërgojnë çdo veprim një herë', async () => {
    const send = vi.fn(async (op) => {
      await new Promise((r) => setTimeout(r, 5));
      return server.apply(op);
    });
    const [a, b] = [await make({ send }), await make({ send })];
    for (let i = 0; i < 5; i++) await create(a, `S${i}`);
    await Promise.all([a.sync(), b.sync()]);
    expect(server.rows.size).toBe(5);
    expect(send).toHaveBeenCalledTimes(5);
  });

  it('skeda e mbyllur në mes të dërgimit: veprimi rimerret pas 90 sekondash, pa dublikatë', async () => {
    const q = await make({ send: async (op) => (server.apply(op), new Promise(() => {})) });
    await create(q);
    q.sync();
    await vi.waitFor(async () => expect((await q.list())[0].status).toBe(STATUS.SYNCING));
    await vi.waitFor(() => expect(server.rows.size).toBe(1));
    const other = await make();
    await other.sync();
    expect((await other.list())[0].status).toBe(STATUS.SYNCING);
    clock += 91_000;
    await other.sync();
    expect((await other.list())[0].status).toBe(STATUS.SYNCED);
    expect(server.rows.size).toBe(1);
  });

  it('me Web Locks, dërgimi i ndërprerë nga një rifreskim rimerret menjëherë', async () => {
    const q = await make({ send: async (op) => (server.apply(op), new Promise(() => {})) });
    await create(q);
    q.sync();
    await vi.waitFor(() => expect(server.rows.size).toBe(1));
    expect(await q.nextAttemptAt()).toBe(clock + 90_000);
    const reopened = await make({ locks: { request: (_, job) => job() } });
    await reopened.sync();
    expect((await reopened.list())[0].status).toBe(STATUS.SYNCED);
    expect(server.rows.size).toBe(1);
  });

  it('ndryshimi dhe fshirja e një shpenzimi ende të padërguar bashkohen në radhë', async () => {
    net = 'down';
    const q = await make();
    const id = await create(q);
    await q.enqueue({ type: 'expense.update', householdId: HH, entity: localId(id), payload: { id: localId(id), title: 'Market 2', total_amount: '12' } });
    expect(await q.list()).toHaveLength(1);
    expect((await q.list())[0].payload.title).toBe('Market 2');
    await q.enqueue({ type: 'expense.archive', householdId: HH, entity: localId(id), payload: { id: localId(id) } });
    expect(await q.list()).toEqual([]);
  });

  it('ndryshimi pas një dërgimi të paqartë pret dhe merr id-në e versionin nga serveri', async () => {
    const q = await make();
    net = 'lost-reply';
    const id = await create(q);
    await q.sync();
    await q.enqueue({ type: 'expense.update', householdId: HH, entity: localId(id), payload: { id: localId(id), title: 'I ri', total_amount: '11', base_version: 1 } });
    await q.enqueue({ type: 'expense.archive', householdId: HH, entity: localId(id), payload: { id: localId(id), base_version: 1 } });
    expect(await q.list()).toHaveLength(3);
    net = 'up';
    await q.sync({ force: true });
    expect([...server.rows.values()]).toMatchObject([{ title: 'I ri', version: 3, deleted: true }]);
  });

  it('fatura mes krijimit dhe ndryshimit nuk e humb versionin', async () => {
    const send = async (op) => (op.type === 'receipt.attach' ? { id: op.payload.id } : server.apply(op));
    const q = await make({ send });
    const id = await create(q);
    await q.enqueue({ type: 'receipt.attach', householdId: HH, entity: localId(id), payload: { id: localId(id), path: 'x' }, blob: new Blob(['x']) });
    server.apply({ id: 'tjetër', type: 'expense.create', payload: { title: 'x' } });
    await q.enqueue({ type: 'expense.update', householdId: HH, entity: localId(id), payload: { id: localId(id), title: 'I ri', base_version: 99 } });
    await q.sync();
    expect(await q.openCount()).toBe(0);
    expect(server.rows.get(2)).toMatchObject({ title: 'I ri', version: 2 });
  });

  it('konflikti ndalet te përdoruesi: "mbaj timen" ose hiqe', async () => {
    const q = await make();
    await create(q);
    await q.sync();
    server.rows.get(1).version = 5;
    server.rows.get(1).title = 'Nga Blerta';
    await q.enqueue({ type: 'expense.update', householdId: HH, entity: 'expense:1', payload: { id: 1, title: 'Imi', base_version: 1 } });
    await q.sync();
    const c = (await q.list()).at(-1);
    expect(c).toMatchObject({ status: STATUS.CONFLICT, server: { version: 5, title: 'Nga Blerta' } });
    expect(server.rows.get(1).title).toBe('Nga Blerta');
    await q.keepMine(c.id);
    await q.sync();
    expect(server.rows.get(1)).toMatchObject({ title: 'Imi', version: 6 });
    expect(await q.openCount()).toBe(0);
  });

  it('gabimi i përhershëm nuk bllokon shpenzimet e tjera; pagesa mbi borxhin kërkon konfirmim', async () => {
    const send = async (op) => {
      if (op.payload.title === 'keq') throw err('E pavlefshme', { code: 'P0001', status: 400 });
      if (op.type === 'settlement.create' && Number(op.payload.amount) > 5) throw err('Borxhi më i vogël', { code: 'KL005', details: '{"debt":5}' });
      return { id: 1 };
    };
    const q = await make({ send });
    await create(q, 'keq');
    await create(q, 'mirë');
    const pay = await q.enqueue({ type: 'settlement.create', householdId: HH, payload: { amount: '10' } });
    await q.sync();
    expect((await q.list()).map((o) => o.status)).toEqual([STATUS.FAILED, STATUS.SYNCED, STATUS.CONFIRM]);
    expect((await q.find(pay)).server.debt).toBe(5);
    await q.confirmAmount(pay, '5');
    await q.sync();
    expect(await q.openCount()).toBe(1);
  });

  it('sesioni i skaduar nuk humb asgjë', async () => {
    let expired = true;
    const q = await make({ send: async () => { if (expired) throw err('JWT expired', { status: 401 }); return { id: 1 }; } });
    await create(q);
    expect((await q.sync()).stopped).toBe('auth');
    expired = false;
    await q.sync();
    expect(await q.openCount()).toBe(0);
  });

  it('vonesa rritet dhe ka kufi; radha e pret kohën', async () => {
    expect([1, 2, 3, 20].map((n) => backoffMs(n, () => 0.5))).toEqual([2000, 4000, 8000, 300000]);
    net = 'down';
    const q = await make();
    await create(q);
    await q.sync();
    net = 'up';
    await q.sync();
    expect(await q.openCount()).toBe(1);
    expect(await q.nextAttemptAt()).toBe(clock + 2000);
    clock += 2000;
    await q.sync();
    expect(await q.openCount()).toBe(0);
  });
});

describe('ruajtja në pajisje', () => {
  it('është e enkriptuar dhe e ndarë për çdo përdorues', async () => {
    const q = await make();
    await create(q, 'Sekreti im');
    const raw = await new Promise((resolve) => {
      const r = indexedDB.open(databaseName(userId));
      r.onsuccess = () => {
        const g = r.result.transaction('queue').objectStore('queue').getAll();
        g.onsuccess = () => resolve(g.result);
      };
    });
    const bytes = new TextDecoder('latin1').decode(raw[0].box.data);
    expect(bytes + JSON.stringify(raw[0].meta)).not.toContain('Sekreti');
    expect(await (await make({ userId: crypto.randomUUID() })).list()).toEqual([]);
  });

  it('fotoja e faturës ruhet, dërgohet me veprimin dhe fshihet pas suksesit', async () => {
    let got;
    const q = await make({ send: async (_, blob) => ((got = await blob.text()), {}) });
    const id = await q.enqueue({ type: 'receipt.attach', householdId: HH, payload: { id: 4 }, blob: new Blob(['foto'], { type: 'image/jpeg' }) });
    await q.sync();
    expect(got).toBe('foto');
    expect(await q.store.get('blobs', id)).toBeNull();
  });
});
