// Veprimet financiare të ekraneve. Me Finance V2 kalojnë nga radha (pa dublikata, edhe pa internet);
// pa të, përdorin rrugën e mëparshme. Fshirja e përhershme nuk përdoret KURRË në vend të koshit.
import { expenseApi } from '../api/expenseApi';
import { receiptPath } from '../api/operationsApi';
import { getWorkspace, submitOperation, emitDataChanged, MISSING_MESSAGE } from './workspace';
import { isLocalId, localId } from './operationQueue';

const entityOf = (id) => (isLocalId(id) ? id : `expense:${id}`);
const usesQueue = () => ['v2', 'checking', 'unknown'].includes(getWorkspace().mode);
const money = (n) => Number(n).toFixed(2);

export const RESULT_MESSAGE = {
  pending: 'Ruajtur në pajisje. Në pritje të sinkronizimit.',
  conflict: 'Kontrolloni ndryshimet: dikush tjetër e ka ndryshuar ndërkohë.'
};

/** Kthen { status, id }. `receipt`: Blob = foto e re, null = hiqe, undefined = pa ndryshim. */
export const saveExpense = async ({ expense, form, receipt, userId, householdId, onSaved }) => {
  if (!usesQueue()) {
    const id = expense?.id ?? null;
    const saved = id ? await expenseApi.updateExpense(id, form) : await expenseApi.createExpense(form);
    onSaved?.(saved.data.id); // një riprovim pas dështimit të faturës e përditëson, nuk e dyfishon
    if (receipt) await attachLegacy(() => expenseApi.attachReceipt(saved.data.id, householdId, receipt));
    else if (receipt === null) await attachLegacy(() => expenseApi.removeReceipt(saved.data.id));
    emitDataChanged();
    return { status: 'synced', id: saved.data.id };
  }

  const custom = !form.isPersonal && form.split_mode !== 'equal';
  const payload = {
    title: form.title.trim(),
    total_amount: money(form.total_amount),
    category: form.category,
    is_personal: form.isPersonal,
    member_ids: form.isPersonal ? [] : form.member_ids,
    paid_by: form.isPersonal ? userId : form.paid_by,
    expense_date: form.expense_date,
    split_mode: custom ? form.split_mode : 'equal',
    split_amounts: custom ? form.split_amounts.map(money) : null
  };
  const label = payload.title;
  let outcome;
  let entity;
  if (expense) {
    entity = entityOf(expense.id);
    outcome = await submitOperation({ type: 'expense.update', entity, label, payload: { ...payload, id: expense.id, base_version: expense.version ?? 1 } });
  } else {
    outcome = await submitOperation({ type: 'expense.create', label, payload });
    entity = localId(outcome.id);
  }
  onSaved?.(entity.startsWith('local:') ? entity : expense.id);

  // Fatura është veprim më vete, i lidhur pas shpenzimit: dështimi i saj nuk e prek shpenzimin
  if (receipt !== undefined) {
    const id = outcome.result?.id ?? expense?.id ?? entity;
    const target = { entity, label: `Fatura: ${label}` };
    if (receipt) await submitOperation({ ...target, type: 'receipt.attach', blob: receipt, payload: { id, path: receiptPath(householdId, userId) } });
    else await submitOperation({ ...target, type: 'receipt.remove', payload: { id } });
  }
  return outcome;
};

const attachLegacy = (run) =>
  run().catch((err) => {
    throw new Error(`Shpenzimi u ruajt, por fatura jo: ${err.message} Shtypni "Ruaj" për të provuar sërish.`);
  });

export const deleteExpense = async (expense) => {
  const { mode } = getWorkspace();
  if (mode === 'missing') throw new Error(MISSING_MESSAGE);
  if (mode === 'legacy') {
    await expenseApi.deleteExpense(expense.id);
    emitDataChanged();
    return { status: 'synced' };
  }
  return submitOperation({ type: 'expense.archive', entity: entityOf(expense.id), label: expense.title, payload: { id: expense.id, base_version: expense.version ?? 1 } });
};

export const settleDebt = async ({ householdId, fromUser, toUser, amount, label }) => {
  if (!usesQueue()) {
    await expenseApi.settleUp({ householdId, fromUser, toUser, amount });
    emitDataChanged();
    return { status: 'synced' };
  }
  return submitOperation({ type: 'settlement.create', label, payload: { from_user: fromUser, to_user: toUser, amount: money(amount) } });
};

export const undoSettlement = async (id, label) => {
  if (!usesQueue()) {
    await expenseApi.deleteSettlement(id);
    emitDataChanged();
    return { status: 'synced' };
  }
  return submitOperation({ type: 'settlement.delete', entity: `settlement:${id}`, label, payload: { id } });
};
