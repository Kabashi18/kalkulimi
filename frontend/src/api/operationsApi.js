// Dërgimi i një veprimi te serveri. Përdoret vetëm nga radha (services/workspace.js).
import { supabase } from '../lib/supabaseClient';
import { isNetworkError } from '../lib/errors';

const fail = (error, status) => Object.assign(new Error(error.message || 'Gabim i serverit'), { code: error.code || error.error, details: error.details, status: status ?? Number(error.statusCode ?? error.status) });

const RECEIPTS = 'receipts';
export const receiptPath = (householdId, userId) => `${householdId}/${userId}/${crypto.randomUUID()}.jpg`;

const linkReceipt = async (expenseId, path) => {
  const { data: previous, error, status } = await supabase.rpc('set_expense_receipt', { p_expense_id: Number(expenseId), p_path: path });
  if (error) throw fail(error, status);
  // Dështimi i fshirjes nuk e prish asgjë: skedarin e pareferuar e heq pastrimi i natës
  if (previous && previous !== path) await supabase.storage.from(RECEIPTS).remove([previous]).catch(() => {});
};

export const sendOperation = async (op, blob) => {
  if (op.type === 'receipt.attach') {
    if (!blob) throw Object.assign(new Error('Fotoja e faturës nuk gjendet më në këtë pajisje.'), { code: 'KL004' });
    const { error } = await supabase.storage.from(RECEIPTS).upload(op.payload.path, blob, { contentType: 'image/jpeg', upsert: false, cacheControl: '3600' });
    // E ngarkuar nga një përpjekje e mëparshme, përgjigjja e së cilës humbi
    if (error && !/exists|duplicate/i.test(error.message || '')) throw fail(error);
    await linkReceipt(op.payload.id, op.payload.path);
    return { id: op.payload.id };
  }
  if (op.type === 'receipt.remove') {
    await linkReceipt(op.payload.id, null);
    return { id: op.payload.id };
  }
  const { data, error, status } = await supabase.rpc('run_operation', { p_key: op.id, p_type: op.type, p_household: op.householdId, p_payload: op.payload });
  if (error) throw fail(error, status);
  return data.result;
};

const REQUIRED = ['001', '002', '003', '004', '005', '006', '007'];
/** 'v2' nëse databaza i ka të gjitha migrimet, 'missing' nëse jo; gabim nëse s'dihet (pa internet). */
export const fetchFinanceMode = async () => {
  const { data, error, status } = await supabase.rpc('app_capabilities');
  if (error) {
    if (error.code === 'PGRST202' || error.code === '42883') return 'missing';
    throw fail(error, status);
  }
  return REQUIRED.every((v) => data?.migrations?.includes(v)) ? 'v2' : 'missing';
};

/** Diagnostikimi (i pastruar nga lib/monitor.js). `false` = provo më vonë. */
export const sendClientEvents = async (events) => {
  const { data } = (await supabase?.auth.getSession()) || {};
  if (!data?.session) return false;
  const { error } = await supabase.rpc('log_client_events', { p_events: events });
  return !error || !isNetworkError(error);
};
