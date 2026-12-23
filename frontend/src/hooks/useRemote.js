import { useState, useEffect, useRef, useCallback } from 'react';
import { loadWithSnapshot, useDataChanged } from '../services/workspace';
import { watchRequest } from '../lib/monitor';

/** Lexon nga serveri me pamjen e fundit të ruajtur si rezervë; rifreskohet kur ndryshojnë të dhënat. */
export const useRemote = (key, load) => {
  const [state, setState] = useState({ key: null, data: null, error: null, savedAt: null });
  const latest = useRef({ key, load });
  latest.current = { key, load };

  const reload = useCallback(async () => {
    const wanted = latest.current.key;
    const isCurrent = () => latest.current.key === wanted;
    try {
      const { data, savedAt } = await watchRequest(wanted.split(':')[0], () => loadWithSnapshot(wanted, latest.current.load));
      if (isCurrent()) setState({ key: wanted, data, error: null, savedAt });
    } catch (err) {
      if (isCurrent()) setState((s) => ({ key: wanted, data: s.key === wanted ? s.data : null, error: err?.message || 'Dështoi ngarkimi.', savedAt: null }));
    }
  }, []);

  useEffect(() => {
    reload();
  }, [key, reload]);
  useDataChanged(reload);

  const fresh = state.key === key;
  return { data: fresh ? state.data : null, error: fresh ? state.error : null, savedAt: fresh ? state.savedAt : null, loading: !fresh, reload };
};
