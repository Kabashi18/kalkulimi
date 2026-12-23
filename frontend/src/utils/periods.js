// Periudhat e raporteve (data lokale "YYYY-MM-DD", të dyja skajet të përfshira)
import { todayISO, formatDateSq, monthLabel, expenseDateOf } from './balances';

export const PERIODS = [
  { id: 'day', label: 'Ditë' },
  { id: 'week', label: 'Javë' },
  { id: 'month', label: 'Muaj' },
  { id: 'year', label: 'Vit' },
  { id: 'custom', label: 'Tjetër' }
];

export const periodRange = (kind, anchor) => {
  const y = anchor.getFullYear();
  const m = anchor.getMonth();
  const d = anchor.getDate();
  const monday = d - ((anchor.getDay() + 6) % 7);
  const [from, to] = {
    day: [new Date(y, m, d), new Date(y, m, d)],
    week: [new Date(y, m, monday), new Date(y, m, monday + 6)],
    month: [new Date(y, m, 1), new Date(y, m + 1, 0)],
    year: [new Date(y, 0, 1), new Date(y, 11, 31)]
  }[kind];
  return { from: todayISO(from), to: todayISO(to) };
};

export const shiftPeriod = (kind, anchor, n) => {
  const y = anchor.getFullYear();
  const m = anchor.getMonth();
  const d = anchor.getDate();
  if (kind === 'day') return new Date(y, m, d + n);
  if (kind === 'week') return new Date(y, m, d + 7 * n);
  if (kind === 'month') return new Date(y, m + n, 1);
  return new Date(y + n, m, 1);
};

export const periodLabel = (kind, { from, to }) => {
  const a = expenseDateOf({ expense_date: from });
  if (kind === 'day') return formatDateSq(a);
  if (kind === 'month') return monthLabel(a);
  if (kind === 'year') return String(a.getFullYear());
  return `${formatDateSq(a)} – ${formatDateSq(expenseDateOf({ expense_date: to }))}`;
};
