import React, { useState } from 'react';
import { Plus, PiggyBank, Trash2, Pencil, ChevronLeft, ChevronRight, Users, Lock } from 'lucide-react';
import Modal from '../../components/Modal';
import ConfirmDialog from '../../components/ConfirmDialog';
import { ScreenHeader, Segmented, Notice, SavedAtNote, Skeleton, Empty, ToggleRow, FIELD, PRIMARY, CARD, Spinner } from '../../components/ui';
import { useRemote } from '../../hooks/useRemote';
import { useOperation } from '../../hooks/useOperation';
import { planningApi } from '../../api/planningApi';
import { CATEGORIES } from '../../lib/categories';
import { useWorkspace } from '../../services/workspace';
import { STATUS_LABEL } from '../../components/SyncStatus';
import { formatEuro, monthLabel, parseAmount, startOfMonth, addMonths, todayISO } from '../../utils/balances';

const nameOf = (category) => CATEGORIES.find((c) => c.id === category)?.name || category || 'Të gjitha shpenzimet';

function BudgetForm({ budget, month, onClose, onSave, busy }) {
  const [scope, setScope] = useState(budget?.scope || 'household');
  const [category, setCategory] = useState(budget?.category || '');
  const [amount, setAmount] = useState(budget ? String(budget.amount).replace('.', ',') : '');
  const [threshold, setThreshold] = useState(budget?.threshold_pct || 80);
  const [renew, setRenew] = useState(budget?.auto_renew ?? true);
  const [error, setError] = useState(null);

  const submit = (e) => {
    e.preventDefault();
    const value = parseAmount(amount);
    if (!(value > 0)) return setError('Shkruani një shumë, p.sh. 250,00.');
    return onSave({ scope, category: category || null, month: todayISO(month), amount: value.toFixed(2), threshold_pct: Number(threshold), auto_renew: renew, ...(budget && { base_version: budget.version }) }, setError);
  };

  return (
    <Modal isOpen onClose={onClose} locked={busy} labelledBy="budget-title" className="p-6 overflow-y-auto">
      <form onSubmit={submit} className="space-y-4">
        <h3 id="budget-title" className="text-xl font-extrabold text-slate-900">{budget ? 'Ndrysho buxhetin' : 'Buxhet i ri'}</h3>
        {error && <Notice tone="rose">{error}</Notice>}
        {!budget && (
          <>
            <Segmented label="Për kë" value={scope} onChange={setScope} options={[{ id: 'household', label: 'Banesa' }, { id: 'personal', label: 'Vetëm unë' }]} />
            <select aria-label="Kategoria" value={category} onChange={(e) => setCategory(e.target.value)} className={FIELD}>
              <option value="">Të gjitha shpenzimet</option>
              {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </>
        )}
        <label className="block text-sm font-semibold text-slate-700">
          Shuma mujore (€)
          <input autoFocus inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0,00" className={`${FIELD} mt-1 !text-2xl font-extrabold`} />
        </label>
        <label className="block text-sm font-semibold text-slate-700">
          Paralajmëro te {threshold}%
          <input type="range" min="50" max="100" step="5" value={threshold} onChange={(e) => setThreshold(e.target.value)} className="w-full mt-2" />
        </label>
        <div className="border border-slate-200 rounded-2xl">
          <ToggleRow label="Rinovo çdo muaj" hint="I njëjti buxhet krijohet vetë në fillim të muajit" on={renew} onChange={setRenew} />
        </div>
        <button disabled={busy} className={`w-full ${PRIMARY}`}>{busy ? <Spinner /> : 'Ruaj'}</button>
      </form>
    </Modal>
  );
}

function BudgetCard({ b, onEdit, onDelete }) {
  const pct = Math.round((b.spent / b.amount) * 100);
  const left = Math.round((b.amount - b.spent) * 100) / 100;
  const tone = left < 0 ? 'bg-rose-500' : pct >= b.threshold_pct ? 'bg-amber-500' : 'bg-emerald-500';
  return (
    <li className={`${CARD} p-4`} data-testid="budget">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-bold text-slate-900 truncate">{nameOf(b.category)}</p>
          <p className="text-xs text-slate-500 flex items-center gap-1">
            {b.scope === 'household' ? <Users className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
            {b.scope === 'household' ? 'Banesa' : 'Vetëm unë'}
          </p>
        </div>
        <div className="flex shrink-0">
          <button onClick={onEdit} aria-label={`Ndrysho buxhetin ${nameOf(b.category)}`} className="w-10 h-10 rounded-full flex items-center justify-center text-slate-500 hover:bg-slate-100 cursor-pointer"><Pencil className="w-4 h-4" /></button>
          <button onClick={onDelete} aria-label={`Fshij buxhetin ${nameOf(b.category)}`} className="w-10 h-10 rounded-full flex items-center justify-center text-rose-600 hover:bg-rose-50 cursor-pointer"><Trash2 className="w-4 h-4" /></button>
        </div>
      </div>
      <div className="flex items-baseline justify-between mt-2">
        <span className="text-xl font-extrabold text-slate-900">{formatEuro(b.spent)}</span>
        <span className="text-sm text-slate-500">nga {formatEuro(b.amount)}</span>
      </div>
      <div className="h-2.5 mt-2 bg-slate-100 rounded-full overflow-hidden" role="progressbar" aria-valuenow={Math.min(pct, 100)} aria-valuemin={0} aria-valuemax={100} aria-label={`${pct}% e buxhetit`}>
        <div className={`h-full rounded-full ${tone}`} style={{ width: `${Math.min(100, pct)}%` }} />
      </div>
      <p className={`text-xs font-semibold mt-2 ${left < 0 ? 'text-rose-600' : 'text-slate-600'}`}>
        {left < 0 ? `Tejkaluar me ${formatEuro(-left)}` : `Mbeten ${formatEuro(left)}`} · {pct}%
      </p>
      <p className="text-xs text-slate-500 mt-0.5">
        Muajin e kaluar: {formatEuro(b.previous_spent)}{b.previous_amount ? ` nga ${formatEuro(b.previous_amount)}` : ''}
      </p>
    </li>
  );
}

export default function BudgetsTab({ onBack, showToast }) {
  const [month, setMonth] = useState(() => startOfMonth());
  const { data, error, savedAt, loading } = useRemote(`budgets:${todayISO(month)}`, () => planningApi.budgets(todayISO(month)));
  const { ops } = useWorkspace();
  const waiting = ops.filter((o) => o.type.startsWith('budget.') && o.status !== 'synced');
  const [run, busy] = useOperation(showToast);
  const [form, setForm] = useState(null); // null | {} | buxheti
  const [toDelete, setToDelete] = useState(null);

  const save = async (payload, onError) => {
    const entity = `budget:${payload.scope}|${payload.category || ''}|${payload.month}`;
    if (await run({ type: 'budget.save', entity, label: `Buxheti: ${nameOf(payload.category)}`, payload }, 'Buxheti u ruajt.', onError)) setForm(null);
  };
  const remove = async () => {
    await run({ type: 'budget.delete', entity: `budget:${toDelete.id}`, label: `Fshirja e buxhetit: ${nameOf(toDelete.category)}`, payload: { id: toDelete.id, base_version: toDelete.version } }, 'Buxheti u fshi.');
    setToDelete(null);
  };

  return (
    <>
      <ScreenHeader title="Buxhetet" onBack={onBack}>
        <button onClick={() => setForm({})} className={`${PRIMARY} !py-2.5 px-4`}><Plus className="w-4 h-4" /> Shto</button>
      </ScreenHeader>
      <div className={`${CARD} p-2 mb-4 flex items-center justify-between`}>
        <button onClick={() => setMonth(addMonths(month, -1))} aria-label="Muaji i kaluar" className="w-10 h-10 flex items-center justify-center text-slate-600 cursor-pointer"><ChevronLeft className="w-5 h-5" /></button>
        <span className="text-sm font-bold text-slate-900">{monthLabel(month)}</span>
        <button onClick={() => setMonth(addMonths(month, 1))} aria-label="Muaji tjetër" className="w-10 h-10 flex items-center justify-center text-slate-600 cursor-pointer"><ChevronRight className="w-5 h-5" /></button>
      </div>
      {error && <Notice>{error}</Notice>}
      <SavedAtNote savedAt={savedAt} />
      {waiting.map((o) => <p key={o.id} className="mb-2 text-xs font-semibold text-amber-600">{o.label} · {STATUS_LABEL[o.status]}</p>)}
      {loading ? <Skeleton /> : data?.length ? (
        <ul className="space-y-3">{data.map((b) => <BudgetCard key={b.id} b={b} onEdit={() => setForm(b)} onDelete={() => setToDelete(b)} />)}</ul>
      ) : (
        !error && <Empty Icon={PiggyBank} title="Asnjë buxhet për këtë muaj">Vendosni një kufi për banesën ose vetëm për vete.</Empty>
      )}
      {form && <BudgetForm budget={form.id ? form : null} month={month} busy={busy} onClose={() => setForm(null)} onSave={save} />}
      <ConfirmDialog isOpen={Boolean(toDelete)} tone="danger" title="Fshi buxhetin?" confirmLabel="Fshij" loading={busy} onConfirm={remove} onClose={() => setToDelete(null)}>
        Fshihet vetëm kufiri i {toDelete && monthLabel(month)}. Shpenzimet nuk preken.
      </ConfirmDialog>
    </>
  );
}
