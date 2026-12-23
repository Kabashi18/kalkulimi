// Radha e njoftimeve (migrimi 006) dhe pastrimi i fotove (003). Pa varësi nga Deno, që të testohet
// lokalisht (frontend/tests/unit/sendPushQueue.test.js).

export type QueuedNotification = { id: number; user_id: string; category: string; body: string; link: string };
export type DeviceResult = { sent: number; failed: number; removed: number };

export type QueueDeps = {
  claim: () => Promise<QueuedNotification[]>;
  /** Dërgon te të gjitha pajisjet e një përdoruesi. */
  send: (userId: string, message: { title: string; body: string; tag: string; url: string }) => Promise<DeviceResult>;
  complete: (ids: number[], ok: boolean) => Promise<void>;
};

const urlFor = (link: string) => `/?screen=${encodeURIComponent(link)}`;

// Disa njoftime të së njëjtës kohë bashkohen në një të vetëm, që telefoni të mos bie shumë herë radhazi
export const messageFor = (items: QueuedNotification[]) =>
  items.length === 1
    ? { title: 'Kalkulimi', body: items[0].body, tag: `n-${items[0].id}`, url: urlFor(items[0].link) }
    : { title: 'Kalkulimi', body: `Ke ${items.length} njoftime të reja.`, tag: 'n-digest', url: urlFor('notifications') };

export const drainQueue = async (deps: QueueDeps, maxBatches = 10) => {
  const total = { users: 0, sent: 0, failed: 0, removed: 0 };
  for (let i = 0; i < maxBatches; i++) {
    const batch = await deps.claim();
    if (batch.length === 0) break;
    const byUser = new Map<string, QueuedNotification[]>();
    for (const n of batch) byUser.set(n.user_id, [...(byUser.get(n.user_id) ?? []), n]);

    await Promise.all(
      [...byUser].map(async ([userId, items]) => {
        const ids = items.map((n) => n.id);
        try {
          const r = await deps.send(userId, messageFor(items));
          total.users++;
          total.sent += r.sent;
          total.failed += r.failed;
          total.removed += r.removed;
          // Pajisjet e çregjistruara nuk riprovohen; riprovohet vetëm kur asnjë pajisje s'e mori për arsye të përkohshme
          await deps.complete(ids, r.sent > 0 || r.failed - r.removed <= 0);
        } catch (err) {
          console.error('drainQueue:', err instanceof Error ? err.message : err);
          await deps.complete(ids, false);
        }
      })
    );
  }
  return total;
};

export type CleanupDeps = {
  list: () => Promise<string[]>;
  remove: (paths: string[]) => Promise<boolean>;
  complete: (paths: string[]) => Promise<void>;
};
export const cleanReceipts = async (deps: CleanupDeps, maxBatches = 10) => {
  let removed = 0;
  for (let i = 0; i < maxBatches; i++) {
    const paths = await deps.list();
    if (paths.length === 0) break;
    if (!(await deps.remove(paths))) break; // provohet sërish nesër
    await deps.complete(paths);
    removed += paths.length;
  }
  return { removed };
};
