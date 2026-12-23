import React, { useState } from 'react';
import { RefreshCw, Trash2, CheckCircle } from 'lucide-react';
import ConfirmDialog from '../../components/ConfirmDialog';
import { ScreenHeader, Notice, Empty, PRIMARY, SECONDARY, CARD, Spinner } from '../../components/ui';
import { STATUS_LABEL } from '../../components/SyncStatus';
import { useWorkspace, syncNow, retryOperation, discardOperation, keepMyVersion, confirmOperationAmount } from '../../services/workspace';
import { formatEuro, dayLabel } from '../../utils/balances';

const TYPES = {
  'expense.create': 'Shpenzim i ri', 'expense.update': 'Ndryshim shpenzimi', 'expense.archive': 'Fshirje në kosh', 'expense.restore': 'Rikthim nga koshi', 'expense.purge': 'Fshirje përfundimtare',
  'receipt.attach': 'Foto e faturës', 'receipt.remove': 'Heqje e faturës', 'settlement.create': 'Pagesë', 'settlement.delete': 'Anulim pagese',
  'budget.save': 'Buxhet', 'budget.delete': 'Fshirje buxheti', 'recurring.save': 'Plan i rregullt', 'recurring.pause': 'Pauzë plani', 'recurring.resume': 'Vazhdim plani',
  'recurring.cancel': 'Anulim plani', 'recurring.skip': 'Kapërcim date', 'recurring.confirm': 'Konfirmim pagese'
};
const amountOf = (v) => v?.total_amount ?? v?.amount;
const Side = ({ title, value }) => (
  <div className="flex-1 min-w-0 p-2.5 rounded-xl bg-slate-50 border border-slate-200">
    <p className="text-[11px] font-bold uppercase text-slate-500">{title}</p>
    <p className="text-sm font-semibold text-slate-900 truncate">{value?.title || value?.category || '—'}</p>
    {amountOf(value) !== undefined && amountOf(value) !== null && <p className="text-sm text-slate-700">{formatEuro(amountOf(value))}</p>}
    {value?.expense_date && <p className="text-xs text-slate-500">{value.expense_date.split('-').reverse().join('.')}</p>}
  </div>
);

export default function SyncTab({ onBack }) {
  const { ops, online, syncing, persistent } = useWorkspace();
  const [toDiscard, setToDiscard] = useState(null);
  const open = ops.filter((o) => o.status !== 'synced');
  const done = ops.filter((o) => o.status === 'synced').slice(-10).reverse();

  return (
    <>
      <ScreenHeader title="Sinkronizimi" onBack={onBack}>
        <button onClick={() => syncNow({ force: true })} disabled={!online || syncing} className={`${PRIMARY} !py-2.5 px-4`}>
          {syncing ? <Spinner className="w-4 h-4" /> : <RefreshCw className="w-4 h-4" />} {syncing ? 'Duke sinkronizuar...' : 'Sinkronizo'}
        </button>
      </ScreenHeader>
      {!online && <Notice title="Pa internet">Ndryshimet dërgohen vetë sapo të kthehet lidhja.</Notice>}
      {!persistent && <Notice title="Ky shfletues nuk lejon ruajtjen në pajisje">Pa internet ndryshimet nuk mund të ruhen këtu (p.sh. në një dritare private).</Notice>}

      {open.length === 0 ? (
        <Empty Icon={CheckCircle} title="Gjithçka është sinkronizuar" />
      ) : (
        <ul className="space-y-3">
          {open.map((o) => (
            <li key={o.id} className={`${CARD} p-4`} data-testid="operation">
              <div className="flex justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-900 truncate">{o.label || TYPES[o.type]}</p>
                  <p className="text-xs text-slate-500">{TYPES[o.type]} · {dayLabel(new Date(o.createdAt))}, {new Date(o.createdAt).toTimeString().slice(0, 5)}</p>
                </div>
                {amountOf(o.payload) && <span className="text-sm font-extrabold text-slate-900 shrink-0">{formatEuro(amountOf(o.payload))}</span>}
              </div>
              <p className={`text-xs font-semibold mt-1.5 ${['pending', 'syncing'].includes(o.status) ? 'text-amber-600' : 'text-rose-600'}`}>
                {STATUS_LABEL[o.status]}{o.retries > 0 && o.status === 'pending' ? ` · provuar ${o.retries} herë` : ''}
              </p>
              {['failed', 'confirm'].includes(o.status) && o.lastError && <p className="text-xs text-slate-600 mt-1">{o.lastError}</p>}
              {o.status === 'conflict' && (
                <>
                  <p className="text-xs text-slate-600 mt-1">Dikush tjetër e ndryshoi ndërkohë. Zgjidhni cila vlerë mbetet.</p>
                  <div className="flex gap-2 mt-2"><Side title="E jotja" value={o.payload} /><Side title="Në server" value={o.server} /></div>
                </>
              )}
              <div className="flex gap-2 mt-3">
                {o.status === 'conflict' && <button onClick={() => keepMyVersion(o.id)} disabled={!online} className={`flex-1 ${PRIMARY} !py-2.5`}>Mbaj timen</button>}
                {o.status === 'confirm' && o.server?.debt > 0 && <button onClick={() => confirmOperationAmount(o.id, Number(o.server.debt).toFixed(2))} disabled={!online} className={`flex-1 ${PRIMARY} !py-2.5`}>Paguaj {formatEuro(o.server.debt)}</button>}
                {['failed', 'pending'].includes(o.status) && <button onClick={() => retryOperation(o.id)} disabled={!online || syncing} className={`flex-1 ${SECONDARY} !py-2.5`}>Provo përsëri</button>}
                {o.status !== 'syncing' && (
                  <button onClick={() => setToDiscard(o)} className="px-3 py-2.5 rounded-2xl text-sm font-bold text-rose-600 hover:bg-rose-50 inline-flex items-center gap-1.5 cursor-pointer">
                    <Trash2 className="w-4 h-4" /> {o.status === 'conflict' ? 'Mbaj të serverit' : 'Hiqe'}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {done.length > 0 && (
        <>
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mt-6 mb-2 px-1">Të dërguara së fundi</h3>
          <ul className={`${CARD} divide-y divide-slate-100`}>
            {done.map((o) => <li key={o.id} className="px-4 py-2.5 text-sm text-slate-700 flex justify-between gap-2"><span className="truncate">{o.label || TYPES[o.type]}</span><span className="text-xs text-emerald-600 font-semibold shrink-0">{STATUS_LABEL.synced}</span></li>)}
          </ul>
        </>
      )}
      <ConfirmDialog isOpen={Boolean(toDiscard)} tone="danger" title="Hiqe këtë ndryshim?" confirmLabel="Hiqe" onConfirm={() => (discardOperation(toDiscard.id), setToDiscard(null))} onClose={() => setToDiscard(null)}>
        <strong className="text-slate-800">{toDiscard?.label || TYPES[toDiscard?.type]}</strong> nuk do të dërgohet te serveri.
        {toDiscard?.attempted && toDiscard.status === 'pending' && ' Një përpjekje e mëparshme mund të ketë arritur; kontrolloni listën pas sinkronizimit.'}
      </ConfirmDialog>
    </>
  );
}
