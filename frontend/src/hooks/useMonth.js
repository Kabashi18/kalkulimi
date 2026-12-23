import { useState, useMemo } from 'react';
import { startOfMonth, addMonths } from '../utils/balances';

/** Muaji i zgjedhur: totali, grafiku dhe lista i referohen atij (borxhet janë gjithmonë totale). */
export const useMonth = () => {
  const [month, setMonth] = useState(() => startOfMonth());
  return useMemo(
    () => ({
      month,
      isCurrentMonth: month.getTime() === startOfMonth().getTime(),
      onPrev: () => setMonth((m) => addMonths(m, -1)),
      onNext: () => setMonth((m) => addMonths(m, 1)),
      onToday: () => setMonth(startOfMonth())
    }),
    [month]
  );
};
