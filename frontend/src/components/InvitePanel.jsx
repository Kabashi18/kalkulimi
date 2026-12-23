import React, { useState } from 'react';
import { Check, Copy, Share2 } from 'lucide-react';

export default function InvitePanel({ household, showToast }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(household.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      showToast(`Kodi: ${household.code}`);
    }
  };
  const share = async () => {
    const text = `Bashkohu me banesën "${household.name}" te Kalkulimi me kodin: ${household.code}\n${window.location.origin}`;
    if (!navigator.share) return copy();
    try {
      await navigator.share({ title: 'Ftesë për banesën', text });
    } catch {
      /* përdoruesi e anuloi ndarjen */
    }
  };

  return (
    <div className="flex items-center space-x-2">
      <div className="flex-1 min-w-0 bg-white border border-indigo-200 rounded-xl px-2 py-2.5 text-sm sm:text-base font-black tracking-wide text-indigo-700 text-center truncate">{household.code}</div>
      <button onClick={copy} className="w-11 h-11 shrink-0 rounded-xl bg-white border border-indigo-200 flex items-center justify-center text-indigo-600 hover:bg-indigo-50 cursor-pointer" title="Kopjo kodin" aria-label="Kopjo kodin">
        {copied ? <Check className="w-5 h-5" /> : <Copy className="w-5 h-5" />}
      </button>
      <button onClick={share} className="h-11 px-4 shrink-0 rounded-xl bg-indigo-600 text-white font-bold text-sm flex items-center space-x-1.5 hover:bg-indigo-700 cursor-pointer">
        <Share2 className="w-4 h-4" />
        <span>Dërgo</span>
      </button>
    </div>
  );
}
