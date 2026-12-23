import React, { useState, useEffect } from 'react';
import { X, Download, FileText, CheckCircle2, ArrowRight } from 'lucide-react';
import { expenseApi } from '../api/expenseApi';
import { exportFile } from '../services/exportFile';
import { formatEuro, formatDateSq, expenseDateOf } from '../utils/balances';
import Modal from './Modal';

// Modeli i eksportit: të njëjtat shifra që shihen në ekran
const exportModel = (report, name) => ({
  title: 'Raporti i Barazimit',
  subtitle: [`Banesa: ${name}`, `Gjendja më ${formatDateSq(new Date())} (borxhet mbulojnë gjithë historikun)`, `Totali: ${formatEuro(report.totalAmount)} · ${report.memberCount} anëtarë · ${formatEuro(report.perPersonAverage)} për person`],
  sections: [
    {
      name: 'Anëtarët',
      columns: [{ label: 'Anëtari', type: 'text' }, { label: 'Ka paguar', type: 'money' }, { label: 'Pjesa e tij', type: 'money' }, { label: 'Bilanci', type: 'money' }],
      rows: report.members.map((m) => [m.name, m.paid, m.owed, m.netBalance])
    },
    {
      name: 'Kush i detyrohet kujt',
      columns: [{ label: 'Kush paguan', type: 'text' }, { label: 'Kujt', type: 'text' }, { label: 'Shuma', type: 'money' }],
      rows: report.settlements.map((s) => [s.from, s.to, s.amount])
    },
    {
      name: `Shpenzimet e përbashkëta, ${report.month}`,
      columns: [{ label: 'Data', type: 'text' }, { label: 'Titulli', type: 'text' }, { label: 'Kategoria', type: 'text' }, { label: 'Pagoi', type: 'text' }, { label: 'Shuma', type: 'money' }],
      rows: report.expenses.map((e) => [formatDateSq(expenseDateOf(e)), e.title, e.category, e.paid_by_name, e.total_amount])
    }
  ]
});

export default function ReportModal({ onClose, household, v2 }) {
  const [loading, setLoading] = useState(true);
  const [report, setReport] = useState(null);
  const [group, setGroup] = useState(null);
  const [error, setError] = useState(null);
  const [pdfBusy, setPdfBusy] = useState(false);

  useEffect(() => {
    let active = true;
    expenseApi
      .getGroupReport(household, { v2 })
      .then((res) => {
        if (!active) return;
        setReport(res.report);
        setGroup(res.group);
      })
      .catch(() => active && setError('Dështoi ngarkimi i raportit të grupit.'))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [household, v2]);

  const handleDownloadPdf = async () => {
    if (!report || pdfBusy) return;
    try {
      setPdfBusy(true);
      await exportFile('pdf', exportModel(report, household.name), `Raporti_Barazimit_${report.month}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setPdfBusy(false);
    }
  };

  return (
    <Modal isOpen onClose={onClose} size="lg" labelledBy="report-title" className="flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="px-5 sm:px-6 py-4 bg-slate-50 border-b border-slate-100 flex justify-between items-center">
          <div className="flex items-center space-x-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-indigo-100 flex items-center justify-center text-indigo-600">
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <h2 id="report-title" className="text-xl font-extrabold tracking-tight text-slate-900">Raporti i Barazimit</h2>
              <p className="text-xs text-slate-500">{group?.name || 'Banesa'} • gjendja deri sot</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-slate-200 hover:bg-slate-300 flex items-center justify-center text-slate-600 transition-colors shrink-0 ml-3 cursor-pointer"
            aria-label="Mbyll"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-5 space-y-5">
          {loading ? (
            <div className="py-12 text-center">
              <div className="inline-block w-8 h-8 border-[3px] border-indigo-600 border-t-transparent rounded-full animate-spin"></div>
              <p className="text-xs text-slate-500 mt-2 font-medium">Duke përgatitur raportin...</p>
            </div>
          ) : error ? (
            <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl text-rose-700 text-xs">
              {error}
            </div>
          ) : report ? (
            <>
              {/* 1. Statistikat Kryesore */}
              <div className="grid grid-cols-3 gap-2">
                <div className="bg-indigo-50 border border-indigo-100 rounded-2xl p-3 text-center">
                  <span className="text-[10px] sm:text-xs font-bold text-indigo-600 uppercase block mb-0.5 leading-tight">
                    Totali Faturave
                  </span>
                  <span className="text-base font-black text-indigo-900">
                    {formatEuro(report.totalAmount)}
                  </span>
                </div>

                <div className="bg-purple-50 border border-purple-100 rounded-2xl p-3 text-center">
                  <span className="text-[10px] sm:text-xs font-bold text-purple-600 uppercase block mb-0.5 leading-tight">
                    Anëtarë
                  </span>
                  <span className="text-base font-black text-purple-900">
                    {report.memberCount} vetë
                  </span>
                </div>

                <div className="bg-emerald-50 border border-emerald-100 rounded-2xl p-3 text-center">
                  <span className="text-[10px] sm:text-xs font-bold text-emerald-600 uppercase block mb-0.5 leading-tight">
                    Pjesa për person
                  </span>
                  <span className="text-base font-black text-emerald-900">
                    {formatEuro(report.perPersonAverage)}
                  </span>
                </div>
              </div>

              {/* 2. Zgjidhja e Borxheve: Kush i detyrohet kujt? */}
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
                <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider mb-2.5 flex items-center">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 mr-1.5" />
                  Kush duhet t'i japë kujt dhe sa:
                </h4>

                {report.settlements.length === 0 ? (
                  <p className="text-xs text-slate-500 italic">
                    Të gjitha llogaritë mes anëtarëve janë plotësisht të barazuara!
                  </p>
                ) : (
                  <div className="space-y-2">
                    {report.settlements.map((s, idx) => (
                      <div
                        key={idx}
                        className="bg-white border border-slate-200 rounded-xl p-2.5 flex items-center justify-between text-xs"
                      >
                        <div className="flex items-center space-x-2 font-medium text-slate-800 min-w-0 mr-2">
                          <span className="font-bold text-rose-600">{s.from}</span>
                          <ArrowRight className="w-3.5 h-3.5 text-slate-500" />
                          <span className="font-bold text-emerald-600">{s.to}</span>
                        </div>
                        <span className="font-black text-slate-900 bg-slate-100 px-2 py-1 rounded-lg">
                          {formatEuro(s.amount)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 3. Tabela e Pagesave Individuale */}
              <div>
                <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                  Sa ka paguar secili anëtar:
                </h4>
                <div className="border border-slate-200 rounded-2xl overflow-x-auto text-xs">
                  <table className="w-full text-left">
                    <thead className="bg-slate-100 text-slate-600 font-bold border-b border-slate-200">
                      <tr>
                        <th className="py-2.5 px-3">Anëtari</th>
                        <th className="py-2.5 px-2 text-right">Ka Paguar</th>
                        <th className="py-2.5 px-2 text-right">Pjesa</th>
                        <th className="py-2.5 px-3 text-right">Bilanci</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {report.members.map((m) => (
                        <tr key={m.userId} className="hover:bg-slate-50">
                          <td className="py-2.5 px-3 font-semibold text-slate-800">{m.name}</td>
                          <td className="py-2.5 px-2 text-right text-slate-600">{formatEuro(m.paid)}</td>
                          <td className="py-2.5 px-2 text-right text-slate-600">{formatEuro(m.owed)}</td>
                          <td
                            className={`py-2.5 px-3 text-right font-bold ${
                              m.netBalance > 0
                                ? 'text-emerald-600'
                                : m.netBalance < 0
                                ? 'text-rose-600'
                                : 'text-slate-500'
                            }`}
                          >
                            {formatEuro(m.netBalance, { sign: true })}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          ) : null}
        </div>

        {/* Modal Footer (Buttons) */}
        <div className="px-5 sm:px-6 py-4 bg-slate-50 border-t border-slate-100 grid grid-cols-2 gap-3">
          <button
            onClick={onClose}
            className="py-3 rounded-2xl border border-slate-200 bg-white hover:bg-slate-100 text-sm font-bold text-slate-700 transition-colors cursor-pointer"
          >
            Mbyll
          </button>

          <button
            onClick={handleDownloadPdf}
            disabled={loading || !report || pdfBusy}
            className="py-3 rounded-2xl bg-orange-500 hover:bg-orange-600 text-white text-sm font-bold flex items-center justify-center space-x-1.5 shadow-md shadow-orange-500/30 transition-all active:scale-95 disabled:opacity-50 cursor-pointer"
          >
            {pdfBusy ? (
              <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
            ) : (
              <Download className="w-4 h-4" />
            )}
            <span>{pdfBusy ? 'Duke përgatitur...' : 'Shkarko PDF'}</span>
          </button>
        </div>
    </Modal>
  );
}
