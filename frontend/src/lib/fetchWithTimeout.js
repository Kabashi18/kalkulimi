// Asnjë kërkesë nuk pret pafundësisht: në rrjet të dobët (ose pas kthimit nga gjumi) lidhja e vjetër
// mund të mos përgjigjet kurrë dhe ekrani do të dukej i ngrirë.
export const REQUEST_TIMEOUT_MS = 15000;
export const UPLOAD_TIMEOUT_MS = 60000;

export const fetchWithTimeout = async (input, init = {}, fetchImpl = globalThis.fetch) => {
  const url = typeof input === 'string' ? input : input?.url || '';
  const isUpload = /\/storage\/v1\/object\//.test(url) && (init.method || 'GET').toUpperCase() !== 'GET';
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (init.signal?.aborted) abort();
  init.signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, isUpload ? UPLOAD_TIMEOUT_MS : REQUEST_TIMEOUT_MS);
  try {
    return await fetchImpl(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    init.signal?.removeEventListener('abort', abort);
  }
};
