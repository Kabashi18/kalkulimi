import React, { useState } from 'react';
import { Plus, Repeat, Pause, Play, Pencil, X, Check, SkipForward, ChevronDown } from 'lucide-react';
import Modal from '../../components/Modal';
import ConfirmDialog from '../../components/ConfirmDialog';
import { ScreenHeader, Segmented, Notice, SavedAtNote, Skeleton, Empty, ToggleRow, FIELD, PRIMARY, SECONDARY, CARD, Spinner } from '../../components/ui';
import { useRemote } from '../../hooks/useRemote';
import { useOperation } from '../../hooks/useOperation';
import { planningApi } from '../../api/planningApi';
import { expenseApi } from '../../api/expenseApi';
import { emitDataChanged } from '../../services/workspace';
import { CATEGORIES } from '../../lib/categories';
import { computeSplitAmounts, expenseDateOf, formatDateSq, formatEuro, parseAmount, todayISO } from '../../utils/balances';

const KINDS = [
  { id: 'rent', label: 'Qiraja', category: 'Banesë' },
  { id: 'electricity', label: 'Rryma', category: 'Rrymë' },
  { id: 'water', label: 'Uji', category: 'Ujë' },
  { id: 'internet', label: 'Interneti', category: 'Internet' },
  { id: 'heating', label: 'Ngrohja', category: 'Të tjera' },
  { id: 'subscription', label: 'Abonim', category: 'Të tjera' },
  { id: 'maintenance', label: 'Mirëmbajtje', category: 'Pastrim' },
  { id: 'other', label: 'Tjetër', category: 'Të tjera' }
];
const UNITS = { daily: ['ditë', 'Çdo ditë'], weekly: ['javë', 'Çdo javë'], monthly: ['muaj', 'Çdo muaj'], yearly: ['vjet', 'Çdo vit'] };
const every = (p) => (p.every_n === 1 ? UNITS[p.frequency][1] : `Çdo ${p.every_n} ${UNITS[p.frequency][0]}`);
const dateText = (iso) => formatDateSq(expenseDateOf({ expense_date: iso }));
const input = (n) => (n === null || n === undefined ? '' : String(n).replace('.', ','));

function PlanForm({ plan, members, currentUserId, busy, onClose, onSave }) {
  const [f, setF] = useState(() => ({
    kind: plan?.kind || 'rent',
    title: plan?.title || 'Qiraja',
    category: plan?.category || 'Banesë',
    fixed: plan ? plan.amount !== null : true,
    amount: input(plan?.amount),
    personal: plan?.is_personal || false,
    ids: plan?.is_personal ? members.map((m) => m.id) : plan?.member_ids || members.map((m) => m.id),
    mode: plan?.split_mode || 'equal',
    values: Object.fromEntries((plan?.split_values || []).map((v, i) => [plan.member_ids[i], input(v)])),
    frequency: plan?.frequency || 'monthly',
    n: plan?.every_n || 1,
    start: plan?.start_date || todayISO(),
    end: plan?.end_date || '',
    auto: plan?.auto_register || false,
    remind: plan?.remind_days ?? 3
  }));
  const set = (patch) => setF((s) => ({ ...s, ...patch }));
  const [error, setError] = useState(null);
  const ids = members.filter((m) => f.ids.includes(m.id)).map((m) => m.id);
  const custom = !f.personal && f.mode !== 'equal' && ids.length > 1;

  const submit = (e) => {
    e.preventDefault();
    const amount = f.fixed ? parseAmount(f.amount) : null;
    if (!f.title.trim()) return setError('Shkruani emrin e shpenzimit.');
    if (f.fixed && !(amount > 0)) return setError('Shkruani shumën, p.sh. 300,00, ose zgjidhni "E ndryshme".');
    if (!f.personal && ids.length === 0) return setError('Zgjidhni të paktën një anëtar.');
    if (f.end && f.end < f.start) return setError('Data e mbarimit është para fillimit.');
    const values = Object.fromEntries(ids.map((id) => [id, f.mode === 'percent' ? Number(String(f.values[id] || 0).replace(',', '.')) : parseAmount(f.values[id]) || 0]));
    if (custom) {
      const check = computeSplitAmounts(amount ?? 100, ids, f.mode, values);
      if (check.error) return setError(check.error);
    }
    return onSave(
      {
        ...(plan && { id: plan.id, base_version: plan.version }),
        title: f.title.trim(), category: f.category, kind: f.kind, amount: amount === null ? null : amount.toFixed(2), is_personal: f.personal,
        split_mode: custom ? f.mode : 'equal', member_ids: f.personal ? [] : ids, split_values: custom ? ids.map((id) => String(values[id])) : null,
        frequency: f.frequency, every_n: Number(f.n) || 1, start_date: f.start, end_date: f.end || null, auto_register: f.fixed && f.auto, remind_days: Number(f.remind)
      },
      setError
    );
  };

  return (
    <Modal isOpen size="lg" onClose={onClose} locked={busy} labelledBy="plan-title" className="p-6 overflow-y-auto">
      <form onSubmit={submit} className="space-y-4">
        <h3 id="plan-title" className="text-xl font-extrabold text-slate-900">{plan ? 'Ndrysho datat e ardhshme' : 'Shpenzim i rregullt'}</h3>
        {error && <Notice tone="rose">{error}</Notice>}
        <div className="grid grid-cols-2 gap-3">
          <label className="text-xs font-semibold text-slate-600">Lloji
            <select value={f.kind} onChange={(e) => { const k = KINDS.find((x) => x.id === e.target.value); set({ kind: k.id, category: k.category, ...(KINDS.some((x) => x.label === f.title) || !f.title ? { title: k.id === 'other' ? '' : k.label } : {}) }); }} className={`${FIELD} mt-1`}>
              {KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
            </select>
          </label>
          <label className="text-xs font-semibold text-slate-600">Kategoria
            <select value={f.category} onChange={(e) => set({ category: e.target.value })} className={`${FIELD} mt-1`}>
              {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        </div>
        <label className="block text-xs font-semibold text-slate-600">Emri
          <input value={f.title} maxLength={120} onChange={(e) => set({ title: e.target.value })} className={`${FIELD} mt-1`} />
        </label>
        <Segmented label="Shuma" value={f.fixed ? 'fixed' : 'variable'} onChange={(v) => set({ fixed: v === 'fixed', ...(v !== 'fixed' && f.mode === 'exact' ? { mode: 'equal' } : {}) })} options={[{ id: 'fixed', label: 'Shumë fikse' }, { id: 'variable', label: 'E ndryshme' }]} />
        {f.fixed ? (
          <input aria-label="Shuma në euro" inputMode="decimal" value={f.amount} onChange={(e) => set({ amount: e.target.value })} placeholder="0,00 €" className={`${FIELD} !text-2xl font-extrabold`} />
        ) : (
          <p className="text-xs text-slate-500">Shumën e shkruani çdo herë kur e konfirmoni.</p>
        )}
        <Segmented label="Për kë" value={f.personal ? 'personal' : 'shared'} onChange={(v) => set({ personal: v === 'personal' })} options={[{ id: 'shared', label: 'E përbashkët' }, { id: 'personal', label: 'Vetëm për mua' }]} />
        {!f.personal && (
          <>
            <div className="flex flex-wrap gap-2">
              {members.map((m) => (
                <button type="button" key={m.id} aria-pressed={ids.includes(m.id)} onClick={() => set({ ids: ids.includes(m.id) ? ids.filter((x) => x !== m.id) : [...ids, m.id] })} className={`px-3.5 py-2 rounded-full text-sm font-semibold border cursor-pointer ${ids.includes(m.id) ? 'bg-indigo-50 text-indigo-700 border-indigo-300' : 'bg-white text-slate-700 border-slate-200'}`}>
                  {m.id === currentUserId ? 'Unë' : m.name.split(' ')[0]}
                </button>
              ))}
            </div>
            {ids.length > 1 && <Segmented label="Ndarja" value={f.mode} onChange={(mode) => set({ mode })} options={[{ id: 'equal', label: 'Barabartë' }, ...(f.fixed ? [{ id: 'exact', label: 'Shuma €' }] : []), { id: 'percent', label: 'Përqindje' }]} />}
            {custom && ids.map((id) => (
              <label key={id} className="flex items-center justify-between text-sm font-medium text-slate-800">
                {id === currentUserId ? 'Unë' : members.find((m) => m.id === id).name.split(' ')[0]}
                <span className="flex items-center gap-1"><input inputMode="decimal" value={f.values[id] || ''} onChange={(e) => set({ values: { ...f.values, [id]: e.target.value } })} className={`${FIELD} !w-28 !py-2 text-right`} />{f.mode === 'percent' ? '%' : '€'}</span>
              </label>
            ))}
          </>
        )}
        <div className="grid grid-cols-[5rem_1fr] gap-3">
          <label className="text-xs font-semibold text-slate-600">Çdo
            <input type="number" min="1" max="365" value={f.n} onChange={(e) => set({ n: e.target.value })} className={`${FIELD} mt-1`} />
          </label>
          <label className="text-xs font-semibold text-slate-600">Periudha
            <select value={f.frequency} onChange={(e) => set({ frequency: e.target.value })} className={`${FIELD} mt-1`}>
              {Object.entries(UNITS).map(([id, [unit]]) => <option key={id} value={id}>{unit}</option>)}
            </select>
          </label>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-xs font-semibold text-slate-600">Fillon më
            <input type="date" required value={f.start} onChange={(e) => set({ start: e.target.value })} className={`${FIELD} mt-1 !px-2 !text-sm`} />
          </label>
          <label className="text-xs font-semibold text-slate-600">Mbaron (opsionale)
            <input type="date" min={f.start} value={f.end} onChange={(e) => set({ end: e.target.value })} className={`${FIELD} mt-1 !px-2 !text-sm`} />
          </label>
        </div>
        <label className="block text-xs font-semibold text-slate-600">Kujtoma
          <select value={f.remind} onChange={(e) => set({ remind: e.target.value })} className={`${FIELD} mt-1`}>
            {[...new Set([0, 1, 3, 7, 14, Number(f.remind)])].sort((a, b) => a - b).map((d) => <option key={d} value={d}>{d === 0 ? 'Ditën e pagesës' : d === 1 ? '1 ditë përpara' : `${d} ditë përpara`}</option>)}
          </select>
        </label>
        <div className="border border-slate-200 rounded-2xl">
          <ToggleRow label="Regjistro automatikisht" hint={f.fixed ? 'Shpenzimi shtohet vetë në datën e caktuar. Nuk bëhet asnjë pagesë.' : 'Kërkon shumë fikse'} on={f.fixed && f.auto} disabled={!f.fixed} onChange={(auto) => set({ auto })} />
        </div>
        <button disabled={busy} className={`w-full ${PRIMARY}`}>{busy ? <Spinner /> : 'Ruaj'}</button>
      </form>
    </Modal>
  );
}

const PAST = { registered: 'Regjistruar', skipped: 'Kapërcyer' };

function PlanCard({ plan, busy, act, onEdit, onCancel }) {
  const [open, setOpen] = useState(false);
  const [amounts, setAmounts] = useState({});
  const due = plan.occurrences.filter((o) => o.status === 'pending');
  const past = plan.occurrences.filter((o) => o.status !== 'pending');
  const target = (date) => ({ id: plan.id, due_date: date });

  const confirm = (date) => {
    const typed = amounts[date] ?? input(plan.amount);
    const value = parseAmount(typed);
    act('recurring.confirm', plan, { ...target(date), amount: value > 0 ? value.toFixed(2) : null }, 'Shpenzimi u regjistrua.', `|${date}`);
  };

  return (
    <li className={`${CARD} p-4 ${plan.status === 'cancelled' ? 'opacity-60' : ''}`} data-testid="plan">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-bold text-slate-900 truncate">{plan.title}</p>
          <p className="text-xs text-slate-500">
            {every(plan)} · {plan.is_personal ? 'personale' : `mes ${plan.member_ids.length}`} · {plan.auto_register ? 'automatike' : 'me konfirmim'}
          </p>
        </div>
        <span className="text-base font-extrabold text-slate-900 shrink-0">{plan.amount === null ? 'e ndryshme' : formatEuro(plan.amount)}</span>
      </div>
      <p className="text-xs font-semibold text-indigo-600 mt-1.5">
        {plan.status === 'cancelled' ? 'Anuluar' : plan.status === 'paused' ? 'Në pauzë' : plan.next_date ? `Data tjetër: ${dateText(plan.next_date)}` : 'Përfunduar'}
      </p>

      {due.map((o) => (
        <div key={o.due_date} className="mt-3 p-3 rounded-2xl bg-amber-50 border border-amber-200" data-testid="due">
          <p className="text-sm font-semibold text-amber-900">Pret konfirmim: {dateText(o.due_date)}</p>
          {o.note && <p className="text-xs text-amber-800 mt-0.5">{o.note}</p>}
          {plan.can_edit ? (
            <div className="flex gap-2 mt-2">
              <input aria-label="Shuma" inputMode="decimal" value={amounts[o.due_date] ?? input(plan.amount)} onChange={(e) => setAmounts({ ...amounts, [o.due_date]: e.target.value })} placeholder="0,00 €" className={`${FIELD} !py-2 min-w-0 flex-1`} />
              <button disabled={busy} onClick={() => confirm(o.due_date)} className={`${PRIMARY} !py-2 px-3`}><Check className="w-4 h-4" /> Konfirmo</button>
              <button disabled={busy} onClick={() => act('recurring.skip', plan, target(o.due_date), 'Data u kapërcye.', `|${o.due_date}`)} aria-label="Kapërce këtë datë" className={`${SECONDARY} !py-2 px-3`}><SkipForward className="w-4 h-4" /></button>
            </div>
          ) : (
            <p className="text-xs text-amber-800 mt-0.5">E konfirmon {plan.owner_name}.</p>
          )}
        </div>
      ))}

      <div className="flex items-center gap-1 mt-2 -ml-2">
        {plan.can_edit && plan.status !== 'cancelled' && (
          <>
            <button onClick={onEdit} aria-label="Ndrysho planin" className="w-10 h-10 rounded-full flex items-center justify-center text-slate-600 hover:bg-slate-100 cursor-pointer"><Pencil className="w-4 h-4" /></button>
            {plan.status === 'active' ? (
              <button disabled={busy} onClick={() => act('recurring.pause', plan, { id: plan.id }, 'Plani u ndal përkohësisht.')} aria-label="Ndal përkohësisht" className="w-10 h-10 rounded-full flex items-center justify-center text-slate-600 hover:bg-slate-100 cursor-pointer"><Pause className="w-4 h-4" /></button>
            ) : (
              <button disabled={busy} onClick={() => act('recurring.resume', plan, { id: plan.id }, 'Plani vazhdon.')} aria-label="Vazhdo planin" className="w-10 h-10 rounded-full flex items-center justify-center text-emerald-600 hover:bg-emerald-50 cursor-pointer"><Play className="w-4 h-4" /></button>
            )}
            {plan.status === 'active' && plan.next_date && due.length === 0 && (
              <button disabled={busy} onClick={() => act('recurring.skip', plan, target(plan.next_date), 'Data tjetër u kapërcye.', `|${plan.next_date}`)} aria-label="Kapërce datën tjetër" className="w-10 h-10 rounded-full flex items-center justify-center text-slate-600 hover:bg-slate-100 cursor-pointer"><SkipForward className="w-4 h-4" /></button>
            )}
            <button disabled={busy} onClick={onCancel} aria-label="Anulo planin" className="w-10 h-10 rounded-full flex items-center justify-center text-rose-600 hover:bg-rose-50 cursor-pointer"><X className="w-4 h-4" /></button>
          </>
        )}
        {past.length > 0 && (
          <button onClick={() => setOpen(!open)} aria-expanded={open} className="ml-auto h-10 px-2 text-xs font-semibold text-slate-600 inline-flex items-center gap-1 cursor-pointer">
            Historiku ({past.length}) <ChevronDown className={`w-4 h-4 ${open ? 'rotate-180' : ''}`} />
          </button>
        )}
      </div>
      {open && (
        <ul className="border-t border-slate-100 pt-2 space-y-1">
          {past.map((o) => (
            <li key={o.due_date} className="flex justify-between text-xs text-slate-600">
              <span>{dateText(o.due_date)} · {PAST[o.status]}</span>
              {o.amount !== null && <span className="font-semibold">{formatEuro(o.amount)}</span>}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

export default function RecurringTab({ onBack, showToast, members, currentUserId }) {
  const { data, error, savedAt, loading } = useRemote('recurring', planningApi.recurring);
  const [run, busy] = useOperation(showToast);
  const [form, setForm] = useState(null);
  const [toCancel, setToCancel] = useState(null);

  const act = (type, plan, payload, success, suffix = '') => run({ type, entity: `recurring:${plan.id}${suffix}`, label: plan.title, payload }, success);
  const save = async (payload, onError) => {
    // Id-ja krijohet në pajisje: plani njihet edhe para se të arrijë te serveri
    const id = payload.id || crypto.randomUUID();
    if (!(await run({ type: 'recurring.save', entity: `recurring:${id}`, label: payload.title, payload: { ...payload, id } }, 'Plani u ruajt.', onError))) return;
    setForm(null);
    // Një plan që nis sot e ka datën e parë gati menjëherë, pa pritur planifikuesin e serverit
    expenseApi.syncHousehold().then(emitDataChanged, () => {});
  };

  return (
    <>
      <ScreenHeader title="Të rregullta" onBack={onBack}>
        <button onClick={() => setForm({})} className={`${PRIMARY} !py-2.5 px-4`}><Plus className="w-4 h-4" /> Shto</button>
      </ScreenHeader>
      {error && <Notice>{error}</Notice>}
      <SavedAtNote savedAt={savedAt} />
      {loading ? <Skeleton /> : data?.length ? (
        <ul className="space-y-3">{data.map((p) => <PlanCard key={p.id} plan={p} busy={busy} act={act} onEdit={() => setForm(p)} onCancel={() => setToCancel(p)} />)}</ul>
      ) : (
        !error && <Empty Icon={Repeat} title="Asnjë shpenzim i rregullt">Qiraja, rryma, interneti: shtojini një herë dhe ju kujtojmë çdo herë.</Empty>
      )}
      {form && <PlanForm plan={form.id ? form : null} members={members} currentUserId={currentUserId} busy={busy} onClose={() => setForm(null)} onSave={save} />}
      <ConfirmDialog isOpen={Boolean(toCancel)} tone="danger" title="Anulo planin?" confirmLabel="Anulo planin" cancelLabel="Mbyll" loading={busy} onConfirm={async () => { await act('recurring.cancel', toCancel, { id: toCancel.id }, 'Plani u anulua.'); setToCancel(null); }} onClose={() => setToCancel(null)}>
        Nuk do të krijohen më data të reja. Shpenzimet e regjistruara mbeten.
      </ConfirmDialog>
    </>
  );
}
