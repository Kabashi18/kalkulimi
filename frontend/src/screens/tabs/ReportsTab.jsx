import React, { useState } from 'react';
import { ChevronLeft, ChevronRight, Download, TrendingUp, TrendingDown, Minus } from 'lucide-react';
import { ScreenHeader, Segmented, Notice, SavedAtNote, Skeleton, FIELD, SECONDARY, CARD, Spinner } from '../../components/ui';
import { useRemote } from '../../hooks/useRemote';
import { expenseApi } from '../../api/expenseApi';
import { planningApi } from '../../api/planningApi';
import { CATEGORIES } from '../../lib/categories';
import { exportFile } from '../../services/exportFile';
import { buildReportModel } from '../../services/reportModel';
import { PERIODS, periodRange, shiftPeriod, periodLabel } from '../../utils/periods';
import { addMonths, expenseDateOf, formatDateSq, formatEuro, startOfMonth, todayISO } from '../../utils/balances';

const Section = ({ title, hint, children }) => (
  <section className={`${CARD} p-5 mb-4`}>
    <h3 className="text-base font-bold text-slate-900">{title}</h3>
    {hint && <p className="text-xs text-slate-500">{hint}</p>}
    <div className="mt-3">{children}</div>
  </section>
);

const Change = ({ now, before, label }) => {
  const diff = Math.round((now - before) * 100) / 100;
  const Icon = diff > 0 ? TrendingUp : diff < 0 ? TrendingDown : Minus;
  return (
    <div className="flex-1 min-w-0 p-3 rounded-2xl bg-slate-50 border border-slate-100">
      <p className="text-xs text-slate-500 truncate">{label}</p>
      <p className="text-sm font-bold text-slate-900">{formatEuro(before)}</p>
      <p className={`text-xs font-semibold flex items-center gap-1 ${diff > 0 ? 'text-rose-600' : diff < 0 ? 'text-emerald-600' : 'text-slate-500'}`}>
        <Icon className="w-3.5 h-3.5 shrink-0" /> {before > 0 ? `${diff > 0 ? '+' : ''}${Math.round((diff / before) * 100)}%` : formatEuro(diff, { sign: true })}
      </p>
    </div>
  );
};

const Bar = ({ value, max, tone = 'bg-indigo-600' }) => (
  <div className="h-2 bg-slate-100 rounded-full overflow-hidden" aria-hidden="true"><div className={`h-full rounded-full ${tone}`} style={{ width: `${max > 0 ? Math.max(value > 0 ? 2 : 0, (value / max) * 100) : 0}%` }} /></div>
);

// Shtylla për ditë, javë ose muaj; prekja e një shtylle tregon shumën e saktë
function Trend({ points, bucket }) {
  const [picked, setPicked] = useState(null);
  const max = Math.max(...points.map((p) => p.total), 0);
  const active = points[picked] || points.reduce((a, b) => (b.total > a.total ? b : a), points[0]);
  const label = (p) => (bucket === 'month' ? p.start.slice(0, 7).split('-').reverse().join('/') : formatDateSq(expenseDateOf({ expense_date: p.start }), { year: false }));
  return (
    <>
      <p className="text-sm text-slate-600 mb-2"><strong className="text-slate-900">{formatEuro(active.total)}</strong> · {bucket === 'week' ? 'java nga ' : ''}{label(active)}{picked === null && max > 0 ? ' (më e larta)' : ''}</p>
      <div className="flex items-end gap-px h-28" role="group" aria-label="Ecuria e shpenzimeve">
        {points.map((p, i) => (
          <button key={p.start} onClick={() => setPicked(i)} aria-label={`${label(p)}: ${formatEuro(p.total)}`} className="flex-1 min-w-0 h-full flex items-end cursor-pointer">
            <span className={`w-full rounded-t ${p === active ? 'bg-orange-500' : 'bg-indigo-600'} ${p.total > 0 ? '' : 'opacity-20'}`} style={{ height: `${max > 0 ? Math.max(2, (p.total / max) * 100) : 2}%` }} />
          </button>
        ))}
      </div>
      <div className="flex justify-between text-[11px] text-slate-500 mt-1"><span>{label(points[0])}</span>{points.length > 1 && <span>{label(points.at(-1))}</span>}</div>
    </>
  );
}

export default function ReportsTab({ onBack, household, members, currentUserId, showToast }) {
  const [kind, setKind] = useState('month');
  const [anchor, setAnchor] = useState(() => new Date());
  const [custom, setCustom] = useState(() => periodRange('month', new Date()));
  const [scope, setScope] = useState('household');
  const [category, setCategory] = useState('');
  const [member, setMember] = useState('');
  const [busy, setBusy] = useState(null);

  const range = kind === 'custom' ? custom : periodRange(kind, anchor);
  const valid = range.from && range.to && range.from <= range.to;
  const query = { ...range, scope, category, member: scope === 'household' ? member : '' };
  const { data, error, savedAt, loading } = useRemote(`report:${JSON.stringify(query)}`, async () => {
    if (!valid) throw new Error('Data e mbarimit duhet të jetë pas fillimit.');
    const debtsFrom = todayISO(addMonths(startOfMonth(expenseDateOf({ expense_date: range.to })), -11));
    const [report, budgets, debts] = await Promise.all([expenseApi.getReport(query), kind === 'month' ? planningApi.budgets(range.from) : [], expenseApi.getDebtHistory(debtsFrom, range.to)]);
    return { report, budgets: budgets.filter((b) => b.scope === scope && (!category || !b.category || b.category === category)), debts };
  });
  const report = data?.report;
  const label = valid ? periodLabel(kind, range) : '';
  const nameOf = (id) => members.find((m) => m.id === id)?.name || 'Ish-anëtar';
  const atEnd = kind !== 'custom' && range.to >= todayISO();

  const download = async (format) => {
    setBusy(format);
    try {
      // Lista e plotë lexohet vetëm kur kërkohet eksporti, me të njëjtët filtra
      const expenses = await expenseApi.listExpenses(household.id, { v2: true, from: range.from, to: range.to, category, paidBy: query.member });
      const filters = [category && `kategoria ${category}`, query.member && `paguesi ${nameOf(query.member)}`].filter(Boolean);
      await exportFile(format, buildReportModel({ ...data, expenses, userId: currentUserId, nameOf, household, period: label, filters }), `Kalkulimi_${label}`);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <ScreenHeader title="Raportet" onBack={onBack} />
      <div className="space-y-2 mb-4">
        <Segmented label="Periudha" value={kind} onChange={setKind} options={PERIODS} />
        {kind === 'custom' ? (
          <div className="grid grid-cols-2 gap-2">
            <input type="date" aria-label="Nga data" value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} className={`${FIELD} !px-2 !text-sm`} />
            <input type="date" aria-label="Deri më" value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} className={`${FIELD} !px-2 !text-sm`} />
          </div>
        ) : (
          <div className={`${CARD} p-1 flex items-center justify-between`}>
            <button onClick={() => setAnchor(shiftPeriod(kind, anchor, -1))} aria-label="Periudha e mëparshme" className="w-10 h-10 flex items-center justify-center text-slate-600 cursor-pointer"><ChevronLeft className="w-5 h-5" /></button>
            <span className="text-sm font-bold text-slate-900 text-center">{label}</span>
            <button onClick={() => setAnchor(shiftPeriod(kind, anchor, 1))} disabled={atEnd} aria-label="Periudha tjetër" className="w-10 h-10 flex items-center justify-center text-slate-600 disabled:opacity-30 cursor-pointer"><ChevronRight className="w-5 h-5" /></button>
          </div>
        )}
        <Segmented label="Për kë" value={scope} onChange={setScope} options={[{ id: 'household', label: 'Banesa' }, { id: 'personal', label: 'Vetëm unë' }]} />
        <div className="grid grid-cols-2 gap-2">
          <select aria-label="Kategoria" value={category} onChange={(e) => setCategory(e.target.value)} className={`${FIELD} !text-sm`}><option value="">Çdo kategori</option>{CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          <select aria-label="Paguesi" value={member} disabled={scope === 'personal'} onChange={(e) => setMember(e.target.value)} className={`${FIELD} !text-sm disabled:opacity-50`}><option value="">Çdo pagues</option>{members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
        </div>
      </div>
      {error && <Notice>{error}</Notice>}
      <SavedAtNote savedAt={savedAt} />
      {loading ? <Skeleton /> : report && (
        <>
          <section className={`${CARD} p-5 mb-4`} data-testid="report">
            <p className="text-xs text-slate-500">{scope === 'household' ? 'Shpenzimet e përbashkëta' : 'Personalet + pjesa jote'}</p>
            <p className="text-3xl font-black tracking-tight text-slate-900" data-testid="report-total">{formatEuro(report.total)}</p>
            <p className="text-sm text-slate-600 mt-0.5">{report.count} shpenzime · {formatEuro(report.average_daily)} në ditë</p>
            <div className="flex gap-2 mt-3">
              <Change now={report.total} before={report.previous.total} label="Periudha e mëparshme" />
              <Change now={report.total} before={report.previous_year.total} label="Një vit më parë" />
            </div>
            <div className="grid grid-cols-3 gap-2 mt-3">
              {['pdf', 'xlsx', 'csv'].map((f) => (
                <button key={f} onClick={() => download(f)} disabled={Boolean(busy)} className={`${SECONDARY} !py-2.5`}>{busy === f ? <Spinner className="w-4 h-4" /> : <Download className="w-4 h-4" />} {f === 'xlsx' ? 'Excel' : f.toUpperCase()}</button>
              ))}
            </div>
          </section>

          {report.trend.length > 1 && <Section title="Ecuria">{<Trend key={`${range.from}${range.to}${scope}`} points={report.trend} bucket={report.bucket} />}</Section>}

          {report.categories.length > 0 && (
            <Section title="Kategoritë" hint="Krahasuar me periudhën e mëparshme">
              <ul className="space-y-3">
                {report.categories.map((c) => (
                  <li key={c.category}>
                    <div className="flex justify-between text-sm mb-1"><span className="font-medium text-slate-700">{c.category}</span><span className="font-semibold text-slate-900">{formatEuro(c.total)} <span className="text-xs font-normal text-slate-500">· më parë {formatEuro(c.previous)}</span></span></div>
                    <Bar value={c.total} max={report.categories[0].total} />
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {scope === 'household' && report.members.length > 0 && (
            <Section title="Kontributi i anëtarëve" hint="Sa pagoi secili dhe sa i takonte">
              <ul className="space-y-3">
                {report.members.map((m) => (
                  <li key={m.user_id}>
                    <div className="flex justify-between text-sm mb-1"><span className="font-medium text-slate-700 truncate">{m.name}</span><span className="font-semibold text-slate-900 shrink-0">{formatEuro(m.paid)} <span className="text-xs font-normal text-slate-500">· pjesa {formatEuro(m.share)}</span></span></div>
                    <Bar value={m.paid} max={Math.max(...report.members.map((x) => x.paid))} tone="bg-orange-500" />
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {data.budgets.length > 0 && (
            <Section title="Buxheti dhe realiteti">
              <ul className="space-y-3">
                {data.budgets.map((b) => (
                  <li key={b.id}>
                    <div className="flex justify-between text-sm mb-1"><span className="font-medium text-slate-700">{b.category || 'Të gjitha'}</span><span className="font-semibold text-slate-900">{formatEuro(b.spent)} <span className="text-xs font-normal text-slate-500">nga {formatEuro(b.amount)}</span></span></div>
                    <Bar value={Math.min(b.spent, b.amount)} max={b.amount} tone={b.spent > b.amount ? 'bg-rose-500' : 'bg-emerald-500'} />
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {data.debts.some((d) => Number(d.net) !== 0) && (
            <Section title="Bilanci yt ndër muaj" hint="Në fund të çdo muaji: + të kanë borxh, − ke borxh">
              <ul className="space-y-1">{data.debts.map((d) => <li key={d.month} className="flex justify-between text-sm"><span className="text-slate-600">{d.month.slice(0, 7).split('-').reverse().join('/')}</span><span className={`font-semibold ${d.net > 0 ? 'text-emerald-600' : d.net < 0 ? 'text-rose-600' : 'text-slate-500'}`}>{formatEuro(d.net, { sign: true })}</span></li>)}</ul>
            </Section>
          )}

          {report.settlements.count > 0 && (
            <Section title="Pagesat e borxheve" hint={`${report.settlements.count} pagesa · ${formatEuro(report.settlements.total)}`}>
              <ul className="space-y-1">{report.settlement_list.slice(0, 20).map((s) => <li key={s.id} className="flex justify-between text-sm gap-2"><span className="text-slate-600 truncate">{nameOf(s.from_user).split(' ')[0]} → {nameOf(s.to_user).split(' ')[0]} · {formatDateSq(expenseDateOf({ expense_date: s.on_date }), { year: false })}</span><span className="font-semibold text-slate-900 shrink-0">{formatEuro(s.amount)}</span></li>)}</ul>
            </Section>
          )}
        </>
      )}
    </>
  );
}
