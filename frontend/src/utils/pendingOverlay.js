// Vendos ndryshimet që presin sinkronizimin mbi listën e serverit. Lista i tregon me shenjë, por bilancet dhe
// totalet llogariten GJITHMONË vetëm nga të dhënat e konfirmuara.
import { computeSplitAmounts } from './balances';

const splitsOf = (p) => {
  if (p.is_personal) return [];
  const amounts = p.split_mode !== 'equal' && p.split_amounts ? p.split_amounts.map(Number) : computeSplitAmounts(Number(p.total_amount), p.member_ids, 'equal').amounts;
  return p.member_ids.map((user_id, i) => ({ user_id, amount_owed: amounts[i] }));
};

const fieldsOf = (p, userId) => ({
  title: p.title,
  total_amount: Number(p.total_amount),
  category: p.category,
  is_personal: p.is_personal,
  isPersonal: p.is_personal,
  paid_by: p.paid_by || userId,
  expense_date: p.expense_date,
  split_mode: p.split_mode,
  splits: splitsOf(p)
});

// Përgjigjja e një dërgimi mund të humbë pasi serveri e ruajti: rreshti vjen nga serveri para se ta dimë.
// Derisa riprovimi ta sqarojë, i njëjti shpenzim nuk tregohet dy herë.
const CLOCK_SKEW_MS = 5 * 60 * 1000;
const alreadyArrived = (op, expenses, claimed, userId) =>
  op.attempted &&
  expenses.find(
    (e) =>
      !claimed.has(e.id) && e.created_by === userId && e.title === op.payload.title && Number(e.total_amount) === Number(op.payload.total_amount) &&
      e.expense_date === op.payload.expense_date && new Date(e.created_at).getTime() > op.createdAt - CLOCK_SKEW_MS
  );

/**
 * `loadedAt`: kur u lexua lista nga serveri. Një veprim i sinkronizuar pas asaj kohe mbahet ende sipër saj,
 * që shpenzimi të mos zhduket për një çast mes sinkronizimit dhe rileximit.
 */
export const applyPending = (confirmed, ops, { userId, loadedAt = 0 } = {}) => {
  // `row_key`: rreshti mban të njëjtin identitet në ekran edhe pasi serveri i jep id-në e vet;
  // përndryshe rindërtohet në çastin e sinkronizimit dhe menyja e hapur mbyllet
  const born = new Map(ops.filter((op) => op.type === 'expense.create' && op.result?.id).map((op) => [Number(op.result.id), op.entity]));
  const expenses = born.size === 0 ? confirmed : confirmed.map((e) => (born.has(Number(e.id)) ? { ...e, row_key: born.get(Number(e.id)) } : e));
  const relevant = ops.filter((op) => op.type.startsWith('expense.') && (op.status !== 'synced' || op.syncedAt > loadedAt));
  if (relevant.length === 0) return expenses;
  const rows = new Map(expenses.map((e) => [`expense:${e.id}`, e]));
  const known = new Set(expenses.map((e) => Number(e.id)));

  const claimed = new Set(ops.map((o) => o.result?.id).filter(Boolean).map(Number));

  for (const op of relevant) {
    const syncStatus = op.status === 'synced' ? undefined : op.status;
    // Një krijim i kryer tashmë në server njihet nga id-ja që ktheu
    const key = op.entity?.startsWith('local:') && op.result?.id && known.has(Number(op.result.id)) ? `expense:${op.result.id}` : op.entity;
    if (op.type === 'expense.create') {
      if (rows.has(key)) continue;
      const twin = !op.result?.id && alreadyArrived(op, expenses, claimed, userId);
      if (twin) {
        claimed.add(Number(twin.id));
        rows.set(`expense:${twin.id}`, { ...twin, row_key: op.entity });
        continue;
      }
      rows.set(key, { id: op.entity, created_by: userId, created_at: new Date(op.createdAt).toISOString(), receipt_url: null, version: 1, ...fieldsOf(op.payload, userId), syncStatus });
    } else if (op.type === 'expense.update' && rows.has(key)) {
      rows.set(key, { ...rows.get(key), ...fieldsOf(op.payload, userId), syncStatus });
    } else if (op.type === 'expense.archive') {
      // Konflikti ose dështimi e kthen shpenzimin në listë, me shenjë
      if (op.status === 'conflict' || op.status === 'failed') rows.has(key) && rows.set(key, { ...rows.get(key), syncStatus });
      else rows.delete(key);
    }
  }
  return [...rows.values()].sort((a, b) => b.expense_date.localeCompare(a.expense_date) || String(b.created_at).localeCompare(String(a.created_at)));
};
