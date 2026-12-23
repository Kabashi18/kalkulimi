// ==============================================================================
// DIAGNOSTIKIMI (opsional: VITE_MONITORING=true)
// ==============================================================================
// Dërgon vetëm gabime teknike: lloji, mesazhi i pastruar, versioni dhe ekrani. Kurrë emra, email-e, shuma, tituj,
// kode ftese, token-a ose foto. Asnjë dështim këtu nuk guxon ta prekë aplikacionin.

const ENABLED = import.meta.env?.VITE_MONITORING === 'true';
const METRICS_PATH = import.meta.env?.VITE_METRICS_PATH || '';
export const RELEASE = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';
const ENVIRONMENT = import.meta.env?.VITE_ENVIRONMENT || import.meta.env?.MODE || 'development';
const DUPLICATE_WINDOW_MS = 60000;
const MAX_PER_MINUTE = 20;
const LONG_TASK_MS = 200;
const SLOW_REQUEST_MS = 3000;

/** Heq çdo gjë që mund të jetë personale ose financiare. */
export const scrub = (text) =>
  String(text ?? '')
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]*/g, '[token]')
    .replace(/\bsb_(secret|publishable)_\w+/g, '[key]')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]')
    .replace(/\bBANESA-\w+/gi, '[code]')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '[id]')
    .replace(/(["“”'‘’«»])(?:(?!\1).)*\1|“[^”]*”/g, '[text]')
    .replace(/(https?:\/\/[^\s?#]+)[?#]\S*/g, '$1')
    .replace(/[-−]?\d[\d.,]*\s*(€|eur\b)/gi, '[amount]')
    .replace(/\d+[.,]\d+/g, '[n]')
    .slice(0, 300);

export const createMonitor = ({ enabled = ENABLED, transport, now = Date.now } = {}) => {
  let buffer = [];
  let recent = [];
  let suppressed = 0;
  let screen = 'start';
  const seen = new Map();
  let send = transport;

  const report = (kind, error, context = {}) => {
    try {
      if (!enabled) return false;
      const message = scrub(error?.message ?? error);
      const key = `${kind}:${message}`;
      const t = now();
      if (t - (seen.get(key) ?? -Infinity) < DUPLICATE_WINDOW_MS) {
        suppressed += 1;
        return false;
      }
      recent = recent.filter((x) => t - x < 60000);
      if (recent.length >= MAX_PER_MINUTE) {
        suppressed += 1;
        return false;
      }
      if (seen.size > 200) seen.clear();
      seen.set(key, t);
      recent.push(t);
      // Nga konteksti pranohen vetëm numra dhe fjalë të shkurtra teknike
      const safe = Object.fromEntries(
        Object.entries(context)
          .filter(([, v]) => typeof v === 'number' || typeof v === 'boolean' || (typeof v === 'string' && /^[\w.:-]{1,40}$/.test(v)))
          .slice(0, 8)
      );
      buffer.push({ kind, message, release: RELEASE, environment: ENVIRONMENT, context: { ...safe, screen, suppressed } });
      buffer = buffer.slice(-50);
      suppressed = 0;
      return true;
    } catch {
      return false;
    }
  };

  const flush = async () => {
    if (!enabled || !send || buffer.length === 0) return;
    const batch = buffer.splice(0, 20);
    try {
      if ((await send(batch)) === false) buffer = [...batch, ...buffer].slice(-50);
    } catch {
      buffer = [...batch, ...buffer].slice(-50);
    }
  };

  return { report, flush, setScreen: (s) => (screen = s), setTransport: (t) => (send = t), get enabled() { return enabled; }, pending: () => buffer.length };
};

export const monitor = createMonitor();

/** Regjistron dëgjuesit globalë një herë. `sendToDatabase(events)` përdoret kur nuk ka VITE_METRICS_PATH. */
export const installMonitor = (sendToDatabase) => {
  if (!monitor.enabled || typeof window === 'undefined') return;
  monitor.setTransport((events) => {
    if (METRICS_PATH) return navigator.sendBeacon?.(METRICS_PATH, new Blob([JSON.stringify(events)], { type: 'application/json' })) ?? false;
    return sendToDatabase(events);
  });
  window.addEventListener('error', (e) => monitor.report('runtime', e.error || e.message));
  window.addEventListener('unhandledrejection', (e) => monitor.report('promise', e.reason));
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && monitor.flush());
  setInterval(() => monitor.flush(), 30000);
  try {
    new PerformanceObserver((list) => {
      for (const t of list.getEntries()) if (t.duration >= LONG_TASK_MS) monitor.report('longtask', 'long task', { ms: Math.round(t.duration) });
    }).observe({ type: 'longtask', buffered: true });
  } catch {
    /* Safari nuk e mbështet */
  }
};

/** Mat një kërkesë: raporton vetëm gabimet dhe ato që zgjasin më shumë se 3 s. */
export const watchRequest = async (name, run) => {
  const start = performance.now();
  try {
    const result = await run();
    const ms = Math.round(performance.now() - start);
    if (ms > SLOW_REQUEST_MS) monitor.report('slow_request', name, { ms });
    return result;
  } catch (err) {
    if (!err?.offline && err?.name !== 'AbortError') monitor.report('request', err, { request: name, code: err?.code || '' });
    throw err;
  }
};
