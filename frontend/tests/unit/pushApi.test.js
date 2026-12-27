import { afterEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.fn(async () => ({ error: null }));
vi.mock('../../src/lib/supabaseClient', () => ({ supabase: { rpc: (...a) => rpc(...a) }, toAppError: (e) => e }));

const KEY = Buffer.from([4, ...Array.from({ length: 64 }, (_, i) => i)]);
const OTHER = Buffer.from([4, ...Array.from({ length: 64 }, () => 9)]);

// Pajisje me leje të dhënë dhe një subskriptim të krijuar me çelësin `used`
const load = async (envKey, used) => {
  const subscription = {
    endpoint: 'https://push.test/1',
    options: { applicationServerKey: new Uint8Array(used).buffer },
    toJSON: () => ({ endpoint: 'https://push.test/1', keys: { p256dh: 'p', auth: 'a' } }),
    unsubscribe: vi.fn(async () => true)
  };
  const Notification = { permission: 'granted' };
  vi.stubGlobal('window', { PushManager: {}, Notification });
  vi.stubGlobal('Notification', Notification);
  vi.stubGlobal('navigator', { userAgent: 'test', serviceWorker: { getRegistration: async () => ({ pushManager: { getSubscription: async () => subscription } }) } });
  vi.stubGlobal('localStorage', { getItem: () => 'u1', setItem: vi.fn(), removeItem: vi.fn() });
  vi.stubEnv('VITE_VAPID_PUBLIC_KEY', envKey);
  vi.resetModules();
  return { ...(await import('../../src/api/pushApi')), subscription };
};

afterEach(() => {
  rpc.mockClear();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('pushApi: çelësi publik', () => {
  it('pa çelës push-i është i fikur dhe subskriptimi ekzistues nuk fshihet', async () => {
    const { pushApi, subscription } = await load('', KEY);
    expect(pushApi.isConfigured()).toBe(false);
    await pushApi.sync('u1');
    expect(rpc).not.toHaveBeenCalled();
    expect(subscription.unsubscribe).not.toHaveBeenCalled();
  });

  it('me çelësin e njëjtë e ruan pajisjen', async () => {
    const { pushApi, subscription } = await load(KEY.toString('base64url'), KEY);
    await pushApi.sync('u1');
    expect(rpc.mock.calls.map((c) => c[0])).toEqual(['save_push_subscription']);
    expect(subscription.unsubscribe).not.toHaveBeenCalled();
  });

  it('pas ndërrimit të çelësit e heq subskriptimin e vjetër', async () => {
    const { pushApi, subscription } = await load(KEY.toString('base64url'), OTHER);
    await pushApi.sync('u1');
    expect(rpc.mock.calls.map((c) => c[0])).toEqual(['delete_push_subscription']);
    expect(subscription.unsubscribe).toHaveBeenCalledOnce();
  });
});
