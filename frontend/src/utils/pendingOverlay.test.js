import { describe, it, expect } from 'vitest';
import { applyPending } from './pendingOverlay';

const row = (id, extra) => ({ id, title: `S${id}`, total_amount: 10, expense_date: '2026-10-05', created_at: '2026-10-05T10:00:00Z', splits: [], ...extra });
const payload = { title: 'I ri', total_amount: '10.01', category: 'Ushqim', is_personal: false, member_ids: ['a', 'b'], paid_by: 'a', expense_date: '2026-10-06', split_mode: 'equal', split_amounts: null };
const op = (type, entity, status, extra) => ({ id: 'x', type, entity, status, payload, createdAt: Date.UTC(2026, 9, 6), ...extra });

describe('applyPending', () => {
  it('shton, ndryshon dhe heq, me shenjë dhe me ndarje deri te centi', () => {
    const out = applyPending([row(1), row(2)], [op('expense.create', 'local:x', 'pending'), op('expense.update', 'expense:1', 'conflict'), op('expense.archive', 'expense:2', 'pending')], { userId: 'a' });
    expect(out.map((e) => [e.id, e.syncStatus])).toEqual(expect.arrayContaining([['local:x', 'pending'], [1, 'conflict']]));
    expect(out).toHaveLength(2);
    expect(out[0].splits).toEqual([{ user_id: 'a', amount_owed: 5 }, { user_id: 'b', amount_owed: 5.01 }]);
  });
  it('një krijim i sinkronizuar nuk shfaqet dy herë dhe nuk zhduket para rileximit', () => {
    const synced = op('expense.create', 'local:x', 'synced', { syncedAt: 100, result: { id: 7 } });
    expect(applyPending([], [synced], { loadedAt: 50 })).toHaveLength(1);
    expect(applyPending([row(7)], [synced], { loadedAt: 50 })).toHaveLength(1);
    expect(applyPending([], [synced], { loadedAt: 200 })).toEqual([]);
  });
  it('rreshti mban identitetin e vet para dhe pas sinkronizimit', () => {
    const keys = (rows) => rows.map((e) => e.row_key || e.id);
    const synced = op('expense.create', 'local:x', 'synced', { syncedAt: 100, result: { id: 7 } });
    expect(keys(applyPending([], [op('expense.create', 'local:x', 'syncing')], {}))).toEqual(['local:x']);
    expect(keys(applyPending([row(7)], [synced], { loadedAt: 50 }))).toEqual(['local:x']);
    expect(keys(applyPending([row(7), row(8)], [synced], { loadedAt: 200 }))).toEqual(['local:x', 8]);
  });
  it('një fshirje e dështuar e kthen shpenzimin me shenjë', () => {
    expect(applyPending([row(1)], [op('expense.archive', 'expense:1', 'failed')], {})).toMatchObject([{ id: 1, syncStatus: 'failed' }]);
  });
  it('përgjigje e humbur: rreshti i ardhur nga serveri nuk dyfishohet, por një blerje e njëjtë e dytë shfaqet', () => {
    const arrived = row(9, { title: 'I ri', total_amount: 10.01, expense_date: '2026-10-06', created_by: 'a', created_at: '2026-10-06T00:00:05Z' });
    const lost = op('expense.create', 'local:x', 'pending', { attempted: true });
    const second = op('expense.create', 'local:y', 'pending', { id: 'y', attempted: true });
    expect(applyPending([arrived], [lost], { userId: 'a' }).map((e) => e.id)).toEqual([9]);
    expect(applyPending([arrived], [lost, second], { userId: 'a' })).toHaveLength(2);
    expect(applyPending([arrived], [{ ...lost, attempted: false }], { userId: 'a' })).toHaveLength(2);
    expect(applyPending([{ ...arrived, created_by: 'b' }], [lost], { userId: 'a' })).toHaveLength(2);
  });
});
