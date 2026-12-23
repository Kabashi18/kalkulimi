// Nga raporti i serverit te modeli i eksportit (utils/exporters.js): të njëjtat filtra dhe shifra si në ekran.
import { formatDateSq, expenseDateOf, formatEuro, isPersonalExpense } from '../utils/balances';

const cents = (n) => Math.round(Number(n || 0) * 100);
const text = (label) => ({ label, type: 'text' });
const money = (label) => ({ label, type: 'money' });
const count = (label) => ({ label, type: 'number' });
const dateOf = (iso) => formatDateSq(expenseDateOf({ expense_date: iso }));

/** Rreshtat e raportit: te "Vetëm unë" merret pjesa ime, si në llogaritjen e serverit. */
export const reportRows = (expenses, { scope, userId }) =>
  expenses
    .filter((e) => (scope === 'household' ? !isPersonalExpense(e) : isPersonalExpense(e) ? e.paid_by === userId : e.splits.some((s) => s.user_id === userId)))
    .map((e) => ({ ...e, value: scope === 'household' || isPersonalExpense(e) ? e.total_amount : e.splits.find((s) => s.user_id === userId).amount_owed }));

export const buildReportModel = ({ report, expenses, userId, nameOf, household, period, filters, budgets = [], debts = [] }) => {
  const rows = reportRows(expenses, { scope: report.scope, userId });
  const sum = rows.reduce((s, r) => s + cents(r.value), 0);
  // Lista dhe totali lexohen me dy kërkesa: nëse dikush shtoi diçka në mes, skedari do të ishte i papërputhur
  if (sum !== cents(report.total)) throw new Error('Të dhënat ndryshuan gjatë eksportit. Provoni përsëri.');
  const personal = report.scope === 'personal';
  return {
    title: personal ? 'Raporti personal' : 'Raporti i banesës',
    subtitle: [
      `Banesa: ${household.name}`,
      `Periudha: ${period} (${dateOf(report.from)} – ${dateOf(report.to)})`,
      ...(filters.length ? [`Filtrat: ${filters.join(', ')}`] : []),
      `Totali: ${formatEuro(report.total)} · ${report.count} shpenzime · mesatarja ditore ${formatEuro(report.average_daily)}`,
      `Periudha e mëparshme: ${formatEuro(report.previous.total)} · vjet: ${formatEuro(report.previous_year.total)}`
    ],
    sections: [
      { name: 'Kategoritë', columns: [text('Kategoria'), money('Shuma'), count('Numri'), money('Më parë')], rows: report.categories.map((c) => [c.category, c.total, c.count, c.previous]) },
      ...(personal ? [] : [{ name: 'Anëtarët', columns: [text('Anëtari'), money('Pagoi'), money('Pjesa'), count('Numri')], rows: report.members.map((m) => [m.name, m.paid, m.share, m.count]) }]),
      ...(budgets.length ? [{ name: 'Buxheti dhe realiteti', columns: [text('Buxheti'), money('Kufiri'), money('Shpenzuar'), money('Mbetur')], rows: budgets.map((b) => [b.category || 'Të gjitha', b.amount, b.spent, (cents(b.amount) - cents(b.spent)) / 100]) }] : []),
      ...(debts.length ? [{ name: 'Bilanci im ndër muaj', columns: [text('Muaji'), money('Bilanci')], rows: debts.map((d) => [d.month.slice(0, 7).split('-').reverse().join('/'), d.net]) }] : []),
      { name: 'Pagesat', columns: [text('Data'), text('Nga'), text('Për'), money('Shuma')], rows: report.settlement_list.map((s) => [dateOf(s.on_date), nameOf(s.from_user), nameOf(s.to_user), s.amount]) },
      {
        name: 'Shpenzimet',
        columns: [text('Data'), text('Titulli'), text('Kategoria'), text('Pagoi'), money('Totali'), ...(personal ? [money('Pjesa ime')] : [])],
        rows: rows.map((e) => [dateOf(e.expense_date), e.title, e.category, nameOf(e.paid_by), e.total_amount, ...(personal ? [e.value] : [])])
      }
    ]
  };
};
