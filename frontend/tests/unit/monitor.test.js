import { describe, it, expect, vi } from 'vitest';
import { createMonitor, scrub } from '../../src/lib/monitor.js';

describe('monitorimi', () => {
  it('heq të dhënat personale dhe financiare', () => {
    const secret = 'arta@shembull.com BANESA-4821 BANESA-7KQ2MPXA eyJhbGciOi.eyJzdWIi.abc-1 1.234,50 € 12.50 sb_secret_abc123 6f1c0f4e-1111-4222-8333-444455556666 "Qiraja e Artës" https://x.supabase.co/a?token=abc';
    const out = scrub(secret);
    for (const leak of ['arta', '4821', '7KQ2', 'eyJ', '1.234', '12.50', 'abc123', '6f1c', 'Qiraja', 'token=abc']) expect(out).not.toContain(leak);
  });
  it('heq dublikatat, kufizon numrin dhe pranon vetëm kontekst teknik', async () => {
    let t = 0;
    const transport = vi.fn(async () => true);
    const m = createMonitor({ enabled: true, transport, now: () => t });
    expect(m.report('runtime', new Error('X'), { ms: 5, title: 'Qiraja e shtëpisë', code: 'KL002' })).toBe(true);
    expect(m.report('runtime', new Error('X'))).toBe(false);
    for (let i = 0; i < 50; i++) m.report('runtime', `gabim ${String.fromCharCode(65 + (i % 26))}${i}`);
    expect(m.pending()).toBe(20);
    await m.flush();
    expect(transport.mock.calls[0][0][0].context).toEqual({ ms: 5, code: 'KL002', screen: 'start', suppressed: 0 });
    t = 61000;
    expect(m.report('runtime', new Error('X'))).toBe(true);
  });
  it('dështimi i dërgimit nuk hedh gabim dhe provohet sërish; i fikur nuk bën asgjë', async () => {
    const m = createMonitor({ enabled: true, transport: async () => { throw new Error('rrjeti'); } });
    m.report('api', 'dështoi');
    await expect(m.flush()).resolves.toBeUndefined();
    expect(m.pending()).toBe(1);
    const off = createMonitor({ enabled: false, transport: vi.fn() });
    expect(off.report('api', 'x')).toBe(false);
  });
});
