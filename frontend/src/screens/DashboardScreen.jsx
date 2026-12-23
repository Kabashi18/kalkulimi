import React, { useState, useCallback, useRef, useMemo, useLayoutEffect, Suspense } from 'react';
import { AlertTriangle, Receipt, CheckCircle, Bell, Search } from 'lucide-react';
import ExpenseItem from '../components/ExpenseItem';
import DeleteConfirmModal from '../components/DeleteConfirmModal';
import Navigation from '../components/Navigation';
import ReceiptViewer from '../components/ReceiptViewer';
import Avatar from '../components/Avatar';
import SyncStatus from '../components/SyncStatus';
import { Notice, SavedAtNote, Skeleton } from '../components/ui';
import HomeTab from './tabs/HomeTab';
import ExpensesTab from './tabs/ExpensesTab';
import SettingsTab from './tabs/SettingsTab';
import AddExpenseScreen from './AddExpenseScreen';
import { lazyScreen } from '../lib/lazyScreen';
import { expenseApi } from '../api/expenseApi';
import { useToast } from '../hooks/useToast';
import { useMonth } from '../hooks/useMonth';
import { useUnreadCount } from '../hooks/useUnreadCount';
import { useRoute, navigate, goBack } from '../services/router';
import { useWorkspace } from '../services/workspace';
import { useHouseholdSync, useHouseholdData } from '../services/householdData';
import { deleteExpense, RESULT_MESSAGE } from '../services/expenseActions';
import { computeMonthlyOutOfPocket, formatDateSq } from '../utils/balances';

const ReportModal = lazyScreen(() => import('../components/ReportModal'));
const LAZY_TABS = {
  budgets: lazyScreen(() => import('./tabs/BudgetsTab')),
  recurring: lazyScreen(() => import('./tabs/RecurringTab')),
  notifications: lazyScreen(() => import('./tabs/NotificationsTab')),
  reports: lazyScreen(() => import('./tabs/ReportsTab')),
  history: lazyScreen(() => import('./tabs/HistoryTab')),
  sync: lazyScreen(() => import('./tabs/SyncTab'))
};

export default function DashboardScreen({ user, household, onLogout, onLeftHousehold, onProfileChanged }) {
  const currentUserId = user.id;
  const { screen, data: routeData, key: routeKey } = useRoute();
  const { mode } = useWorkspace();
  const v2 = mode === 'v2';
  const [toast, showToast] = useToast();
  const month = useMonth();
  useHouseholdSync(household, currentUserId);
  const data = useHouseholdData(month.month, currentUserId);
  const { members, confirmed, monthSettlements, hasAny } = data;
  const unread = useUnreadCount(v2);

  // Ekranet e reja kërkojnë migrimet; pa to, adresa e tyre hap Dashboard-in
  const formOpen = screen === 'addExpense';
  const lastTab = useRef('home');
  if (!formOpen) lastTab.current = LAZY_TABS[screen] && !v2 ? 'home' : screen;
  const tab = lastTab.current;
  const LazyTab = LAZY_TABS[tab];

  // Çdo ekran nis nga kreu; formulari hapet sipër, ndaj lista e mban vendin
  const contentRef = useRef(null);
  useLayoutEffect(() => {
    contentRef.current?.scrollTo({ top: 0, behavior: 'instant' });
  }, [tab]);

  const avatarOf = useMemo(() => Object.fromEntries(members.map((m) => [m.id, m.avatar_url || null])), [members]);
  // Përfshin edhe pagesat e borxheve të muajit; vetëm të dhëna të konfirmuara nga serveri
  const monthlyTotal = useMemo(() => computeMonthlyOutOfPocket(currentUserId, confirmed, month.month, monthSettlements), [currentUserId, confirmed, month.month, monthSettlements]);

  const [toDelete, setToDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [receipt, setReceipt] = useState(null); // { url, title }
  const closeReceipt = useCallback(() => setReceipt(null), []);

  const viewReceipt = useCallback(
    async (expense) => {
      try {
        setReceipt({ url: await expenseApi.getReceiptUrl(expense.receipt_url), title: expense.title });
      } catch (err) {
        showToast(err.message, 'error');
      }
    },
    [showToast]
  );
  const edit = useCallback((expense) => navigate('addExpense', expense), []);
  const add = useCallback(() => navigate('addExpense', null), []);
  const openSync = useCallback(() => navigate('sync'), []);

  const confirmDelete = async () => {
    setDeleting(true);
    try {
      const { status } = await deleteExpense(toDelete);
      showToast(RESULT_MESSAGE[status] || (v2 ? 'Shpenzimi u zhvendos në kosh.' : 'Shpenzimi u fshi me sukses!'), status === 'conflict' ? 'error' : 'success');
    } catch (err) {
      showToast(err?.message || 'Dështoi fshirja e shpenzimit.', 'error');
    } finally {
      setDeleting(false);
      setToDelete(null);
    }
  };

  const handleSaved = ({ status }) => {
    goBack();
    showToast(RESULT_MESSAGE[status] || 'Shpenzimi u ruajt.', status === 'conflict' ? 'error' : 'success');
  };

  const renderExpense = useCallback(
    (expense) => (
      <ExpenseItem key={expense.row_key || expense.id} expense={expense} payerAvatarUrl={avatarOf[expense.paid_by_user_id]} currentUserId={currentUserId} onEdit={edit} onDelete={setToDelete} onViewReceipt={viewReceipt} />
    ),
    [avatarOf, currentUserId, edit, viewReceipt]
  );

  const emptyState = (
    <div className="py-10 text-center bg-white rounded-3xl border border-slate-100 px-6">
      <div className="w-12 h-12 bg-slate-100 rounded-full flex items-center justify-center mx-auto mb-3 text-slate-500">
        <Receipt className="w-6 h-6" />
      </div>
      <p className="text-base font-semibold text-slate-800">{hasAny ? 'Asnjë shpenzim këtë muaj' : 'Asnjë shpenzim ende'}</p>
      <p className="text-sm text-slate-500 mt-1">{hasAny ? 'Ndërroni muajin ose filtrin.' : 'Shtypni butonin "+ Shto" për shpenzimin e parë të banesës.'}</p>
    </div>
  );

  const shared = { data, month, monthlyTotal, household, currentUserId, avatarOf, members, renderExpense, emptyState, onNavigate: navigate, onBack: goBack, showToast, v2, user };

  return (
    <div className="flex flex-col h-full bg-slate-50 relative">
      {toast && (
        <div
          role="status"
          className={`absolute top-16 left-4 right-4 z-50 text-white text-sm font-semibold py-3 px-4 rounded-2xl shadow-lg flex items-center space-x-2 animate-in fade-in slide-in-from-top-2 duration-200 ${toast.type === 'error' ? 'bg-rose-600' : 'bg-slate-900'}`}
        >
          {toast.type === 'error' ? <AlertTriangle className="w-4 h-4 shrink-0" /> : <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" />}
          <span>{toast.message}</span>
        </div>
      )}

      {/* Header: avatari majtas, përshëndetja + data në mes, njoftimet ose kërkimi djathtas */}
      <header className="px-4 sm:px-5 pt-4 pb-2 bg-slate-50 z-20 flex items-center shrink-0">
        <button onClick={() => navigate('settings')} className="shrink-0 rounded-full hover:ring-4 hover:ring-[#fdba74]/40 transition-shadow cursor-pointer" aria-label="Cilësimet e profilit" title={user.name}>
          <Avatar name={user.name} url={user.avatar_url || avatarOf[currentUserId]} className="w-11 h-11 text-sm font-black" tone="bg-[#fdba74] text-[#0f172a]" />
        </button>
        <div className="flex-1 min-w-0 mx-3 text-center">
          <p className="text-base font-bold text-slate-900 truncate">Përshëndetje, {user.name.split(' ')[0]}</p>
          <p className="text-xs text-slate-500 truncate">
            Sot {formatDateSq(new Date(), { year: false })} · {household.name}
          </p>
        </div>
        <div className="flex gap-1.5 shrink-0">
          {v2 && (
            <button onClick={() => navigate('notifications')} className="relative w-11 h-11 rounded-full border border-slate-200 text-slate-900 hover:bg-slate-100 flex items-center justify-center cursor-pointer" aria-label={unread ? `Njoftimet (${unread} të palexuara)` : 'Njoftimet'}>
              <Bell className="w-5 h-5" />
              {unread > 0 && <span className="absolute -top-1 -right-1 min-w-[20px] h-5 px-1 rounded-full bg-orange-500 text-[#ffffff] text-[11px] font-bold flex items-center justify-center">{unread > 99 ? '99+' : unread}</span>}
            </button>
          )}
          <button onClick={() => navigate('expenses')} className="w-11 h-11 rounded-full border border-slate-200 text-slate-900 hover:bg-slate-100 flex items-center justify-center cursor-pointer" aria-label="Të gjitha shpenzimet" title="Të gjitha shpenzimet">
            <Search className="w-5 h-5" />
          </button>
        </div>
      </header>
      <SyncStatus onOpen={openSync} />

      <div ref={contentRef} data-testid="content" className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain px-4 sm:px-5 py-4 pb-32">
        {data.error && <Notice title="Vërejtje për lidhjen">{data.error}</Notice>}
        {!LazyTab && <SavedAtNote savedAt={data.savedAt} />}
        {LazyTab ? (
          <Suspense fallback={<Skeleton />}>
            <LazyTab {...shared} />
          </Suspense>
        ) : data.loading ? (
          <Skeleton />
        ) : tab === 'expenses' ? (
          <ExpensesTab {...shared} />
        ) : tab === 'settings' ? (
          <SettingsTab {...shared} onLogout={onLogout} onLeftHousehold={onLeftHousehold} onProfileChanged={onProfileChanged} />
        ) : (
          <HomeTab {...shared} showTools={v2} onOpenReport={() => setReportOpen(true)} />
        )}
      </div>

      {/* Tab bar i poshtëm: Dashboard · Shto · Cilësimet (gjithmonë i dukshëm) */}
      <Navigation active={tab === 'settings' ? 'settings' : 'home'} onNavigate={navigate} onAdd={add} />

      {formOpen && (
        <div className="absolute inset-0 z-40">
          <AddExpenseScreen key={routeKey} onBack={goBack} onSaved={handleSaved} currentUserId={currentUserId} household={household} members={members} expenseToEdit={routeData || null} />
        </div>
      )}

      <DeleteConfirmModal isOpen={Boolean(toDelete)} toTrash={v2} onClose={() => setToDelete(null)} onConfirm={confirmDelete} expense={toDelete} loading={deleting} />
      {reportOpen && (
        <Suspense fallback={null}>
          <ReportModal onClose={() => setReportOpen(false)} household={household} v2={v2} />
        </Suspense>
      )}
      <ReceiptViewer url={receipt?.url} title={receipt?.title} onClose={closeReceipt} />
    </div>
  );
}
