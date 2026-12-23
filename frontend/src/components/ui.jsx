import React from 'react';
import { AlertTriangle, ChevronLeft, CloudOff } from 'lucide-react';
import { formatDateSq } from '../utils/balances';

// Pjesët e vogla të përbashkëta të ekraneve (të njëjtat stile si pjesa tjetër e aplikacionit)
export const FIELD = 'w-full bg-slate-50 border border-slate-200 focus:bg-white focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 rounded-2xl px-4 py-3 text-base text-slate-900 placeholder-slate-400 outline-none';
export const PRIMARY = 'py-3.5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer active:scale-[0.98] transition-all';
export const SECONDARY = 'py-3 rounded-2xl border border-slate-200 bg-white hover:bg-slate-100 text-sm font-bold text-slate-700 flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer';
export const CARD = 'bg-white rounded-3xl border border-slate-100 shadow-sm';

export const ScreenHeader = ({ title, onBack, children }) => (
  <div className="mb-4">
    <button onClick={onBack} className="mb-1 -ml-1 min-h-[40px] inline-flex items-center text-sm font-semibold text-slate-600 hover:text-indigo-600 cursor-pointer">
      <ChevronLeft className="w-4 h-4" /> Kthehu
    </button>
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <h2 className="text-2xl font-extrabold tracking-tight text-slate-900">{title}</h2>
      {children}
    </div>
  </div>
);

export const Switch = ({ on }) => (
  <span aria-hidden="true" className={`w-11 h-6 rounded-full p-0.5 shrink-0 transition-colors ${on ? 'bg-indigo-600' : 'bg-slate-300'}`}>
    <span className={`block w-5 h-5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-5' : ''}`} />
  </span>
);

export const ToggleRow = ({ label, hint, on, onChange, disabled, Icon }) => (
  <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)} className="w-full px-4 py-3.5 text-left text-sm font-medium text-slate-800 flex items-center justify-between cursor-pointer disabled:opacity-60">
    <span className="flex items-center space-x-3 min-w-0 mr-3">
      {Icon && <Icon className="w-5 h-5 text-slate-500 shrink-0" />}
      <span className="min-w-0">
        <span className="block">{label}</span>
        {hint && <span className="block text-xs font-normal text-slate-500">{hint}</span>}
      </span>
    </span>
    <Switch on={on} />
  </button>
);

export const Segmented = ({ options, value, onChange, label }) => (
  <div role="group" aria-label={label} className="flex p-1 bg-slate-100 rounded-2xl gap-1">
    {options.map((o) => (
      <button key={o.id} type="button" aria-pressed={value === o.id} onClick={() => onChange(o.id)} className={`flex-1 min-w-0 py-2 px-1 rounded-xl text-sm font-semibold truncate cursor-pointer ${value === o.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}>
        {o.label}
      </button>
    ))}
  </div>
);

export const Notice = ({ tone = 'amber', title, children }) => {
  const tones = { amber: 'bg-amber-50 border-amber-200 text-amber-900', rose: 'bg-rose-50 border-rose-200 text-rose-700' };
  return (
    <div role="alert" className={`p-3.5 mb-4 border rounded-2xl flex items-start space-x-2.5 text-sm ${tones[tone]}`}>
      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
      <div className="min-w-0">
        {title && <p className="font-semibold">{title}</p>}
        <div className="text-xs leading-relaxed mt-0.5">{children}</div>
      </div>
    </div>
  );
};

export const SavedAtNote = ({ savedAt }) =>
  savedAt ? (
    <p className="mb-3 text-xs font-semibold text-slate-500 flex items-center gap-1.5">
      <CloudOff className="w-3.5 h-3.5" /> Të dhëna të ruajtura më {formatDateSq(new Date(savedAt), { year: false })}, ora {new Date(savedAt).toTimeString().slice(0, 5)}
    </p>
  ) : null;

export const Empty = ({ Icon, title, children }) => (
  <div className={`py-10 px-6 text-center ${CARD}`}>
    <div className="w-12 h-12 bg-slate-100 rounded-full flex items-center justify-center mx-auto mb-3 text-slate-500">
      <Icon className="w-6 h-6" />
    </div>
    <p className="text-base font-semibold text-slate-800">{title}</p>
    {children && <p className="text-sm text-slate-500 mt-1">{children}</p>}
  </div>
);

export const Skeleton = () => (
  <div className="space-y-4 animate-pulse" aria-label="Duke ngarkuar">
    <div className="h-40 bg-white rounded-3xl border border-slate-100" />
    <div className="h-28 bg-white rounded-3xl border border-slate-100" />
    <div className="h-16 bg-white rounded-2xl border border-slate-100" />
  </div>
);

export const Spinner = ({ className = 'w-5 h-5' }) => <span className={`${className} inline-block border-2 border-current border-t-transparent rounded-full animate-spin`} aria-label="Duke punuar" />;
