// Navigimi brenda aplikacionit me historikun e shfletuesit: butoni "prapa" i telefonit kthen te ekrani i mëparshëm.
import { useSyncExternalStore, useEffect, useRef } from 'react';

const SCREENS = ['home', 'expenses', 'settings', 'addExpense', 'budgets', 'recurring', 'notifications', 'reports', 'history', 'sync'];
const HOME = { screen: 'home', depth: 0, key: 'home' };
// Parametrat (p.sh. shpenzimi që ndryshohet) mbahen vetëm në memorie: history.state ruhet në disk nga shfletuesi
const params = new Map();

const initialRoute = () => {
  if (typeof window === 'undefined') return HOME;
  const saved = window.history.state?.route;
  if (saved && SCREENS.includes(saved.screen) && saved.screen !== 'addExpense') return saved;
  const asked = new URLSearchParams(window.location.search).get('screen');
  return SCREENS.includes(asked) && asked !== 'addExpense' ? { screen: asked, depth: 0, key: asked } : HOME;
};

let route = initialRoute();
let guard = null; // { onBlocked } kur një formular ka ndryshime të paruajtura
const overlays = [];
const listeners = new Set();
const emit = () => listeners.forEach((f) => f());
const subscribe = (f) => {
  listeners.add(f);
  return () => listeners.delete(f);
};
const write = (method, next) => window.history[method]({ route: next }, '', window.location.pathname);

export const navigate = (screen, data) => {
  if (!SCREENS.includes(screen) || (screen === route.screen && data === undefined)) return;
  if (guard && screen !== route.screen) {
    guard.onBlocked();
    return;
  }
  const next = { screen, depth: route.depth + 1, key: `${screen}-${Date.now()}-${route.depth}` };
  if (data !== undefined) params.set(next.key, data);
  // Ndërrimi mes tab-eve kryesore nuk e mbush historikun me dhjetëra hapa
  const replace = ['home', 'settings'].includes(screen) && route.depth > 0;
  if (replace) next.depth = route.depth;
  write(replace ? 'replaceState' : 'pushState', next);
  route = next;
  emit();
};

export const goBack = () => {
  guard = null;
  if (route.depth > 0) window.history.back();
  else {
    route = HOME;
    write('replaceState', HOME);
    emit();
  }
};

export const resetRoute = () => {
  guard = null;
  params.clear();
  route = HOME;
  if (window.history.state?.route) write('replaceState', HOME);
  emit();
};

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', (e) => {
    if (overlays.length > 0) {
      write('pushState', route);
      overlays.at(-1)();
      return;
    }
    if (guard) {
      write('pushState', route);
      guard.onBlocked();
      return;
    }
    const next = e.state?.route || HOME;
    route = next.screen === 'addExpense' && !params.has(next.key) ? { ...next, screen: 'home' } : next;
    emit();
  });
}

export const useRoute = () => {
  const current = useSyncExternalStore(subscribe, () => route);
  return { screen: current.screen, data: params.get(current.key), key: current.key };
};

export const hasUnsavedForm = () => guard !== null;

/** Sa kohë `active`, butoni "prapa" thërret `onBlocked` në vend që ta mbyllë formularin. */
export const useLeaveGuard = (active, onBlocked) => {
  const latest = useRef(onBlocked);
  latest.current = onBlocked;
  useEffect(() => {
    if (!active) return undefined;
    const mine = { onBlocked: () => latest.current() };
    guard = mine;
    const onUnload = (e) => e.preventDefault();
    window.addEventListener('beforeunload', onUnload);
    return () => {
      if (guard === mine) guard = null;
      window.removeEventListener('beforeunload', onUnload);
    };
  }, [active]);
};

/** Një modal i hapur mbyllet me butonin "prapa". */
export const pushOverlay = (close) => {
  overlays.push(close);
  return () => {
    const i = overlays.lastIndexOf(close);
    if (i >= 0) overlays.splice(i, 1);
  };
};
