import React, { useState, useEffect, useCallback, useRef } from 'react';
import DashboardScreen from './screens/DashboardScreen';
import LoginScreen from './screens/LoginScreen';
import RegisterScreen from './screens/RegisterScreen';
import HouseholdSetupScreen from './screens/HouseholdSetupScreen';
import ForgotPasswordScreen from './screens/ForgotPasswordScreen';
import ResetPasswordScreen from './screens/ResetPasswordScreen';
import { authApi } from './api/authApi';
import { householdApi } from './api/householdApi';
import { pushApi } from './api/pushApi';
import LogoutDialog from './components/LogoutDialog';
import UpdateBanner from './components/UpdateBanner';
import { isSupabaseConfigured, supabaseConfigError } from './lib/supabaseClient';
import { openWorkspace, closeWorkspace, clearWorkspace, forgetHousehold, loadWithSnapshot, getWorkspace, syncNow } from './services/workspace';
import { resetHouseholdData } from './services/householdData';
import { resetRoute, navigate } from './services/router';
import { installMonitor, monitor } from './lib/monitor';
import { sendClientEvents } from './api/operationsApi';

installMonitor(sendClientEvents);

const FullScreenSpinner = ({ text }) => (
  <div className="my-auto text-center">
    <div className="inline-block w-8 h-8 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin"></div>
    <p className="text-xs text-slate-500 mt-2 font-medium">{text}</p>
  </div>
);

const ConfigMissing = () => (
  <div className="w-full max-w-md my-auto bg-white rounded-3xl p-7 shadow-xl border border-amber-200 text-sm text-slate-700 space-y-3">
    <h1 className="text-lg font-black text-slate-800">Mungon konfigurimi i Supabase</h1>
    {supabaseConfigError && (
      <p className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 text-xs font-semibold">
        {supabaseConfigError}
      </p>
    )}
    <p>
      Vendosni <code className="bg-slate-100 px-1 rounded">VITE_SUPABASE_URL</code> dhe{' '}
      <code className="bg-slate-100 px-1 rounded">VITE_SUPABASE_ANON_KEY</code> te{' '}
      <code className="bg-slate-100 px-1 rounded">frontend/.env.local</code> (lokalisht) ose te Environment Variables në Vercel,
      pastaj rinisni aplikacionin. Në Vercel, pas ndryshimit duhet bërë <strong>Redeploy</strong>.
    </p>
    <p className="text-xs text-slate-500">Udhëzimet e plota gjenden te supabase/README.md.</p>
  </div>
);

export default function App() {
  const [session, setSession] = useState(undefined); // undefined = ende duke u kontrolluar
  const [profile, setProfile] = useState(undefined);
  const [profileError, setProfileError] = useState(null);
  const [authView, setAuthView] = useState('login');
  const [registrationNotice, setRegistrationNotice] = useState(null);
  const [logout, setLogout] = useState(null); // null | { count, busy }
  const loggingOut = useRef(false);
  // true kur përdoruesi ka hapur lidhjen e rivendosjes së fjalëkalimit nga email-i
  const [passwordRecovery, setPasswordRecovery] = useState(false);
  const [lastEmail, setLastEmail] = useState('');

  // Sesioni i Supabase: rikthehet automatikisht pas rifreskimit të faqes
  useEffect(() => {
    if (!isSupabaseConfigured) return undefined;
    authApi.getSession().then(setSession).catch(() => setSession(null));
    return authApi.onAuthChange((nextSession, event) => {
      setSession(nextSession);
      if (event === 'PASSWORD_RECOVERY') setPasswordRecovery(true);
      if (event === 'SIGNED_OUT' && !loggingOut.current) monitor.report('auth', 'session ended');
    });
  }, []);

  // Klikimi i një njoftimi push kur aplikacioni është i hapur
  useEffect(() => {
    const onMessage = (e) => e.data?.type === 'OPEN' && e.data.screen && navigate(e.data.screen);
    navigator.serviceWorker?.addEventListener('message', onMessage);
    return () => navigator.serviceWorker?.removeEventListener('message', onMessage);
  }, []);

  const userId = session?.user?.id;

  const loadProfile = useCallback(async () => {
    try {
      setProfileError(null);
      const { data } = await loadWithSnapshot('@profile', householdApi.getMyProfile);
      if (data?.household && data.id === getWorkspace().userId) openWorkspace(data.id, data.household.id);
      setProfile(data);
    } catch (err) {
      setProfileError(err.message);
      setProfile(null);
    }
  }, []);

  useEffect(() => {
    setProfile(undefined);
    resetHouseholdData();
    if (userId) {
      openWorkspace(userId);
      loadProfile();
      // Nëse ky përdorues i ka aktivizuar njoftimet më parë në këtë pajisje, rilidh subskriptimin
      pushApi.sync(userId).catch(() => {});
    } else if (session === null) {
      // Sesioni mbaroi: të dhënat hiqen nga memoria; ndryshimet e padërguara mbeten të enkriptuara për pronarin e tyre
      closeWorkspace();
      resetRoute();
    }
  }, [userId, loadProfile]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleRegisterSuccess = ({ email, message }) => {
    setRegistrationNotice({ email, message });
    setAuthView('login');
  };

  const finishLogout = async (keepPending) => {
    loggingOut.current = true;
    setLogout((l) => ({ ...l, busy: true }));
    // Pajisja nuk merr më njoftime për llogarinë që del (duhet sesioni, ndaj para daljes); nuk e vonon daljen pa internet
    if (getWorkspace().online) await Promise.race([pushApi.detachDevice().catch(() => {}), new Promise((r) => setTimeout(r, 4000))]);
    await clearWorkspace({ keepPending });
    await authApi.logout();
    resetHouseholdData();
    resetRoute();
    setSession(null);
    loggingOut.current = false;
    setLogout(null);
    setRegistrationNotice(null);
    setAuthView('login');
  };
  const pendingCount = () => getWorkspace().ops.filter((o) => o.status !== 'synced').length;
  const handleLogout = () => {
    const count = pendingCount();
    if (count > 0) setLogout({ count, busy: false });
    else finishLogout(false);
  };
  const syncThenLogout = async () => {
    setLogout((l) => ({ ...l, busy: true }));
    await syncNow({ force: true });
    const count = pendingCount();
    if (count > 0) setLogout({ count, busy: false });
    else await finishLogout(false);
  };

  const handleLeftHousehold = async () => {
    await forgetHousehold();
    resetHouseholdData();
    resetRoute();
    await loadProfile();
  };

  const renderContent = () => {
    if (!isSupabaseConfigured) return <ConfigMissing />;
    if (session === undefined) return <FullScreenSpinner text="Duke kontrolluar sesionin..." />;

    if (passwordRecovery && session) {
      return (
        <ResetPasswordScreen
          onDone={() => {
            setPasswordRecovery(false);
            // Heq tokenat e lidhjes nga adresa e faqes
            window.history.replaceState(null, '', window.location.pathname);
          }}
        />
      );
    }

    if (!session) {
      if (authView === 'forgot') {
        return (
          <ForgotPasswordScreen
            initialEmail={lastEmail}
            onBack={() => setAuthView('login')}
          />
        );
      }
      return authView === 'login' ? (
        <LoginScreen
          onLoginSuccess={() => setRegistrationNotice(null)}
          onNavigateToRegister={() => {
            setRegistrationNotice(null);
            setAuthView('register');
          }}
          onForgotPassword={(email) => {
            setLastEmail(email || '');
            setRegistrationNotice(null);
            setAuthView('forgot');
          }}
          initialEmail={registrationNotice?.email || lastEmail}
          successMessage={registrationNotice?.message || null}
        />
      ) : (
        <RegisterScreen
          onRegisterSuccess={handleRegisterSuccess}
          onNavigateToLogin={() => {
            setRegistrationNotice(null);
            setAuthView('login');
          }}
        />
      );
    }

    if (profile === undefined) return <FullScreenSpinner text="Duke ngarkuar profilin..." />;

    if (!profile || !profile.household) {
      return (
        <HouseholdSetupScreen
          userName={profile?.name || session.user.email}
          error={profileError}
          onDone={loadProfile}
          onLogout={handleLogout}
        />
      );
    }

    return (
      // Lartësi fikse (jo min-h): lëviz vetëm përmbajtja brenda, kështu shiriti i poshtëm mbetet gjithmonë në
      // fund të ekranit. Në telefon app-i zë gjithë ekranin; në kompjuter shfaqet si "telefon" në mes.
      <div className="fixed inset-0 sm:inset-auto w-full sm:max-w-md bg-white sm:rounded-3xl shadow-xl sm:border sm:border-slate-200/80 overflow-hidden flex flex-col h-[100dvh] sm:h-[min(850px,calc(100dvh-3rem))] sm:relative sm:my-auto">
        <main className="flex-1 flex flex-col min-h-0">
          <DashboardScreen user={profile} household={profile.household} onLogout={handleLogout} onLeftHousehold={handleLeftHousehold} onProfileChanged={loadProfile} />
        </main>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-slate-50 sm:bg-slate-100/80 flex flex-col justify-center items-center p-4 sm:p-6 text-slate-900 antialiased selection:bg-indigo-500 selection:text-white">
      {renderContent()}
      {logout && (
        <LogoutDialog {...logout} online={getWorkspace().online} onSync={syncThenLogout} onKeep={() => finishLogout(true)} onDiscard={() => finishLogout(false)} onClose={() => setLogout(null)} />
      )}
      <UpdateBanner />
    </div>
  );
}
