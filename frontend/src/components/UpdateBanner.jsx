import React, { useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import { useUpdate, applyUpdate } from '../services/appUpdate';
import { hasUnsavedForm } from '../services/router';
import { useWorkspace } from '../services/workspace';
import { Spinner } from './ui';

export default function UpdateBanner() {
  const { ready } = useUpdate();
  const { syncing } = useWorkspace();
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);
  const [later, setLater] = useState(false);
  if (!ready || later) return null; // "më vonë": hapja e radhës e merr versionin e ri gjithsesi

  const update = () => {
    // Përditësimi rifreskon faqen: nuk lejohet mbi një formular të paruajtur ose gjatë një dërgimi
    if (hasUnsavedForm()) return setMessage('Ruajeni ose mbylleni formularin e hapur, pastaj përditësoni.');
    if (syncing) return setMessage('Prisni sa të përfundojë sinkronizimi.');
    setBusy(true);
    applyUpdate();
  };

  return (
    <div role="status" className="fixed z-[70] top-[calc(env(safe-area-inset-top)+66px)] inset-x-3 sm:left-1/2 sm:-translate-x-1/2 sm:w-[26rem] sm:inset-x-auto rounded-2xl bg-slate-900 text-white shadow-2xl p-3 flex items-center gap-3">
      <Sparkles className="w-5 h-5 shrink-0 text-amber-400" />
      <div className="flex-1 min-w-0 text-sm">
        <p className="font-semibold">Një version i ri është i disponueshëm.</p>
        {message && <p className="text-xs opacity-80 mt-0.5">{message}</p>}
      </div>
      <button onClick={update} disabled={busy} className="shrink-0 px-3 py-2 rounded-xl bg-orange-500 hover:bg-orange-600 text-[#ffffff] text-sm font-bold cursor-pointer">
        {busy ? <Spinner className="w-4 h-4" /> : 'Përditëso tani'}
      </button>
      <button onClick={() => setLater(true)} aria-label="Më vonë" className="shrink-0 w-9 h-9 -ml-1 rounded-full flex items-center justify-center opacity-80 cursor-pointer">
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}
