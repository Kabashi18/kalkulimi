// ==============================================================================
// SERVICE WORKER-I DHE PËRDITËSIMI I APLIKACIONIT
// ==============================================================================
// Versioni i ri shkarkohet në sfond dhe pret. Përdoruesi vendos kur kalon te ai ("Përditëso tani"), ndaj një
// formular i hapur nuk humbet kurrë. Në hapjen e radhës faqja merret gjithsesi e freskët (shih src/sw.js).
import { useSyncExternalStore } from 'react';
import { RELEASE, monitor } from '../lib/monitor';

const CHECK_EVERY_MS = 60 * 60 * 1000;
let state = { ready: false };
let waiting = null;
let reloading = false;
const listeners = new Set();
const set = (next) => {
  state = next;
  listeners.forEach((f) => f());
};
export const useUpdate = () =>
  useSyncExternalStore(
    (f) => (listeners.add(f), () => listeners.delete(f)),
    () => state
  );

const versionOf = (worker) =>
  new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = (e) => resolve(e.data);
    setTimeout(() => resolve(null), 2000);
    worker.postMessage({ type: 'VERSION' }, [channel.port2]);
  });

const onWaiting = async (worker) => {
  if (!worker || !navigator.serviceWorker.controller) return;
  waiting = worker;
  // Faqja e hapur është tashmë ky version (u mor nga rrjeti): kalimi bëhet pa rifreskim dhe pa bezdisur
  if ((await versionOf(worker)) === RELEASE) worker.postMessage({ type: 'SKIP_WAITING' });
  else set({ ready: true });
};

export const applyUpdate = () => {
  reloading = true;
  waiting?.postMessage({ type: 'SKIP_WAITING' });
  setTimeout(() => window.location.reload(), 4000); // nëse shfletuesi nuk e njofton ndërrimin
};

export const registerServiceWorker = async () => {
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return;
  navigator.serviceWorker.addEventListener('controllerchange', () => reloading && window.location.reload());
  try {
    const registration = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
    onWaiting(registration.waiting);
    registration.addEventListener('updatefound', () => {
      const worker = registration.installing;
      let installed = false;
      worker?.addEventListener('statechange', () => {
        if (worker.state === 'installed') {
          installed = true;
          onWaiting(worker);
        }
        if (worker.state === 'redundant' && !installed) monitor.report('pwa', 'service worker install failed');
      });
    });
    const check = () => navigator.onLine && registration.update().catch(() => {});
    setInterval(check, CHECK_EVERY_MS);
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && check());
  } catch (err) {
    monitor.report('pwa', err);
  }
};
