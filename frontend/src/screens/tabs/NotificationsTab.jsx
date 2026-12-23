import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Bell, Settings2, CheckCheck } from 'lucide-react';
import { ScreenHeader, Segmented, Notice, SavedAtNote, Skeleton, Empty, ToggleRow, FIELD, SECONDARY, CARD } from '../../components/ui';
import { useRemote } from '../../hooks/useRemote';
import { notificationApi } from '../../api/notificationApi';
import { pushOverlay } from '../../services/router';
import { emitDataChanged } from '../../services/workspace';
import { dayLabel } from '../../utils/balances';

const CATEGORIES = [
  ['expense_created', 'Shpenzim i ri'], ['expense_updated', 'Shpenzim i ndryshuar'], ['expense_deleted', 'Shpenzim i fshirë'], ['expense_restored', 'Shpenzim i rikthyer'],
  ['settlement', 'Pagesa'], ['member_joined', 'Anëtarë të rinj'], ['debt_reminder', 'Borxhe të hapura'], ['payment_upcoming', 'Pagesa që afrohen (edhe qiraja)'],
  ['payment_overdue', 'Pagesa të vonuara'], ['recurring', 'Shpenzime të rregullta'], ['budget_warning', 'Buxheti po mbaron'], ['budget_exceeded', 'Buxheti u tejkalua'],
  ['weekly_summary', 'Përmbledhja javore'], ['monthly_summary', 'Përmbledhja mujore']
];
const DAYS = ['Hën', 'Mar', 'Mër', 'Enj', 'Pre', 'Sht', 'Die'];
const time = (t) => (t || '').slice(0, 5);

function Preferences({ showToast }) {
  const [p, setP] = useState(null);
  const [error, setError] = useState(null);
  const line = useRef(Promise.resolve());
  useEffect(() => {
    let active = true;
    notificationApi.getPreferences().then((x) => active && setP(x)).catch((e) => active && setError(e.message));
    return () => {
      active = false;
    };
  }, []);
  if (error) return <Notice>{error}</Notice>;
  if (!p) return <Skeleton />;

  // Ruajtjet dërgohen me radhë; serverit i shkon vetëm ajo që ndryshoi. Pas një dështimi tregohet gjendja e vërtetë.
  const save = (patch) => {
    const merge = (x) => ({
      ...x, ...patch,
      push_categories: { ...x.push_categories, ...patch.push_categories },
      in_app_categories: { ...x.in_app_categories, ...patch.in_app_categories }
    });
    setP(merge);
    line.current = line.current.then(() => notificationApi.savePreferences(patch)).catch(async (err) => {
      showToast(err.message, 'error');
      await notificationApi.getPreferences().then(setP, () => {});
    });
  };
  const quiet = p.quiet_start !== null;
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const Tick = ({ kind, id, fallback }) => {
    const on = p[kind][id] ?? fallback;
    const label = `${CATEGORIES.find(([c]) => c === id)[1]}, ${kind === 'push_categories' ? 'push' : 'në aplikacion'}`;
    return <input type="checkbox" className="w-5 h-5 accent-[#0e7490] cursor-pointer" checked={on} aria-label={label} onChange={(e) => save({ [kind]: { [id]: e.target.checked } })} />;
  };

  return (
    <div className="space-y-4">
      <div className={`${CARD} p-4`}>
        <div className="grid grid-cols-[1fr_4.5rem_3rem] gap-y-3 items-center text-sm">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Kategoria</span>
          <span className="text-xs font-semibold text-slate-500 text-center">Aplikacion</span>
          <span className="text-xs font-semibold text-slate-500 text-center">Push</span>
          {CATEGORIES.map(([id, label]) => (
            <React.Fragment key={id}>
              <span className="text-slate-800 font-medium">{label}</span>
              <span className="text-center"><Tick kind="in_app_categories" id={id} fallback /></span>
              <span className="text-center"><Tick kind="push_categories" id={id} fallback={p.push_defaults[id]} /></span>
            </React.Fragment>
          ))}
        </div>
      </div>

      <div className={`${CARD} p-4 space-y-4`}>
        <div>
          <p className="text-sm font-semibold text-slate-700 mb-1.5">Sa shpesh vijnë push-et</p>
          <Segmented label="Shpeshtësia" value={p.push_frequency} onChange={(push_frequency) => save({ push_frequency })} options={[{ id: 'instant', label: 'Menjëherë' }, { id: 'daily', label: 'Një herë në ditë' }]} />
        </div>
        <label className="block text-sm font-semibold text-slate-700">Ora e kujtesave
          <input type="time" value={time(p.reminder_time)} onChange={(e) => e.target.value && save({ reminder_time: e.target.value })} className={`${FIELD} mt-1`} />
        </label>
        <div>
          <p className="text-sm font-semibold text-slate-700 mb-1.5">Ditët e kujtesave</p>
          <div className="grid grid-cols-7 gap-1">
            {DAYS.map((d, i) => {
              const on = p.reminder_days.includes(i + 1);
              const next = on ? p.reminder_days.filter((x) => x !== i + 1) : [...p.reminder_days, i + 1].sort();
              return <button key={d} type="button" aria-pressed={on} disabled={on && next.length === 0} onClick={() => save({ reminder_days: next })} className={`py-2 rounded-xl text-xs font-semibold cursor-pointer ${on ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600'}`}>{d}</button>;
            })}
          </div>
        </div>
        <label className="block text-sm font-semibold text-slate-700">Zona kohore
          <select value={p.timezone} onChange={(e) => save({ timezone: e.target.value })} className={`${FIELD} mt-1`}>
            {[...new Set([p.timezone, zone, 'Europe/Belgrade', 'Europe/Tirane', 'Europe/Skopje', 'Europe/Zurich', 'Europe/Berlin'])].map((z) => <option key={z} value={z}>{z.split('/').pop().replace('_', ' ')}</option>)}
          </select>
        </label>
      </div>

      <div className={`${CARD} divide-y divide-slate-100`}>
        <ToggleRow label="Orët e qeta" hint="Push-et presin deri në mëngjes" on={quiet} onChange={(on) => save(on ? { quiet_start: '22:00', quiet_end: '08:00' } : { quiet_start: null, quiet_end: null })} />
        {quiet && (
          <div className="grid grid-cols-2 gap-3 p-4">
            <label className="text-xs font-semibold text-slate-600">Nga<input type="time" value={time(p.quiet_start)} onChange={(e) => e.target.value && save({ quiet_start: e.target.value })} className={`${FIELD} mt-1`} /></label>
            <label className="text-xs font-semibold text-slate-600">Deri<input type="time" value={time(p.quiet_end)} onChange={(e) => e.target.value && save({ quiet_end: e.target.value })} className={`${FIELD} mt-1`} /></label>
          </div>
        )}
        <ToggleRow label="Trego detajet në push" hint="Shumat dhe emrat shihen edhe në ekranin e kyçur" on={p.push_details} onChange={(push_details) => save({ push_details })} />
      </div>
    </div>
  );
}

export default function NotificationsTab({ onBack, onNavigate, showToast }) {
  const [settings, setSettings] = useState(false);
  const { data, error, savedAt, loading, reload } = useRemote('notifications', () => notificationApi.list());
  const closeSettings = useCallback(() => {
    setSettings(false);
    reload();
  }, [reload]);
  // Butoni "prapa" i telefonit kthen nga preferencat te lista
  useEffect(() => (settings ? pushOverlay(closeSettings) : undefined), [settings, closeSettings]);
  const [older, setOlder] = useState([]);
  const [end, setEnd] = useState(false);
  const items = [...(data?.items || []), ...older.filter((o) => !data?.items.some((i) => i.id === o.id))];

  const mark = useCallback(
    async (ids) => {
      try {
        await notificationApi.markRead(ids);
        const now = new Date().toISOString();
        setOlder((list) => list.map((n) => (!ids || ids.includes(n.id) ? { ...n, read_at: n.read_at || now } : n)));
        emitDataChanged();
      } catch (err) {
        showToast(err.message, 'error');
      }
    },
    [showToast]
  );
  const open = (n) => {
    if (!n.read_at) mark([n.id]);
    if (n.link !== 'notifications') onNavigate(n.link);
  };
  const loadOlder = async () => {
    try {
      const page = await notificationApi.list(items.at(-1).id);
      setOlder((list) => [...list, ...page.items]);
      if (page.items.length < 30) setEnd(true);
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  return (
    <>
      <ScreenHeader title={settings ? 'Preferencat' : 'Njoftimet'} onBack={settings ? closeSettings : onBack}>
        {!settings && (
          <div className="flex gap-1">
            {data?.unread > 0 && <button onClick={() => mark(null)} className="h-11 px-3 rounded-full text-sm font-semibold text-indigo-600 inline-flex items-center gap-1 cursor-pointer"><CheckCheck className="w-4 h-4" /> Lexo të gjitha</button>}
            <button onClick={() => setSettings(true)} aria-label="Preferencat e njoftimeve" className="w-11 h-11 rounded-full border border-slate-200 flex items-center justify-center text-slate-700 cursor-pointer"><Settings2 className="w-5 h-5" /></button>
          </div>
        )}
      </ScreenHeader>
      {settings ? <Preferences showToast={showToast} /> : (
        <>
          {error && <Notice>{error}</Notice>}
          <SavedAtNote savedAt={savedAt} />
          {loading ? <Skeleton /> : items.length ? (
            <ul className={`${CARD} divide-y divide-slate-100 overflow-hidden`}>
              {items.map((n) => {
                const at = new Date(n.created_at);
                return (
                  <li key={n.id}>
                    <button onClick={() => open(n)} data-testid="notification" className={`w-full text-left px-4 py-3.5 flex gap-3 cursor-pointer ${n.read_at ? '' : 'bg-indigo-50/60'}`}>
                      <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${n.read_at ? 'bg-slate-200' : 'bg-orange-500'}`} aria-label={n.read_at ? 'E lexuar' : 'E palexuar'} />
                      <span className="min-w-0">
                        <span className={`block text-sm text-slate-900 ${n.read_at ? '' : 'font-semibold'}`}>{n.detail}</span>
                        <span className="block text-xs text-slate-500 mt-0.5">{dayLabel(at)}, {at.toTimeString().slice(0, 5)}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            !error && <Empty Icon={Bell} title="Asnjë njoftim">Këtu shfaqen shpenzimet e reja, pagesat dhe kujtesat.</Empty>
          )}
          {items.length >= 30 && !end && <button onClick={loadOlder} className={`w-full mt-3 ${SECONDARY}`}>Shfaq më të vjetra</button>}
        </>
      )}
    </>
  );
}
