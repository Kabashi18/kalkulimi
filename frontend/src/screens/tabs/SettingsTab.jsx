import React, { useState, useEffect, useRef } from 'react';
import { LogOut, DoorOpen, Moon, Bell, Camera, ChevronRight, History, RefreshCw, Inbox, KeyRound } from 'lucide-react';
import Avatar from '../../components/Avatar';
import ConfirmDialog from '../../components/ConfirmDialog';
import InvitePanel from '../../components/InvitePanel';
import { ToggleRow, FIELD } from '../../components/ui';
import { householdApi } from '../../api/householdApi';
import { profileApi } from '../../api/profileApi';
import { pushApi } from '../../api/pushApi';
import { isDarkTheme, setDarkTheme } from '../../lib/theme';
import { RELEASE } from '../../lib/monitor';
import { formatEuro } from '../../utils/balances';
import { useWorkspace, emitDataChanged } from '../../services/workspace';

const Heading = ({ children }) => <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2 px-1">{children}</h3>;

const LinkRow = ({ Icon, label, hint, onClick }) => (
  <button onClick={onClick} className="w-full px-4 py-3.5 text-left text-sm font-medium text-slate-800 flex items-center cursor-pointer">
    <Icon className="w-5 h-5 text-slate-500 mr-3 shrink-0" />
    <span className="flex-1 min-w-0">
      <span className="block">{label}</span>
      {hint && <span className="block text-xs font-normal text-slate-500">{hint}</span>}
    </span>
    <ChevronRight className="w-4 h-4 text-slate-400" />
  </button>
);

// Zona kohore dhe ruajtja e koshit vlejnë për gjithë banesën
function HouseholdPreferences({ household, showToast }) {
  const [prefs, setPrefs] = useState(null);
  useEffect(() => {
    let active = true;
    householdApi.getPreferences(household.id).then((p) => active && setPrefs(p)).catch(() => {});
    return () => {
      active = false;
    };
  }, [household.id]);
  if (!prefs) return null;

  const save = async (patch, column) => {
    const previous = prefs;
    setPrefs({ ...prefs, ...column });
    try {
      await householdApi.setPreferences(patch);
      showToast('Cilësimet e banesës u ruajtën.');
    } catch (err) {
      setPrefs(previous);
      showToast(err.message, 'error');
    }
  };
  const zones = [...new Set([prefs.timezone, 'Europe/Belgrade', 'Europe/Tirane', 'Europe/Skopje', Intl.DateTimeFormat().resolvedOptions().timeZone].filter(Boolean))];
  return (
    <div className="grid grid-cols-2 gap-3 mt-4 pt-4 border-t border-slate-100">
      <label className="text-xs font-semibold text-slate-600">
        Zona kohore
        <select value={prefs.timezone} onChange={(e) => save({ timezone: e.target.value }, { timezone: e.target.value })} className={`${FIELD} mt-1 !px-2 !text-sm`}>
          {zones.map((z) => <option key={z} value={z}>{z.split('/').pop().replace('_', ' ')}</option>)}
        </select>
      </label>
      <label className="text-xs font-semibold text-slate-600">
        Koshi ruhet
        <select value={prefs.trash_retention_days} onChange={(e) => save({ trashRetentionDays: Number(e.target.value) }, { trash_retention_days: Number(e.target.value) })} className={`${FIELD} mt-1 !px-2 !text-sm`}>
          {[...new Set([7, 30, 90, 180, 365, prefs.trash_retention_days])].sort((a, b) => a - b).map((d) => <option key={d} value={d}>{d} ditë</option>)}
        </select>
      </label>
    </div>
  );
}

// CILËSIMET: profili, preferencat, banesa me ftesën dhe anëtarët, dalja
export default function SettingsTab({ user, household, data, avatarOf, currentUserId, onNavigate, onLogout, onLeftHousehold, onProfileChanged, showToast }) {
  const { members, balance } = data;
  const { mode, ops } = useWorkspace();
  const v2 = mode === 'v2';
  const avatarUrl = user?.avatar_url || avatarOf[currentUserId] || null;
  const [dark, setDark] = useState(isDarkTheme);
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const avatarInput = useRef(null);
  const [dialog, setDialog] = useState(null); // null | 'debts' | 'pending' | 'leave' | 'rotate'
  const [busy, setBusy] = useState(false);
  const debts = balance?.breakdown || [];

  useEffect(() => {
    let active = true;
    pushApi.isEnabled(currentUserId).catch(() => false).then((on) => active && setPushEnabled(on));
    return () => {
      active = false;
    };
  }, [currentUserId]);

  const togglePush = async () => {
    setPushBusy(true);
    try {
      if (pushEnabled) await pushApi.disable();
      else await pushApi.enable(currentUserId);
      setPushEnabled(!pushEnabled);
      showToast(pushEnabled ? 'Njoftimet push u çaktivizuan në këtë pajisje.' : 'Njoftimet push u aktivizuan!');
    } catch (err) {
      showToast(err?.message || 'Dështoi ndryshimi i njoftimeve.', 'error');
    } finally {
      setPushBusy(false);
    }
  };

  const updateAvatar = async (action, success, failure) => {
    setAvatarBusy(true);
    try {
      await action();
      showToast(success);
      onProfileChanged();
      emitDataChanged();
    } catch (err) {
      showToast(err?.message || failure, 'error');
    } finally {
      setAvatarBusy(false);
    }
  };
  const pickAvatar = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) updateAvatar(() => profileApi.uploadAvatar(currentUserId, file), 'Fotoja e profilit u përditësua!', 'Dështoi ngarkimi i fotos.');
  };

  const run = async (action) => {
    setBusy(true);
    try {
      await action();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setBusy(false);
      setDialog(null);
    }
  };
  // Kontroll i shpejtë në UI; databaza e zbaton rregullin gjithsesi (leave_household)
  const askLeave = () => setDialog(ops.some((o) => o.status !== 'synced') ? 'pending' : debts.length > 0 ? 'debts' : 'leave');
  const closeDialog = () => setDialog(null);

  return (
    <>
      <h2 className="text-2xl font-extrabold tracking-tight text-slate-900 mb-4">Cilësimet</h2>

      <div className="p-4 rounded-2xl bg-white border border-slate-100 shadow-sm mb-4 flex items-center">
        {/* Prekja e fotos hap zgjedhjen e saj (në celular: kamera ose galeria) */}
        <button type="button" onClick={() => avatarInput.current?.click()} disabled={avatarBusy} className="relative mr-4 shrink-0 rounded-full cursor-pointer disabled:opacity-60" aria-label="Ndrysho foton e profilit">
          <Avatar name={user.name} url={avatarUrl} className="w-16 h-16 text-xl font-black" tone="bg-indigo-100 text-indigo-700" />
          <span className="absolute -bottom-0.5 -right-0.5 w-7 h-7 rounded-full bg-orange-500 text-white ring-2 ring-white flex items-center justify-center">
            {avatarBusy ? <span className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" /> : <Camera className="w-3.5 h-3.5" />}
          </span>
        </button>
        <input ref={avatarInput} type="file" accept="image/*" className="hidden" onChange={pickAvatar} />
        <div className="min-w-0">
          <p className="text-base font-bold text-slate-900 truncate">{user.name}</p>
          <p className="text-sm text-slate-500 truncate">{user.email}</p>
          <div className="flex items-center space-x-3 mt-1">
            <button type="button" onClick={() => avatarInput.current?.click()} disabled={avatarBusy} className="text-sm font-semibold text-indigo-600 hover:text-indigo-700 disabled:opacity-50 cursor-pointer">
              {avatarUrl ? 'Ndrysho foton' : 'Shto foto'}
            </button>
            {avatarUrl && (
              <button type="button" onClick={() => updateAvatar(() => profileApi.removeAvatar(currentUserId), 'Fotoja e profilit u hoq.', 'Dështoi heqja e fotos.')} disabled={avatarBusy} className="text-sm font-semibold text-rose-600 hover:text-rose-700 disabled:opacity-50 cursor-pointer">
                Hiq
              </button>
            )}
          </div>
        </div>
      </div>

      <Heading>Preferencat</Heading>
      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm divide-y divide-slate-100 mb-6">
        <ToggleRow label="Tema e errët" Icon={Moon} on={dark} onChange={(on) => (setDarkTheme(on), setDark(on))} />
        {pushApi.isConfigured() && (
          <ToggleRow label="Njoftimet push" hint="Shpenzime të reja, pagesa dhe kujtesa në këtë pajisje" Icon={Bell} on={pushEnabled} disabled={pushBusy} onChange={togglePush} />
        )}
        {v2 && <LinkRow Icon={Inbox} label="Qendra e njoftimeve" hint="Kategoritë, orët e qeta dhe kujtesat" onClick={() => onNavigate('notifications')} />}
        {v2 && <LinkRow Icon={History} label="Historiku dhe koshi" hint="Kush ndryshoi çfarë; rikthe shpenzimet e fshira" onClick={() => onNavigate('history')} />}
        {v2 && <LinkRow Icon={RefreshCw} label="Sinkronizimi" hint="Ndryshimet e ruajtura në këtë pajisje" onClick={() => onNavigate('sync')} />}
      </div>

      <Heading>Banesa</Heading>
      <div className="p-5 rounded-2xl bg-white border border-slate-100 shadow-sm mb-4">
        <h2 className="text-xl font-bold text-slate-900 mb-1 break-words">{household.name}</h2>
        <p className="text-sm text-slate-500 mb-3">Ftoji shokët: ata regjistrohen dhe shkruajnë këtë kod.</p>
        <InvitePanel household={household} showToast={showToast} />
        {v2 && (
          <button onClick={() => setDialog('rotate')} className="mt-3 text-sm font-semibold text-indigo-600 inline-flex items-center gap-1.5 cursor-pointer">
            <KeyRound className="w-4 h-4" /> Krijo një kod të ri
          </button>
        )}
        {v2 && <HouseholdPreferences household={household} showToast={showToast} />}
      </div>

      <h2 className="text-base font-bold text-slate-900 mb-2.5">Anëtarët ({members.length})</h2>
      <ul className="bg-white rounded-2xl border border-slate-100 divide-y divide-slate-100 mb-6">
        {members.map((m) => {
          const debt = debts.find((d) => d.userId === m.id);
          return (
            <li key={m.id} className="flex items-center px-4 py-3">
              <div className="mr-3">
                <Avatar name={m.name} url={m.avatar_url} />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-slate-900 truncate">
                  {m.name} {m.id === currentUserId && <span className="font-normal text-slate-500">(ti)</span>}
                </p>
                <p className="text-xs text-slate-500 truncate">{m.email}</p>
              </div>
              {m.id !== currentUserId && (
                <span className={`text-sm font-semibold shrink-0 ml-2 ${!debt ? 'text-slate-500' : debt.type === 'user_owes' ? 'text-rose-600' : 'text-emerald-600'}`}>
                  {!debt ? 'të barazuar' : debt.type === 'user_owes' ? `i ke ${formatEuro(debt.amount)}` : `të ka ${formatEuro(debt.amount)}`}
                </span>
              )}
            </li>
          );
        })}
      </ul>

      <button onClick={askLeave} className="w-full py-3 rounded-2xl border border-slate-200 bg-white text-sm font-semibold text-rose-600 hover:bg-rose-50 inline-flex items-center justify-center space-x-2 cursor-pointer">
        <DoorOpen className="w-4 h-4" />
        <span>Largohu nga banesa</span>
      </button>
      <button onClick={onLogout} className="w-full mt-3 py-3 rounded-2xl border border-slate-200 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-100 inline-flex items-center justify-center space-x-2 cursor-pointer">
        <LogOut className="w-4 h-4" />
        <span>Dil nga llogaria</span>
      </button>
      <p className="text-center text-[11px] text-slate-500 mt-4">Versioni {RELEASE}</p>

      <ConfirmDialog isOpen={dialog === 'debts'} tone="warning" title="Ka borxhe të pashlyera" onClose={closeDialog}>
        <p className="mb-2">Nuk mund të largohesh nga banesa pa i larë më parë këto borxhe:</p>
        <ul className="text-left inline-block space-y-0.5 mb-2">
          {debts.map((d) => (
            <li key={d.userId} className={d.type === 'user_owes' ? 'text-rose-600 font-semibold' : 'text-emerald-600 font-semibold'}>
              {d.type === 'user_owes' ? `Ti i ke borxh ${d.name}: ${formatEuro(d.amount)}` : `${d.name} të ka borxh: ${formatEuro(d.amount)}`}
            </li>
          ))}
        </ul>
        <p>Përdor "Laje Borxhin" / "Shëno të marrë" te kartela e borxheve në Dashboard.</p>
      </ConfirmDialog>
      <ConfirmDialog isOpen={dialog === 'pending'} tone="warning" title="Ka ndryshime të padërguara" confirmLabel="Shiko" onConfirm={() => (closeDialog(), onNavigate('sync'))} onClose={closeDialog}>
        Prisni sinkronizimin ose hiqini ndryshimet para se të largohesh nga banesa.
      </ConfirmDialog>
      <ConfirmDialog isOpen={dialog === 'leave'} tone="leave" title="Largohu nga banesa?" confirmLabel="Largohu" loading={busy} onConfirm={() => run(async () => { await householdApi.leaveHousehold(); await onLeftHousehold(); })} onClose={closeDialog}>
        Do të largohesh nga <strong className="text-slate-800">"{household.name}"</strong>. Shpenzimet mbeten te banesa dhe mund të rikthehesh me kodin <strong className="text-slate-800">{household.code}</strong>.
      </ConfirmDialog>
      <ConfirmDialog isOpen={dialog === 'rotate'} tone="warning" title="Krijo një kod të ri?" confirmLabel="Krijo" loading={busy} onConfirm={() => run(async () => { await householdApi.regenerateCode(); showToast('Kodi i ftesës u ndërrua.'); onProfileChanged(); })} onClose={closeDialog}>
        Kodi aktual nuk do të funksionojë më. Anëtarët e tanishëm nuk preken.
      </ConfirmDialog>
    </>
  );
}
