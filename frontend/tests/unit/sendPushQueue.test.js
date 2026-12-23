import { describe, it, expect, vi } from 'vitest';
import { drainQueue, cleanReceipts, messageFor } from '../../../supabase/functions/send-push/queue.ts';

const n = (id, user_id, body = 'Tekst') => ({ id, user_id, category: 'recurring', body, link: 'recurring' });
const queue = (...batches) => vi.fn(async () => batches.shift() || []);

describe('radha e njoftimeve push', () => {
  it('një njoftim për përdorues; disa bashkohen', async () => {
    const send = vi.fn(async () => ({ sent: 1, failed: 0, removed: 0 }));
    const complete = vi.fn(async () => {});
    const out = await drainQueue({ claim: queue([n(1, 'a'), n(2, 'b'), n(3, 'a')]), send, complete });
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledWith('a', { title: 'Kalkulimi', body: 'Ke 2 njoftime të reja.', tag: 'n-digest', url: '/?screen=notifications' });
    expect(complete.mock.calls).toEqual(expect.arrayContaining([[[1, 3], true], [[2], true]]));
    expect(out).toEqual({ users: 2, sent: 2, failed: 0, removed: 0 });
    expect(messageFor([n(5, 'a', 'Qiraja')])).toMatchObject({ body: 'Qiraja', tag: 'n-5', url: '/?screen=recurring' });
  });
  it('riprovohet vetëm dështimi i përkohshëm; pa pajisje ose pajisje e hequr mbyllet', async () => {
    const results = { tmp: { sent: 0, failed: 1, removed: 0 }, none: { sent: 0, failed: 0, removed: 0 }, gone: { sent: 0, failed: 1, removed: 1 }, mixed: { sent: 1, failed: 1, removed: 0 } };
    const complete = vi.fn(async () => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await drainQueue({
      claim: queue([n(1, 'tmp'), n(2, 'none'), n(3, 'gone'), n(4, 'mixed'), n(5, 'crash')]),
      send: async (u) => {
        if (u === 'crash') throw new Error('x');
        return results[u];
      },
      complete
    });
    expect(Object.fromEntries(complete.mock.calls.map(([[id], ok]) => [id, ok]))).toEqual({ 1: false, 2: true, 3: true, 4: true, 5: false });
  });
  it('pastrimi i fotove shënohet i kryer vetëm pas fshirjes', async () => {
    const complete = vi.fn(async () => {});
    expect(await cleanReceipts({ list: queue(['a.jpg'], ['b.jpg']), remove: async () => true, complete })).toEqual({ removed: 2 });
    expect(complete).toHaveBeenCalledTimes(2);
    complete.mockClear();
    expect(await cleanReceipts({ list: async () => ['a.jpg'], remove: async () => false, complete })).toEqual({ removed: 0 });
    expect(complete).not.toHaveBeenCalled();
  });
});
