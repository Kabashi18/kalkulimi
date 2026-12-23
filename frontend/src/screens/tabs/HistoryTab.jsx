import React, { useState, useEffect, useDeferredValue } from 'react';
import { RotateCcw, Trash2, History, SlidersHorizontal, ArrowRight } from 'lucide-react';
import ConfirmDialog from '../../components/ConfirmDialog';
import { ScreenHeader, Segmented, Notice, SavedAtNote, Skeleton, Empty, FIELD, SECONDARY, CARD } from '../../components/ui';
import { useRemote } from '../../hooks/useRemote';
import { useOperation } from '../../hooks/useOperation';
import { planningApi } from '../../api/planningApi';
import { STATUS_LABEL } from '../../components/SyncStatus';
import { useWorkspace } from '../../services/workspace';
import { dayLabel, expenseDateOf, formatDateSq, formatEuro } from '../../utils/balances';

const ACTIONS = { created: 'shtoi', updated: 'ndryshoi', archived: 'fshiu', restored: 'riktheu', purged: 'fshiu përfundimisht', made_private: 'e bëri personal', cancelled: 'anuloi', deleted: 'fshiu', paused: 'ndali', resumed: 'vazhdoi', skipped: 'kapërceu' };
const ENTITIES = { expense: 'shpenzimin', settlement: 'pagesën', recurring: 'planin e rregullt', budget: 'buxhetin' };
const FIELDS = { title: 'Titulli', total_amount: 'Shuma', amount: 'Shuma', category: 'Kategoria', expense_date: 'Data', due_date: 'Data', paid_by: 'Paguesi', split_mode: 'Ndarja', splits: 'Pjesët', is_personal: 'Lloji', threshold_pct: 'Kufiri', auto_renew: 'Rinovimi', auto_register: 'Automatik', frequency: 'Përsëritja', every_n: 'Intervali', start_date: 'Fillimi', end_date: 'Mbarimi', next_date: 'Data tjetër', month: 'Muaji', from_user: 'Nga', to_user: 'Për', member_ids: 'Anëtarët', status: 'Gjendja', remind_days: 'Kujtesa (ditë)' };
const WORDS = { equal: 'barabartë', exact: 'shuma', percent: 'përqindje', daily: 'ditë', weekly: 'javë', monthly: 'muaj', yearly: 'vit', active: 'aktiv', paused: 'në pauzë', cancelled: 'anuluar' };

const show = (field, value, nameOf) => {
  if (value === null || value === undefined) return '—';
  if (['total_amount', 'amount'].includes(field)) return formatEuro(value);
  if (['paid_by', 'from_user', 'to_user'].includes(field)) return nameOf(value);
  if (field === 'member_ids') return value.map(nameOf).join(', ');
  if (field === 'splits') return (Array.isArray(value) ? value.map((s) => [s.user_id, s.amount_owed]) : Object.entries(value)).map(([id, a]) => `${nameOf(id)} ${formatEuro(a)}`).join(', ');
  if (field === 'is_personal') return value ? 'personal' : 'i përbashkët';
  if (typeof value === 'boolean') return value ? 'po' : 'jo';
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10).split('-').reverse().join('.');
  return WORDS[value] || String(value);
};

function Entry({ entry, nameOf, currentUserId }) {
  const { old_values: before, new_values: after } = entry;
  const subject = after?.title || before?.title || after?.category || before?.category || '';
  const changed = entry.action === 'updated' ? Object.keys(FIELDS).filter((k) => JSON.stringify(before?.[k]) !== JSON.stringify(after?.[k]) && (before?.[k] ?? after?.[k]) != null) : [];
  const value = after?.total_amount ?? after?.amount ?? before?.total_amount ?? before?.amount;
  const at = new Date(entry.created_at);
  return (
    <li className="px-4 py-3" data-testid="history-entry">
      <p className="text-sm text-slate-800">
        <strong>{entry.actor_id === currentUserId ? 'Ti' : entry.actor_name.split(' ')[0]}</strong> {ACTIONS[entry.action] || entry.action} {ENTITIES[entry.entity] || entry.entity} {subject && <strong>{subject}</strong>}
        {entry.action !== 'updated' && value != null && <> · {formatEuro(value)}</>}
      </p>
      {changed.map((k) => (
        <p key={k} className="text-xs text-slate-600 mt-0.5 flex flex-wrap items-center gap-1">
          <span className="font-semibold">{FIELDS[k]}:</span> <span className="line-through opacity-70">{show(k, before?.[k], nameOf)}</span> <ArrowRight className="w-3 h-3" /> <span>{show(k, after?.[k], nameOf)}</span>
        </p>
      ))}
      <p className="text-xs text-slate-500 mt-0.5">{dayLabel(at)}, {at.toTimeString().slice(0, 5)}{entry.private_to ? ' · vetëm ti e sheh' : ''}</p>
    </li>
  );
}

function Activity({ members, currentUserId, showToast }) {
  const [f, setF] = useState({ query: '', from: '', to: '', actor: '', entity: '', action: '' });
  const [open, setOpen] = useState(false);
  const query = useDeferredValue(f.query);
  const filters = { ...f, query };
  const key = `history:${JSON.stringify(filters)}`;
  const { data, error, savedAt, loading } = useRemote(key, () => planningApi.history(filters));
  const [older, setOlder] = useState({ key, rows: [], end: false });
  useEffect(() => setOlder({ key, rows: [], end: false }), [key]);
  const rows = [...(data || []), ...(older.key === key ? older.rows : [])];
  const nameOf = (id) => (id === currentUserId ? 'ti' : members.find((m) => m.id === id)?.name.split(' ')[0] || 'Ish-anëtar');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const loadOlder = async () => {
    try {
      const page = await planningApi.history({ ...filters, before: rows.at(-1).id });
      setOlder((o) => (o.key === key ? { key, rows: [...o.rows, ...page], end: page.length < 30 } : o));
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  return (
    <>
      <div className="flex gap-2 mb-3">
        <input value={f.query} onChange={set('query')} placeholder="Kërko në historik" aria-label="Kërko në historik" className={FIELD} />
        <button onClick={() => setOpen(!open)} aria-expanded={open} aria-label="Filtrat" className="w-12 shrink-0 rounded-2xl border border-slate-200 bg-white text-slate-600 flex items-center justify-center cursor-pointer"><SlidersHorizontal className="w-5 h-5" /></button>
      </div>
      {open && (
        <div className="grid grid-cols-2 gap-2 mb-3">
          <label className="text-xs font-semibold text-slate-600">Nga<input type="date" value={f.from} onChange={set('from')} className={`${FIELD} mt-1 !px-2 !text-sm`} /></label>
          <label className="text-xs font-semibold text-slate-600">Deri<input type="date" value={f.to} onChange={set('to')} className={`${FIELD} mt-1 !px-2 !text-sm`} /></label>
          <select aria-label="Anëtari" value={f.actor} onChange={set('actor')} className={FIELD}><option value="">Çdo anëtar</option>{members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
          <select aria-label="Çfarë" value={f.entity} onChange={set('entity')} className={FIELD}><option value="">Gjithçka</option><option value="expense">Shpenzime</option><option value="settlement">Pagesa</option><option value="recurring">Plane</option><option value="budget">Buxhete</option></select>
          <select aria-label="Veprimi" value={f.action} onChange={set('action')} className={`${FIELD} col-span-2`}><option value="">Çdo veprim</option>{Object.entries({ created: 'Shtim', updated: 'Ndryshim', archived: 'Fshirje', restored: 'Rikthim', purged: 'Fshirje përfundimtare', cancelled: 'Anulim' }).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </div>
      )}
      {error && <Notice>{error}</Notice>}
      <SavedAtNote savedAt={savedAt} />
      {loading ? <Skeleton /> : rows.length ? <ul className={`${CARD} divide-y divide-slate-100`}>{rows.map((e) => <Entry key={e.id} entry={e} nameOf={nameOf} currentUserId={currentUserId} />)}</ul> : !error && <Empty Icon={History} title="Asnjë veprim">Historiku nis nga dita e përditësimit të aplikacionit.</Empty>}
      {(data?.length || 0) >= 30 && !older.end && <button onClick={loadOlder} className={`w-full mt-3 ${SECONDARY}`}>Shfaq më të vjetra</button>}
    </>
  );
}

function Trash({ showToast }) {
  const { data, error, savedAt, loading } = useRemote('trash', planningApi.trash);
  const { ops } = useWorkspace();
  const [run, busy] = useOperation(showToast);
  const [dialog, setDialog] = useState(null); // { kind: 'restore' | 'purge', row }
  const pendingOf = (id) => ops.find((o) => ['expense.restore', 'expense.purge'].includes(o.type) && o.entity === `expense:${id}` && o.status !== 'synced');

  const confirm = async () => {
    const { kind, row } = dialog;
    await run({ type: `expense.${kind}`, entity: `expense:${row.id}`, label: row.title, payload: { id: row.id } }, kind === 'restore' ? 'Shpenzimi u rikthye.' : 'Shpenzimi u fshi përfundimisht.');
    setDialog(null);
  };

  return (
    <>
      {error && <Notice>{error}</Notice>}
      <SavedAtNote savedAt={savedAt} />
      {loading ? <Skeleton /> : data?.length ? (
        <ul className={`${CARD} divide-y divide-slate-100`}>
          {data.map((row) => (
            <li key={row.id} className="px-4 py-3" data-testid="trash-item">
              <div className="flex justify-between gap-2">
                <p className="text-sm font-semibold text-slate-900 truncate">{row.title}</p>
                <span className="text-sm font-bold text-slate-900 shrink-0">{formatEuro(row.total_amount)}</span>
              </div>
              <p className="text-xs text-slate-500">{formatDateSq(expenseDateOf(row))} · fshirë nga {row.deleted_by_name.split(' ')[0]} · hiqet më {formatDateSq(new Date(row.expires_at))}</p>
              {pendingOf(row.id) ? <p className="text-xs font-semibold text-amber-600 mt-1">{STATUS_LABEL[pendingOf(row.id).status]}</p> : row.can_restore && (
                <div className="flex gap-2 mt-2">
                  <button onClick={() => setDialog({ kind: 'restore', row })} className={`flex-1 ${SECONDARY} !py-2`}><RotateCcw className="w-4 h-4" /> Rikthe</button>
                  <button onClick={() => setDialog({ kind: 'purge', row })} className="px-3 py-2 rounded-2xl text-sm font-bold text-rose-600 hover:bg-rose-50 inline-flex items-center gap-1.5 cursor-pointer"><Trash2 className="w-4 h-4" /> Fshij</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : !error && <Empty Icon={Trash2} title="Koshi është bosh">Shpenzimet e fshira qëndrojnë këtu derisa të kalojë afati i caktuar te Cilësimet.</Empty>}
      <ConfirmDialog isOpen={dialog?.kind === 'restore'} title="Rikthe shpenzimin?" confirmLabel="Rikthe" loading={busy} onConfirm={confirm} onClose={() => setDialog(null)}>
        <strong className="text-slate-800">{dialog?.row.title}</strong> kthehet në listë me të njëjtat pjesë dhe llogaritet sërish në bilanc.
      </ConfirmDialog>
      <ConfirmDialog isOpen={dialog?.kind === 'purge'} tone="danger" title="Fshi përfundimisht?" confirmLabel="Fshij" loading={busy} onConfirm={confirm} onClose={() => setDialog(null)}>
        <strong className="text-slate-800">{dialog?.row.title}</strong> ({formatEuro(dialog?.row.total_amount)}) nuk mund të rikthehet më.
      </ConfirmDialog>
    </>
  );
}

export default function HistoryTab({ onBack, members, currentUserId, showToast }) {
  const [view, setView] = useState('activity');
  return (
    <>
      <ScreenHeader title="Historiku" onBack={onBack} />
      <div className="mb-4"><Segmented label="Pamja" value={view} onChange={setView} options={[{ id: 'activity', label: 'Veprimet' }, { id: 'trash', label: 'Koshi' }]} /></div>
      {view === 'activity' ? <Activity members={members} currentUserId={currentUserId} showToast={showToast} /> : <Trash showToast={showToast} />}
    </>
  );
}
