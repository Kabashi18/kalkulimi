import React, { useState, useMemo, useEffect, useDeferredValue } from 'react';
import { ChevronLeft, Search, X, SlidersHorizontal } from 'lucide-react';
import SummaryCard from '../../components/SummaryCard';
import { FIELD, Spinner } from '../../components/ui';
import { useIncrementalList } from '../../hooks/useIncrementalList';
import { expenseApi } from '../../api/expenseApi';
import { isPersonalExpense, expenseDateOf, dayLabel } from '../../utils/balances';
import { CATEGORIES } from '../../lib/categories';

const LIST_FILTERS = [
  { id: 'all', label: 'Të gjitha' },
  { id: 'shared', label: 'Të përbashkëta' },
  { id: 'personal', label: 'Personale' }
];

// SHPENZIMET: muaji + filtrat + lista e plotë sipas ditës. Kërkimi në të gjithë muajt bëhet në server.
export default function ExpensesTab({ data, month, monthlyTotal, household, v2, renderExpense, emptyState, onNavigate }) {
  const { expenses, monthLoading, members, enrich } = data;
  const [type, setType] = useState('all');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [payer, setPayer] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [everywhere, setEverywhere] = useState(false);
  const [found, setFound] = useState(null); // { key, rows } | { key, error }
  const text = useDeferredValue(query.trim().toLowerCase());

  const searchKey = everywhere && (text || category || payer) ? JSON.stringify([text, category, payer]) : null;
  useEffect(() => {
    if (!searchKey) return undefined;
    let active = true;
    const timer = setTimeout(() => {
      expenseApi
        .searchExpenses(household.id, { v2, query: text, category, paidBy: payer })
        .then((rows) => active && setFound({ key: searchKey, rows }))
        .catch((err) => active && setFound({ key: searchKey, error: err.message }));
    }, 300);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [searchKey, household.id, v2, text, category, payer]);

  const matching = useMemo(() => {
    if (searchKey) return found?.key === searchKey ? (found.rows || []).map(enrich) : [];
    return expenses.filter((e) => (!text || e.title.toLowerCase().includes(text)) && (!category || e.category === category) && (!payer || e.paid_by === payer));
  }, [searchKey, found, enrich, expenses, text, category, payer]);
  const counts = useMemo(() => {
    const personal = matching.filter(isPersonalExpense).length;
    return { all: matching.length, shared: matching.length - personal, personal };
  }, [matching]);
  const listed = useMemo(() => (type === 'all' ? matching : matching.filter((e) => (type === 'personal') === isPersonalExpense(e))), [matching, type]);
  const { visible, more, sentinel } = useIncrementalList(listed, `${month.month.getTime()}|${type}|${text}|${category}|${payer}|${everywhere}`);

  // Lista e grupuar sipas ditës: [{ label: 'Sot', items: [...] }, ...]
  const groups = useMemo(() => {
    const out = [];
    visible.forEach((e) => {
      const label = dayLabel(expenseDateOf(e));
      if (out.at(-1)?.label === label) out.at(-1).items.push(e);
      else out.push({ label, items: [e] });
    });
    return out;
  }, [visible]);

  const filtered = Boolean(text || category || payer);
  const busy = searchKey ? found?.key !== searchKey : monthLoading;

  return (
    <>
      <button onClick={() => onNavigate('home')} className="mb-3 -ml-1 min-h-[40px] inline-flex items-center text-sm font-semibold text-slate-600 hover:text-indigo-600 cursor-pointer">
        <ChevronLeft className="w-4 h-4" /> Dashboard
      </button>
      {!everywhere && <SummaryCard {...month} monthlyTotal={monthlyTotal} />}

      <div className="flex gap-2 mb-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-500 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Kërko shpenzime" aria-label="Kërko shpenzime" className={`${FIELD} pl-10 pr-10`} />
          {query && (
            <button onClick={() => setQuery('')} aria-label="Pastro kërkimin" className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center text-slate-500 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <button onClick={() => setFiltersOpen(!filtersOpen)} aria-expanded={filtersOpen} aria-label="Filtrat" className={`w-12 rounded-2xl border flex items-center justify-center cursor-pointer ${category || payer || everywhere ? 'border-indigo-300 bg-indigo-50 text-indigo-700' : 'border-slate-200 bg-white text-slate-600'}`}>
          <SlidersHorizontal className="w-5 h-5" />
        </button>
      </div>

      {filtersOpen && (
        <div className="grid grid-cols-2 gap-2 mb-3">
          <select aria-label="Kategoria" value={category} onChange={(e) => setCategory(e.target.value)} className={FIELD}>
            <option value="">Çdo kategori</option>
            {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <select aria-label="Paguesi" value={payer} onChange={(e) => setPayer(e.target.value)} className={FIELD}>
            <option value="">Çdo pagues</option>
            {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
          <label className="col-span-2 flex items-center gap-2 px-1 py-1 text-sm font-medium text-slate-700 cursor-pointer">
            <input type="checkbox" checked={everywhere} onChange={(e) => setEverywhere(e.target.checked)} className="w-4 h-4" />
            Kërko në të gjithë muajt
          </label>
        </div>
      )}

      <div className="flex space-x-2 mb-4 overflow-x-auto">
        {LIST_FILTERS.map((f) => (
          <button
            key={f.id}
            onClick={() => setType(f.id)}
            aria-pressed={type === f.id}
            className={`px-3.5 py-1.5 rounded-full text-sm font-semibold whitespace-nowrap transition-all cursor-pointer ${
              type === f.id ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
            }`}
          >
            {f.label} <span className="opacity-60">{counts[f.id]}</span>
          </button>
        ))}
      </div>

      {everywhere && !searchKey ? (
        <p className="py-8 text-center text-sm text-slate-500">Shkruani diçka ose zgjidhni një filtër për të kërkuar në të gjithë muajt.</p>
      ) : busy ? (
        <p className="py-8 text-center text-slate-500"><Spinner /></p>
      ) : searchKey && found?.error ? (
        <p role="alert" className="py-8 text-center text-sm text-rose-600">{found.error}</p>
      ) : groups.length === 0 ? (
        filtered ? <p className="py-8 text-center text-sm text-slate-500">Asnjë shpenzim nuk përputhet me kërkimin.</p> : emptyState
      ) : (
        groups.map((group) => (
          <section key={group.label} className="mb-4">
            <h3 className="text-xs font-semibold text-slate-500 mb-1.5 px-1">{group.label}</h3>
            <div className="bg-white rounded-2xl border border-slate-100 divide-y divide-slate-100">{group.items.map(renderExpense)}</div>
          </section>
        ))
      )}
      {more && <div ref={sentinel} className="h-8" aria-hidden="true" />}
      {searchKey && found?.rows?.length === 100 && <p className="text-center text-xs text-slate-500">Shfaqen 100 rezultatet më të reja. Saktësoni kërkimin për të tjera.</p>}
    </>
  );
}
