// ==============================================================================
// SHPENZIMET & BARAZIMI ME SUPABASE (të përbashkëta për gjithë banesën)
// ==============================================================================
// Siguria zbatohet në databazë (RLS): shpenzimet personale i sheh vetëm pronari,
// ndërsa ato të përbashkëtat i sheh çdo anëtar i së njëjtës banesë.

import { supabase, toAppError } from '../lib/supabaseClient';
import { householdApi } from './householdApi';
import { authApi } from './authApi';
import { isPersonalExpense, computeGroupReport, groupReportFromLedger, monthLabel, startOfMonth, isInMonth, todayISO } from '../utils/balances';

export { isPersonalExpense };

// Supabase i kthen kolonat `numeric` si string -> i kthejmë në numra
const normalizeExpense = (row) => ({
  ...row,
  total_amount: Number(row.total_amount),
  isPersonal: Boolean(row.is_personal),
  splits: (row.splits || []).map((s) => ({ user_id: s.user_id, amount_owed: Number(s.amount_owed) }))
});

const normalizeSettlement = (row) => ({ ...row, amount: Number(row.amount) });

// ------------------------------------------------------------------------------
// Fotot e faturave: bucket PRIVAT `receipts`, rruga `{household_id}/{user_id}/{uuid}.jpg`
// (shih supabase/schema.sql, seksioni 12). Shfaqen me URL të përkohshme (signed URL).
// ------------------------------------------------------------------------------
const RECEIPTS_BUCKET = 'receipts';
const RECEIPT_URL_TTL_SECONDS = 60 * 60;

// UUID v4 për emrin e skedarit (crypto.randomUUID nuk ekziston në çdo platformë, p.sh. React Native)
const newUuid = () => {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
};

// Fshirja e një skedari fature: dështimi nuk e prish asgjë (skedari thjesht mbetet në storage)
const removeReceiptFile = async (path) => {
  if (!path) return;
  try {
    await supabase.storage.from(RECEIPTS_BUCKET).remove([path]);
  } catch {
    /* best effort */
  }
};

// Sesioni lexohet lokalisht (pa kërkesë shtesë te Auth); siguria zbatohet nga RLS në databazë
const getCurrentUserId = async () => {
  const session = await authApi.getSession();
  if (!session?.user) throw new Error('Sesioni ka skaduar. Ju lutem kyçuni sërish.');
  return session.user.id;
};

const EXPENSE_COLUMNS =
  'id, household_id, paid_by, created_by, title, total_amount, category, is_personal, expense_date, split_mode, receipt_url, created_at, splits:expense_splits(user_id, amount_owed)';
const expenseColumns = (v2) => (v2 ? EXPENSE_COLUMNS.replace('created_at', 'created_at, version') : EXPENSE_COLUMNS);
const PAGE = 1000;

/** Supabase kthen më së shumti 1000 rreshta për kërkesë: lexohen të gjitha faqet, përndryshe shumat do të ishin të gabuara. */
export const fetchAll = async (makeQuery, fallback) => {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await makeQuery().range(from, from + PAGE - 1);
    if (error) throw toAppError(error, fallback);
    rows.push(...data);
    if (data.length < PAGE) return rows;
  }
};

const expensesQuery = (householdId, { v2 = false, from, to, category, paidBy, scopeUser } = {}) => {
  let q = supabase.from('expenses').select(expenseColumns(v2)).eq('household_id', householdId);
  if (from) q = q.gte('expense_date', from);
  if (to) q = q.lte('expense_date', to);
  if (category) q = q.eq('category', category);
  if (paidBy) q = q.eq('paid_by', paidBy);
  if (scopeUser === null) q = q.eq('is_personal', false);
  // `id` në fund e bën renditjen të qëndrueshme mes faqeve
  return q.order('expense_date', { ascending: false }).order('created_at', { ascending: false }).order('id', { ascending: false });
};
const settlementsQuery = (householdId) =>
  supabase.from('settlements').select('id, from_user, to_user, amount, created_by, created_at').eq('household_id', householdId).order('created_at', { ascending: false }).order('id', { ascending: false });

const rpc = async (name, args, fallback) => {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw toAppError(error, fallback);
  return data;
};

const saveExpense = async (
  id,
  { title, total_amount, category, isPersonal = false, member_ids = [], paid_by = null, expense_date = null, split_mode = 'equal', split_amounts = null }
) => {
  const amount = parseFloat(total_amount);
  if (!title || !title.trim()) throw new Error('Ju lutem shkruani një titull për shpenzimin.');
  if (isNaN(amount) || amount <= 0) throw new Error('Ju lutem vendosni një shumë pozitive në euro.');
  if (!isPersonal && member_ids.length === 0) throw new Error('Zgjidhni të paktën një anëtar për ndarjen.');
  const customSplit = !isPersonal && split_mode !== 'equal';
  if (customSplit && (!Array.isArray(split_amounts) || split_amounts.length !== member_ids.length)) {
    throw new Error('Shumat e ndarjes nuk përputhen me anëtarët e zgjedhur.');
  }

  const { data, error } = await supabase.rpc('save_expense', {
    p_id: id,
    p_title: title.trim(),
    p_total_amount: amount,
    p_category: category || 'Të tjera',
    p_is_personal: Boolean(isPersonal),
    p_member_ids: isPersonal ? [] : member_ids,
    // Shpenzimet personale paguhen gjithmonë nga vetë përdoruesi
    p_paid_by: isPersonal ? null : paid_by,
    p_expense_date: expense_date || null,
    // 'exact' / 'percent': shumat në euro për secilin anëtar (në rendin e member_ids)
    p_split_mode: customSplit ? split_mode : 'equal',
    p_split_amounts: customSplit ? split_amounts : null
  });
  if (error) throw toAppError(error, 'Ndodhi një gabim gjatë ruajtjes së shpenzimit.');
  return { success: true, data: normalizeExpense(data) };
};

export const expenseApi = {
  // 1. Leximi. `v2` = databaza i ka migrimet (kolona `version`, bilancet nga serveri)
  listExpenses: async (householdId, filters) =>
    (await fetchAll(() => expensesQuery(householdId, filters), 'Dështoi ngarkimi i shpenzimeve.')).map(normalizeExpense),

  listSettlements: async (householdId, { from, before, limit } = {}) => {
    const query = () => {
      let q = settlementsQuery(householdId);
      if (from) q = q.gte('created_at', from);
      if (before) q = q.lt('created_at', before);
      return q;
    };
    if (!limit) return (await fetchAll(query, 'Dështoi ngarkimi i pagesave.')).map(normalizeSettlement);
    const { data, error } = await query().limit(limit);
    if (error) throw toAppError(error, 'Dështoi ngarkimi i pagesave.');
    return data.map(normalizeSettlement);
  },

  hasExpenses: async (householdId) => {
    const { data, error } = await supabase.from('expenses').select('id').eq('household_id', householdId).limit(1);
    if (error) throw toAppError(error, 'Dështoi ngarkimi i shpenzimeve.');
    return data.length > 0;
  },

  // Kërkimi në të gjithë muajt bëhet në server (jo mbi listën e ngarkuar)
  searchExpenses: async (householdId, { v2, query = '', category, paidBy, limit = 100 }) => {
    let q = expensesQuery(householdId, { v2, category, paidBy });
    const text = query.trim().replace(/[\\%_]/g, '\\$&');
    if (text) q = q.ilike('title', `%${text}%`);
    const { data, error } = await q.limit(limit);
    if (error) throw toAppError(error, 'Dështoi kërkimi.');
    return data.map(normalizeExpense);
  },

  getBalances: () => rpc('my_balances', {}, 'Dështoi ngarkimi i bilancit.'),
  getLedger: () => rpc('household_ledger', {}, 'Dështoi ngarkimi i raportit.'),
  getReport: ({ from, to, scope, category, member }) =>
    rpc('financial_report', { p_from: from, p_to: to, p_scope: scope, p_category: category || null, p_member: member || null }, 'Dështoi ngarkimi i raportit.'),
  getDebtHistory: (from, to) => rpc('debt_history', { p_from: from, p_to: to }, 'Dështoi ngarkimi i historikut të borxheve.'),
  // Rezervë për planifikuesin e serverit: planet dhe buxhetet përditësohen edhe kur hapet aplikacioni
  syncHousehold: () => rpc('sync_my_household', {}, 'Dështoi përditësimi i banesës.'),

  // Fotoja e faturës hapet me URL të përkohshme, që krijohet vetëm kur kërkohet
  getReceiptUrl: async (path) => {
    const { data, error } = await supabase.storage.from(RECEIPTS_BUCKET).createSignedUrl(path, RECEIPT_URL_TTL_SECONDS);
    if (error || !data?.signedUrl) throw toAppError(error || {}, 'Fatura nuk mund të hapet. Kontrolloni internetin.');
    return data.signedUrl;
  },

  // 2. Shpenzim i ri (personal ose i përbashkët mes `member_ids`)
  createExpense: (payload) => saveExpense(null, payload),

  // 3. Përditësim (lejohet për paguesin ose për atë që e regjistroi)
  updateExpense: (id, payload) => saveExpense(Number(id), payload),

  // 4. Fshirje (lejohet për paguesin ose për atë që e regjistroi)
  deleteExpense: async (id) => {
    const { data, error } = await supabase.from('expenses').delete().eq('id', id).select('id, receipt_url');
    if (error) throw toAppError(error, 'Dështoi fshirja e shpenzimit.');
    if (!data || data.length === 0) throw new Error('Vetëm ai që e pagoi ose e regjistroi mund ta fshijë këtë shpenzim.');
    // Fshijmë edhe foton e faturës (lejohet për ngarkuesin; përndryshe mbetet në storage pa u shfaqur)
    await removeReceiptFile(data[0].receipt_url);
    return { success: true, message: 'Shpenzimi u fshi me sukses.' };
  },

  // 4b. Fotoja e faturës: `body` është JPEG i kompresuar (Blob në web, ArrayBuffer në mobil)
  attachReceipt: async (expenseId, householdId, body) => {
    const userId = await getCurrentUserId();
    const path = `${householdId}/${userId}/${newUuid()}.jpg`;
    const { error: uploadError } = await supabase.storage
      .from(RECEIPTS_BUCKET)
      .upload(path, body, { contentType: 'image/jpeg', upsert: false, cacheControl: '3600' });
    if (uploadError) throw toAppError(uploadError, 'Dështoi ngarkimi i fotos së faturës.');

    const { data: previous, error } = await supabase.rpc('set_expense_receipt', { p_expense_id: Number(expenseId), p_path: path });
    if (error) {
      await removeReceiptFile(path);
      throw toAppError(error, 'Dështoi lidhja e faturës me shpenzimin.');
    }
    if (previous && previous !== path) await removeReceiptFile(previous);
    return path;
  },

  removeReceipt: async (expenseId) => {
    const { data: previous, error } = await supabase.rpc('set_expense_receipt', { p_expense_id: Number(expenseId), p_path: null });
    if (error) throw toAppError(error, 'Dështoi heqja e faturës.');
    await removeReceiptFile(previous);
  },

  // 5. "Laje Borxhin": regjistron që `fromUser` i dha `amount` € personit `toUser`
  settleUp: async ({ householdId, fromUser, toUser, amount }) => {
    const userId = await getCurrentUserId();
    const value = Number(parseFloat(amount).toFixed(2));
    if (!value || value <= 0) throw new Error('Shuma e pagesës duhet të jetë pozitive.');

    const { error } = await supabase.from('settlements').insert({
      household_id: householdId,
      from_user: fromUser,
      to_user: toUser,
      amount: value,
      created_by: userId
    });
    if (error) throw toAppError(error, 'Dështoi regjistrimi i pagesës.');
    return { success: true };
  },

  // Anulon një pagesë të regjistruar gabimisht (vetëm nga ai që e regjistroi)
  deleteSettlement: async (id) => {
    const { error } = await supabase.from('settlements').delete().eq('id', id);
    if (error) throw toAppError(error, 'Dështoi anulimi i pagesës.');
  },

  // 6. Raporti i barazimit (VETËM shpenzimet e përbashkëta). Totalet mbulojnë gjithë historikun; lista vetëm muajin aktual
  getGroupReport: async (household, { v2 = false } = {}) => {
    const month = new Date();
    const first = todayISO(startOfMonth(month));
    const [members, ledger, expenses, settlements] = await Promise.all([
      householdApi.getMembers(household.id),
      v2 ? expenseApi.getLedger() : null,
      expenseApi.listExpenses(household.id, { v2, scopeUser: null, from: v2 ? first : undefined }),
      v2 ? [] : expenseApi.listSettlements(household.id)
    ]);
    const nameOf = (id) => members.find((m) => m.id === id)?.name || 'Ish-anëtar';
    const report = v2 ? groupReportFromLedger(ledger, members, expenses) : computeGroupReport(expenses, settlements, members);
    return {
      group: { id: household.id, name: household.name, code: household.code },
      report: {
        ...report,
        month: monthLabel(month),
        expenses: report.expenses.filter((e) => isInMonth(e, month)).map((e) => ({ ...e, paid_by_name: nameOf(e.paid_by) }))
      }
    };
  },

  // 7. Realtime: thërret `onChange` sa herë që një shok shton/ndryshon/fshin diçka
  // Me migrimet dëgjohet vetëm `sync_state` (një sinjal pa të dhëna financiare); pa to, tabelat si më parë.
  subscribeToHousehold: (householdId, onChange, { v2 = false, userId, onProblem } = {}) => {
    let timer = null;
    let wasDown = false;
    const trigger = () => {
      clearTimeout(timer);
      timer = setTimeout(onChange, 250); // bashkon ngjarjet e njëpasnjëshme (shpenzim + ndarjet)
    };
    const filter = `household_id=eq.${householdId}`;
    const listen = (event, table, extra) => channel.on('postgres_changes', { event, schema: 'public', table, ...extra }, trigger);

    const channel = supabase.channel(`household-${householdId}`);
    if (v2) {
      listen('*', 'sync_state', { filter: `scope_id=eq.${householdId}` });
      listen('*', 'sync_state', { filter: `scope_id=eq.${userId}` });
    } else {
      listen('*', 'expenses', { filter });
      listen('*', 'settlements', { filter });
      listen('*', 'profiles', { filter });
      // Ngjarjet DELETE nuk mund të filtrohen në Supabase Realtime
      listen('DELETE', 'expenses');
      listen('DELETE', 'settlements');
    }
    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        // Ndryshimet gjatë shkëputjes nuk ridërgohen: pas rilidhjes lexojmë gjendjen e plotë
        if (wasDown) trigger();
        wasDown = false;
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        if (!wasDown) onProblem?.(status);
        wasDown = true;
      }
    });

    return () => {
      clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  }
};
