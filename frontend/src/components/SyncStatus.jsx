import React from 'react';
import { CloudOff, RefreshCw, Smartphone, AlertCircle, CheckCircle, ChevronRight } from 'lucide-react';
import { useWorkspace, FINANCE_V2, MISSING_MESSAGE } from '../services/workspace';

export const STATUS_LABEL = {
  pending: 'Në pritje të sinkronizimit',
  syncing: 'Duke sinkronizuar...',
  synced: 'Sinkronizimi përfundoi',
  failed: 'Sinkronizimi dështoi',
  conflict: 'Kontrolloni ndryshimet',
  confirm: 'Kërkon konfirmim'
};

// Shiriti i gjendjes nën header: shfaqet vetëm kur ka diçka për t'u thënë
function SyncStatus({ onOpen }) {
  const { online, ops, syncing, mode, justSynced } = useWorkspace();
  const [recent, setRecent] = React.useState(false);
  React.useEffect(() => {
    if (!justSynced) return undefined;
    setRecent(true);
    const t = setTimeout(() => setRecent(false), 2500);
    return () => clearTimeout(t);
  }, [justSynced]);

  const open = ops.filter((o) => o.status !== 'synced');
  const attention = open.filter((o) => ['failed', 'conflict', 'confirm'].includes(o.status));

  if (FINANCE_V2 && mode === 'missing') {
    return <p role="alert" className="mx-4 mb-1 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-900">{MISSING_MESSAGE}</p>;
  }
  const count = open.length > 0 ? ` (${open.length})` : '';
  const view = attention.length
    ? { Icon: AlertCircle, tone: 'bg-rose-50 text-rose-700', text: attention.some((o) => o.status === 'failed') ? `Sinkronizimi dështoi (${attention.length})` : `Kontrolloni ndryshimet (${attention.length})` }
    : !online
      ? { Icon: CloudOff, tone: 'bg-slate-200 text-slate-700', text: open.length ? `Pa internet · Ruajtur në pajisje${count}` : 'Pa internet' }
      : syncing && open.length
        ? { Icon: RefreshCw, tone: 'bg-indigo-50 text-indigo-700', text: 'Duke sinkronizuar...', spin: true }
        : open.length
          ? { Icon: Smartphone, tone: 'bg-indigo-50 text-indigo-700', text: `Në pritje të sinkronizimit${count}` }
          : recent
            ? { Icon: CheckCircle, tone: 'bg-emerald-50 text-emerald-700', text: 'Sinkronizimi përfundoi' }
            : null;
  if (!view) return null;

  const className = `mx-4 mb-1 px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 ${view.tone}`;
  const body = (
    <>
      <view.Icon className={`w-4 h-4 shrink-0 ${view.spin ? 'animate-spin' : ''}`} />
      <span role="status" className="flex-1 text-left">{view.text}</span>
    </>
  );
  return open.length ? (
    <button onClick={onOpen} className={`${className} cursor-pointer`}>
      {body}
      <ChevronRight className="w-4 h-4" />
    </button>
  ) : (
    <div className={className}>{body}</div>
  );
}

export default React.memo(SyncStatus);
