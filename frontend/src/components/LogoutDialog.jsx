import React from 'react';
import { CloudOff } from 'lucide-react';
import Modal from './Modal';
import { PRIMARY, SECONDARY, Spinner } from './ui';

// Dalja me ndryshime të padërguara: asgjë nuk hidhet pa një vendim të shprehur
export default function LogoutDialog({ count, online, busy, onSync, onKeep, onDiscard, onClose }) {
  const [confirming, setConfirming] = React.useState(false);
  return (
    <Modal isOpen onClose={onClose} locked={busy} labelledBy="logout-title" className="p-6 overflow-y-auto">
      <div className="w-12 h-12 rounded-2xl flex items-center justify-center mx-auto mb-4 bg-amber-100 text-amber-600">
        <CloudOff className="w-6 h-6" />
      </div>
      <h3 id="logout-title" className="text-xl font-extrabold text-slate-900 text-center mb-2">
        {count === 1 ? 'Një ndryshim nuk është dërguar' : `${count} ndryshime nuk janë dërguar`}
      </h3>
      <p className="text-sm text-slate-500 text-center mb-5 leading-relaxed">
        Janë ruajtur vetëm në këtë pajisje. Nëse i ruani, mbeten të enkriptuara këtu dhe dërgohen kur të kyçeni sërish me të njëjtën llogari.
      </p>
      <div className="space-y-2.5">
        {online && (
          <button onClick={onSync} disabled={busy} className={`w-full ${PRIMARY}`}>
            {busy ? <Spinner /> : 'Sinkronizo tani'}
          </button>
        )}
        <button onClick={onKeep} disabled={busy} className={`w-full ${SECONDARY}`}>Ruaji në pajisje dhe dil</button>
        <button onClick={() => (confirming ? onDiscard() : setConfirming(true))} disabled={busy} className="w-full py-3 rounded-2xl text-sm font-bold text-rose-600 hover:bg-rose-50 cursor-pointer">
          {confirming ? 'Po, fshiji përgjithmonë dhe dil' : 'Fshiji ndryshimet dhe dil'}
        </button>
        <button onClick={onClose} disabled={busy} className="w-full py-2 text-sm font-semibold text-slate-500 cursor-pointer">Anulo</button>
      </div>
    </Modal>
  );
}
