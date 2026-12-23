// Klasifikimi i gabimeve: vendos nëse një veprim mund të riprovohet vetë, pret përdoruesin apo dështoi.
// Kodet KL*** vijnë nga supabase/migrations/002_operations.sql.

const NETWORK = /failed to fetch|networkerror|network request failed|load failed|abort|timeout|timed out|fetch failed/i;

export const isNetworkError = (e) => !!e && (e.status === 0 || e.name === 'AbortError' || e.offline === true || NETWORK.test(e.message || ''));

/** 'retry' | 'auth' | 'conflict' | 'confirm' | 'failed' */
export const classifyError = (e) => {
  const code = e?.code || '';
  const status = e?.status;
  if (code === 'KL002') return 'conflict';
  if (code === 'KL005') return 'confirm';
  if (code.startsWith('KL')) return 'failed';
  if (status === 401 || /^PGRST30[13]$/.test(code) || /jwt expired|nuk jeni të kyçur|sesioni ka skaduar/i.test(e?.message || '')) return 'auth';
  // Konflikte të përkohshme të databazës (serialization, deadlock, lock, timeout)
  if (['40001', '40P01', '55P03', '57014'].includes(code)) return 'retry';
  if (isNetworkError(e) || status === 408 || status === 425 || status === 429 || status >= 500) return 'retry';
  return 'failed';
};

export const parseDetail = (e) => {
  try {
    return JSON.parse(e?.details ?? e?.detail);
  } catch {
    return null;
  }
};
