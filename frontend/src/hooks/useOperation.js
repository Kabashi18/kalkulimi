import { useState, useCallback } from 'react';
import { submitOperation } from '../services/workspace';
import { RESULT_MESSAGE } from '../services/expenseActions';

/** Dërgon një veprim nga radha dhe tregon rezultatin. `run` kthen true kur u ruajt (në server ose në pajisje). */
export const useOperation = (showToast) => {
  const [busy, setBusy] = useState(false);
  const run = useCallback(
    async (op, success, onError) => {
      setBusy(true);
      try {
        const { status } = await submitOperation(op);
        showToast(RESULT_MESSAGE[status] || success, status === 'conflict' ? 'error' : 'success');
        return true;
      } catch (err) {
        if (onError) onError(err.message);
        else showToast(err.message, 'error');
        return false;
      } finally {
        setBusy(false);
      }
    },
    [showToast]
  );
  return [run, busy];
};
