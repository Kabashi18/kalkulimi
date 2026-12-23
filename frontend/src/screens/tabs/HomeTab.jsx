import React, { useState, useMemo, useCallback } from 'react';
import { UserPlus, ChevronRight, Coffee, PiggyBank, Repeat, BarChart3, History } from 'lucide-react';
import BalanceSettlement from '../../components/BalanceSettlement';
import WeekStrip, { lastSevenDays, sameDay } from '../../components/WeekStrip';
import MonthBento from '../../components/MonthBento';
import CategoryChart from '../../components/CategoryChart';
import InvitePanel from '../../components/InvitePanel';
import { expenseDateOf, dayLabel, formatEuro, computeCategoryBreakdown } from '../../utils/balances';

const DAY_LIMIT = 20; // lista e plotë është te "Të gjitha shpenzimet"
const TOOLS = [
  { id: 'budgets', label: 'Buxhetet', Icon: PiggyBank, tone: 'text-emerald-600 bg-emerald-50' },
  { id: 'recurring', label: 'Të rregullta', Icon: Repeat, tone: 'text-indigo-600 bg-indigo-50' },
  { id: 'reports', label: 'Raportet', Icon: BarChart3, tone: 'text-amber-600 bg-amber-50' },
  { id: 'history', label: 'Historiku', Icon: History, tone: 'text-pink-600 bg-pink-50' }
];

// PËRMBLEDHJA: kartela "hero" e bilancit, java, rrjeta e muajit, shpenzimet e ditës, kategoritë
export default function HomeTab({ data, month, monthlyTotal, household, currentUserId, avatarOf, renderExpense, emptyState, onNavigate, onOpenReport, showToast, showTools }) {
  const { members, week, confirmed, hasAny } = data;
  const weekDays = useMemo(() => lastSevenDays(), []);
  const [selectedDay, setSelectedDay] = useState(() => weekDays[6]);
  const dayExpenses = useMemo(() => week.filter((e) => sameDay(expenseDateOf(e), selectedDay)), [week, selectedDay]);
  const dayTotal = dayExpenses.reduce((sum, e) => sum + Math.round(Number(e.total_amount || 0) * 100), 0) / 100;
  const hasExpensesOn = useCallback((d) => week.some((e) => sameDay(expenseDateOf(e), d)), [week]);
  const categoryData = useMemo(() => computeCategoryBreakdown(confirmed), [confirmed]);
  const topCategory = useMemo(() => [...categoryData].sort((a, b) => b.total - a.total)[0] || null, [categoryData]);

  return (
    <>
      <BalanceSettlement
        avatarOf={avatarOf}
        members={members}
        balance={data.balance}
        settlements={data.settlements}
        pending={data.pendingSettlements}
        currentUserId={currentUserId}
        householdId={household.id}
        onChanged={showToast}
        onDownloadReport={onOpenReport}
        onError={(msg) => showToast(msg, 'error')}
      />

      {/* Ftesa: kur je ende i vetëm në banesë */}
      {members.length === 1 && (
        <div className="mb-4 p-5 rounded-2xl bg-white border border-indigo-100 shadow-sm">
          <div className="flex items-center space-x-2 mb-1">
            <UserPlus className="w-5 h-5 text-indigo-600" />
            <h3 className="text-base font-bold text-slate-900">Fto shokët e banesës</h3>
          </div>
          <p className="text-sm text-slate-500 mb-3">Je i vetëm në "{household.name}". Dërgoju shokëve këtë kod për t'u bashkuar.</p>
          <InvitePanel household={household} showToast={showToast} />
        </div>
      )}

      {showTools && (
        <nav aria-label="Mjetet" className="grid grid-cols-4 gap-2 mb-5">
          {TOOLS.map(({ id, label, Icon, tone }) => (
            <button key={id} onClick={() => onNavigate(id)} className="py-3 px-1 rounded-2xl bg-white border border-slate-100 shadow-sm flex flex-col items-center gap-1.5 cursor-pointer hover:bg-slate-50 min-w-0">
              <span className={`w-9 h-9 rounded-xl flex items-center justify-center ${tone}`}>
                <Icon className="w-[18px] h-[18px]" />
              </span>
              <span className="text-[11px] font-semibold text-slate-700 truncate max-w-full">{label}</span>
            </button>
          ))}
        </nav>
      )}

      <WeekStrip days={weekDays} selected={selectedDay} onSelect={setSelectedDay} hasExpenses={hasExpensesOn} />

      <h2 className="text-xl font-bold text-slate-900 mb-3">Muaji yt</h2>
      <MonthBento {...month} monthlyTotal={monthlyTotal} topCategory={topCategory} members={members} avatarOf={avatarOf} onMembers={() => onNavigate('settings')} />

      {/* Shpenzimet e ditës së zgjedhur te shiriti javor */}
      <div className="flex justify-between items-end mb-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">{dayLabel(selectedDay)}</h2>
          <p className="text-xs text-slate-500">
            {dayExpenses.length === 0 ? 'Asnjë shpenzim' : `${dayExpenses.length} shpenzim${dayExpenses.length === 1 ? '' : 'e'} · ${formatEuro(dayTotal)}`}
          </p>
        </div>
        {hasAny && (
          <button onClick={() => onNavigate('expenses')} className="text-sm font-semibold text-indigo-600 hover:text-indigo-700 inline-flex items-center cursor-pointer">
            Shiko të gjitha <ChevronRight className="w-4 h-4" />
          </button>
        )}
      </div>
      {!hasAny ? (
        emptyState
      ) : dayExpenses.length === 0 ? (
        <div className="py-6 mb-6 text-center rounded-3xl border border-dashed border-slate-200">
          <Coffee className="w-6 h-6 text-slate-400 mx-auto" />
          <p className="text-sm text-slate-500 mt-1.5">Ditë pa shpenzime</p>
        </div>
      ) : (
        <div className="bg-white rounded-3xl border border-slate-100 shadow-sm divide-y divide-slate-100 mb-6">
          {dayExpenses.slice(0, DAY_LIMIT).map(renderExpense)}
          {dayExpenses.length > DAY_LIMIT && (
            <button onClick={() => onNavigate('expenses')} className="w-full py-3 text-sm font-semibold text-indigo-600 cursor-pointer">
              Edhe {dayExpenses.length - DAY_LIMIT} të tjera
            </button>
          )}
        </div>
      )}

      {categoryData.length > 0 && <CategoryChart categoryData={categoryData} />}
    </>
  );
}
