import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  Archive,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronRight,
  CloudDownload,
  Download,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { UserRole } from '../../lib/authClient';
import { HeaderPortal } from '../../lib/headerPortal';
import { usePrintPageStyle } from '../../lib/printPageStyle';
import {
  computeReceiptTotals,
  computeZReportsSummary,
  createEmptyDraft,
  DENOMINATION_DEFS,
  formatRuDecimal2,
  formatRuMoneyInt,
  getTodayIsoLocal,
  isoDateToRu,
  parseRuDecimalInput,
} from './cashierEngine';
import { CashierReceiptSheet } from './CashierReceiptSheet';
import {
  CashierReconcileResult,
  createCashierReceipt,
  deleteCashierReceipt,
  loadCashierArchive,
  markCashierReceiptPrinted,
  reconcileCashierWithStation,
  updateCashierReceipt,
} from './storageClient';
import {
  CashierReceiptDraft,
  CashierReceiptRecord,
  CashierSubView,
  DenominationKey,
  ZReportRow,
} from './types';

interface CashierModuleProps {
  activeSubView: CashierSubView;
  onSelectSubView: (sub: CashierSubView) => void;
  userRole: UserRole;
  liveRefreshTick?: number;
  onReceiptsSync?: (receipts: CashierReceiptRecord[]) => void;
  onMetaChange?: (meta: {
    archiveCount: number;
    todayTotal: number;
    storageMode: 'server' | 'browser';
  }) => void;
}

function formatCreatedAtRu(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const CashierModule: React.FC<CashierModuleProps> = ({
  activeSubView,
  onSelectSubView,
  userRole,
  liveRefreshTick,
  onReceiptsSync,
  onMetaChange,
}) => {
  const [receipts, setReceipts] = useState<CashierReceiptRecord[]>([]);
  const [cashierSuggestions, setCashierSuggestions] = useState<string[]>([]);
  const [storageMode, setStorageMode] = useState<'server' | 'browser'>('server');
  const [loading, setLoading] = useState<boolean>(true);

  const [draft, setDraft] = useState<CashierReceiptDraft>(() => createEmptyDraft(''));
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showZReports, setShowZReports] = useState<boolean>(false);
  const [zInputStrings, setZInputStrings] = useState<string[]>([]);

  const [saving, setSaving] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Archive filters & selection
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [filterCashier, setFilterCashier] = useState<string>('all');
  const [filterDateFrom, setFilterDateFrom] = useState<string>('');
  const [filterDateTo, setFilterDateTo] = useState<string>('');
  const [selectedArchiveId, setSelectedArchiveId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [summaryMonth, setSummaryMonth] = useState<string>(() => getTodayIsoLocal().slice(0, 7));

  // Cross-module reconciliation (Equipment Journal + Shift Schedule + Shelf cash)
  const [reconcileData, setReconcileData] = useState<CashierReconcileResult | null>(null);
  const [reconcileLoadingShelf, setReconcileLoadingShelf] = useState(false);

  // Target receipt currently rendered in the print-only sheet
  const [printTarget, setPrintTarget] = useState<CashierReceiptDraft | null>(null);

  usePrintPageStyle('portrait', '10mm 12mm');

  // Input refs for smooth Enter / ArrowUp / ArrowDown numpad navigation
  const safeBagInputRef = useRef<HTMLInputElement>(null);
  const denomInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const flashSuccess = useCallback((msg: string) => {
    setErrorMsg(null);
    setSuccessMsg(msg);
    window.setTimeout(() => {
      setSuccessMsg((curr) => (curr === msg ? null : curr));
    }, 4500);
  }, []);

  const refreshArchive = useCallback(async () => {
    setLoading(true);
    try {
      const loaded = await loadCashierArchive();
      setReceipts(loaded.receipts);
      setCashierSuggestions(loaded.cashiers);
      setStorageMode(loaded.storageMode);
      setSelectedArchiveId((prev) => {
        if (prev && loaded.receipts.some((r) => r.id === prev)) return prev;
        return loaded.receipts[0]?.id ?? null;
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshArchive();
  }, [refreshArchive]);

  // Silent reload on LAN SSE updates from other workstations
  const prevLiveTickRef = useRef<number>(liveRefreshTick ?? 0);
  useEffect(() => {
    const tick = liveRefreshTick ?? 0;
    if (tick === prevLiveTickRef.current) return;
    prevLiveTickRef.current = tick;
    void refreshArchive();
  }, [liveRefreshTick, refreshArchive]);

  // Lightweight local reconciliation against Equipment Journal + Shift Schedule on handoverDate change
  useEffect(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.handoverDate)) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await reconcileCashierWithStation({
          handoverDate: draft.handoverDate,
          shiftKind: 'all',
          fetchShelf: false,
        });
        if (!cancelled) setReconcileData(res);
      } catch {
        // Non-blocking
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [draft.handoverDate]);

  const handleFetchShelfCash = useCallback(async () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.handoverDate)) return;
    setReconcileLoadingShelf(true);
    try {
      const res = await reconcileCashierWithStation({
        handoverDate: draft.handoverDate,
        shiftKind: 'all',
        fetchShelf: true,
      });
      setReconcileData(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Ошибка запроса наличных из Shelf.');
    } finally {
      setReconcileLoadingShelf(false);
    }
  }, [draft.handoverDate]);

  const availableMonths = useMemo(() => {
    const set = new Set<string>([getTodayIsoLocal().slice(0, 7)]);
    for (const r of receipts) {
      if (r.handoverDate && r.handoverDate.length >= 7) {
        set.add(r.handoverDate.slice(0, 7));
      }
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [receipts]);

  const monthlySummary = useMemo(() => {
    const items = receipts.filter((r) => r.handoverDate.startsWith(summaryMonth));
    let total = 0;
    let banknotes = 0;
    let coins = 0;
    let zDiffTotal = 0;
    let zCheckedCount = 0;
    for (const r of items) {
      total += r.totalAmount;
      banknotes += r.banknotesTotal;
      coins += r.coinsTotal;
      if (r.zReports && r.zReports.length > 0) {
        const z = computeZReportsSummary(r.zReports, r.totalAmount);
        if (z.activeRows.length > 0) {
          zDiffTotal += z.discrepancy;
          zCheckedCount += 1;
        }
      }
    }
    return {
      count: items.length,
      total,
      banknotes,
      coins,
      zDiffTotal: Math.round(zDiffTotal * 100) / 100,
      zCheckedCount,
    };
  }, [receipts, summaryMonth]);

  useEffect(() => {
    onReceiptsSync?.(receipts);
    const todayIso = getTodayIsoLocal();
    const todayTotal = receipts
      .filter((r) => r.handoverDate === todayIso)
      .reduce((acc, r) => acc + r.totalAmount, 0);
    onMetaChange?.({
      archiveCount: receipts.length,
      todayTotal,
      storageMode,
    });
  }, [receipts, storageMode, onMetaChange, onReceiptsSync]);

  // Clear print target after printing completes
  useEffect(() => {
    const handleAfterPrint = () => {
      setPrintTarget(null);
    };
    window.addEventListener('afterprint', handleAfterPrint);
    return () => window.removeEventListener('afterprint', handleAfterPrint);
  }, []);

  const triggerPrintSheet = useCallback((receiptToPrint: CashierReceiptDraft) => {
    setPrintTarget(receiptToPrint);
    window.requestAnimationFrame(() => {
      window.setTimeout(() => {
        window.print();
      }, 60);
    });
  }, []);

  const totals = useMemo(() => computeReceiptTotals(draft.counts), [draft.counts]);
  const zSummary = useMemo(
    () => computeZReportsSummary(draft.zReports, totals.totalAmount),
    [draft.zReports, totals.totalAmount]
  );

  const handleCountChange = (key: DenominationKey, rawValue: string) => {
    const digitsOnly = rawValue.replace(/[^\d]/g, '');
    const parsed = digitsOnly === '' ? 0 : Math.min(1_000_000, parseInt(digitsOnly, 10));
    setDraft((prev) => ({
      ...prev,
      counts: {
        ...prev.counts,
        [key]: Number.isFinite(parsed) ? parsed : 0,
      },
    }));
  };

  const handleDenomKeyDown = (idx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === 'ArrowDown') {
      e.preventDefault();
      const nextDef = DENOMINATION_DEFS[idx + 1];
      if (nextDef) {
        const nextEl = denomInputRefs.current[nextDef.key];
        nextEl?.focus();
        nextEl?.select();
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prevDef = DENOMINATION_DEFS[idx - 1];
      if (prevDef) {
        const prevEl = denomInputRefs.current[prevDef.key];
        prevEl?.focus();
        prevEl?.select();
      } else {
        safeBagInputRef.current?.focus();
      }
    }
  };

  const handleAddZReportRow = () => {
    if (draft.zReports.length >= 6) return;
    setDraft((prev) => ({
      ...prev,
      zReports: [...prev.zReports, { number: '', exactAmount: 0, roundedAmount: 0 }],
    }));
    setZInputStrings((prev) => [...prev, '']);
  };

  const handleUpdateZRow = (idx: number, field: 'number' | 'exactAmount', raw: string) => {
    if (field === 'exactAmount') {
      setZInputStrings((prev) => {
        const copy = [...prev];
        copy[idx] = raw;
        return copy;
      });
    }
    setDraft((prev) => {
      const next = [...prev.zReports];
      const cur: ZReportRow = next[idx] || { number: '', exactAmount: 0, roundedAmount: 0 };
      if (field === 'number') {
        next[idx] = { ...cur, number: raw.slice(0, 24) };
      } else {
        const exact = parseRuDecimalInput(raw);
        next[idx] = {
          ...cur,
          exactAmount: exact,
          roundedAmount: exact > 0 ? Math.ceil(exact) : 0,
        };
      }
      return { ...prev, zReports: next };
    });
  };

  const handleRemoveZRow = (idx: number) => {
    setDraft((prev) => ({
      ...prev,
      zReports: prev.zReports.filter((_, i) => i !== idx),
    }));
    setZInputStrings((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleResetForm = () => {
    setEditingId(null);
    setDraft(createEmptyDraft(draft.cashierName));
    setZInputStrings([]);
    setShowZReports(false);
    setErrorMsg(null);
  };

  const validateBeforeSave = (): string | null => {
    if (draft.cashierName.trim().length < 2) {
      return 'Выберите или введите ФИО кассира.';
    }
    if (!draft.safeBagNumber.trim()) {
      return 'Укажите номер сейфпакета.';
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.handoverDate)) {
      return 'Укажите корректную дату сдачи.';
    }
    if (totals.totalAmount <= 0) {
      return 'Введите количество купюр или монет (итоговая сумма равна 0).';
    }
    return null;
  };

  const handleSaveReceipt = async (andPrint: boolean) => {
    setErrorMsg(null);
    const validationErr = validateBeforeSave();
    if (validationErr) {
      setErrorMsg(validationErr);
      return;
    }

    setSaving(true);
    try {
      const cleanedDraft: CashierReceiptDraft = {
        ...draft,
        cashierName: draft.cashierName.trim().replace(/\s+/g, ' '),
        safeBagNumber: draft.safeBagNumber.trim().replace(/\s+/g, ''),
        zReports: draft.zReports.filter(
          (r) => r.number.trim().length > 0 || r.exactAmount > 0
        ),
      };

      const res = editingId
        ? await updateCashierReceipt(editingId, cleanedDraft, andPrint)
        : await createCashierReceipt(cleanedDraft, andPrint);

      const saved = res.receipt;
      setStorageMode(res.storageMode);
      setReceipts((prev) => {
        const filtered = prev.filter((r) => r.id !== saved.id);
        return [saved, ...filtered].sort((a, b) =>
          a.handoverDate !== b.handoverDate
            ? b.handoverDate.localeCompare(a.handoverDate)
            : b.createdAt.localeCompare(a.createdAt)
        );
      });
      setSelectedArchiveId(saved.id);
      if (
        !cashierSuggestions.some(
          (c) => c.toLowerCase() === saved.cashierName.toLowerCase()
        )
      ) {
        setCashierSuggestions((prev) => [...prev, saved.cashierName]);
      }

      if (editingId) {
        setEditingId(null);
        flashSuccess(
          `Квитанция №${saved.safeBagNumber} (${formatRuMoneyInt(saved.totalAmount)} ₽) обновлена в архиве.`
        );
      } else {
        flashSuccess(
          `Квитанция №${saved.safeBagNumber} (${formatRuMoneyInt(saved.totalAmount)} ₽) сохранена в архив.`
        );
      }

      if (andPrint) {
        triggerPrintSheet(saved);
      }

      // Reset counts & safe bag number after creating a new receipt so next handover starts fresh
      if (!editingId) {
        setDraft(createEmptyDraft(saved.cashierName));
        setZInputStrings([]);
        setShowZReports(false);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Не удалось сохранить квитанцию в архив.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleLoadIntoEditor = (rec: CashierReceiptRecord) => {
    setEditingId(rec.id);
    setDraft({
      cashierName: rec.cashierName,
      safeBagNumber: rec.safeBagNumber,
      handoverDate: rec.handoverDate,
      counts: { ...rec.counts },
      zReports: (rec.zReports || []).map((z) => ({ ...z })),
      note: rec.note || '',
    });
    setZInputStrings(
      (rec.zReports || []).map((z) =>
        z.exactAmount > 0 ? z.exactAmount.toFixed(2).replace('.', ',') : ''
      )
    );
    setShowZReports((rec.zReports || []).length > 0);
    setErrorMsg(null);
    onSelectSubView('entry');
  };

  const handleReprintArchived = async (rec: CashierReceiptRecord) => {
    triggerPrintSheet(rec);
    const updated = await markCashierReceiptPrinted(rec.id);
    if (updated) {
      setReceipts((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
    }
  };

  const handleDeleteArchived = async (id: string) => {
    setErrorMsg(null);
    try {
      await deleteCashierReceipt(id);
      setReceipts((prev) => {
        const next = prev.filter((r) => r.id !== id);
        if (selectedArchiveId === id) {
          setSelectedArchiveId(next[0]?.id ?? null);
        }
        return next;
      });
      setConfirmDeleteId(null);
      flashSuccess('Квитанция удалена из архива.');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Не удалось удалить квитанцию из архива.'
      );
      setConfirmDeleteId(null);
    }
  };

  const filteredReceipts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return receipts.filter((r) => {
      if (filterCashier !== 'all' && r.cashierName !== filterCashier) return false;
      if (filterDateFrom && r.handoverDate < filterDateFrom) return false;
      if (filterDateTo && r.handoverDate > filterDateTo) return false;
      if (q) {
        const hay = `${r.cashierName} ${r.safeBagNumber} ${isoDateToRu(r.handoverDate)} ${r.totalAmount}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [receipts, searchQuery, filterCashier, filterDateFrom, filterDateTo]);

  const archiveSummary = useMemo(() => {
    let totalAmount = 0;
    let banknotesTotal = 0;
    let coinsTotal = 0;
    for (const r of filteredReceipts) {
      totalAmount += r.totalAmount;
      banknotesTotal += r.banknotesTotal;
      coinsTotal += r.coinsTotal;
    }
    return {
      count: filteredReceipts.length,
      totalAmount,
      banknotesTotal,
      coinsTotal,
    };
  }, [filteredReceipts]);

  const selectedArchivedReceipt = useMemo(() => {
    if (filteredReceipts.length === 0) return null;
    return (
      filteredReceipts.find((r) => r.id === selectedArchiveId) ?? filteredReceipts[0]
    );
  }, [filteredReceipts, selectedArchiveId]);

  const handleExportArchiveExcel = () => {
    if (filteredReceipts.length === 0) return;
    const rows = filteredReceipts.map((r) => ({
      'Дата сдачи': isoDateToRu(r.handoverDate),
      ФИО: r.cashierName,
      '№ сейфпакета': r.safeBagNumber,
      '5000 руб.': r.counts.b5000,
      '2000 руб.': r.counts.b2000,
      '1000 руб.': r.counts.b1000,
      '500 руб.': r.counts.b500,
      '200 руб.': r.counts.b200,
      '100 руб.': r.counts.b100,
      '50 руб.': r.counts.b50,
      '10 руб. (купюра)': r.counts.b10,
      '5 руб. (купюра)': r.counts.b5,
      '10 руб. (монеты)': r.counts.c10,
      '5 руб. (монеты)': r.counts.c5,
      '2 руб. (монеты)': r.counts.c2,
      '1 руб. (монеты)': r.counts.c1,
      'Купюры, ₽': r.banknotesTotal,
      'Монеты, ₽': r.coinsTotal,
      'Итого, ₽': r.totalAmount,
      'Печатей': r.printedCount,
      Создано: formatCreatedAtRu(r.createdAt),
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Архив квитанций');
    XLSX.writeFile(wb, `kvitancii-kassira_${getTodayIsoLocal()}.xlsx`);
  };

  const canDeleteRecord = (rec: CashierReceiptRecord): boolean => {
    if (userRole === 'admin' || userRole === 'manager') return true;
    return rec.createdAt.slice(0, 10) === getTodayIsoLocal();
  };

  const canEditRecord = (rec: CashierReceiptRecord): boolean => {
    if (userRole === 'admin' || userRole === 'manager') return true;
    const today = new Date();
    const minD = new Date(today);
    minD.setDate(minD.getDate() - 3);
    const minIso = `${minD.getFullYear()}-${String(minD.getMonth() + 1).padStart(2, '0')}-${String(minD.getDate()).padStart(2, '0')}`;
    return rec.handoverDate >= minIso;
  };

  const banknotesDefs = DENOMINATION_DEFS.filter((d) => d.kind === 'banknote');
  const coinsDefs = DENOMINATION_DEFS.filter((d) => d.kind === 'coin');

  return (
    <>
      {/* Dedicated Print-Only Receipt Output (A4 Portrait, exact Excel format) */}
      <div className="hidden print:block bg-white text-black">
        <CashierReceiptSheet
          receipt={
            printTarget ??
            (activeSubView === 'archive' && selectedArchivedReceipt
              ? selectedArchivedReceipt
              : draft)
          }
          forPrint
        />
      </div>

      {/* Screen Workspace (hidden during print) */}
      <div className="print:hidden space-y-4">
        {/* Unified Top Header Controls */}
        <HeaderPortal>
          <div className="flex items-center gap-3 min-w-0">
            <div className="inline-flex items-center gap-1 p-1 glass-segmented rounded-xl shrink-0">
              <button
                type="button"
                onClick={() => onSelectSubView('entry')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-all duration-150 whitespace-nowrap ${
                  activeSubView === 'entry'
                    ? 'glass-tab-active'
                    : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                }`}
              >
                <Printer className="w-3.5 h-3.5 shrink-0" />
                Сдача смены
              </button>
              <button
                type="button"
                onClick={() => onSelectSubView('archive')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-all duration-150 whitespace-nowrap ${
                  activeSubView === 'archive'
                    ? 'glass-tab-active'
                    : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                }`}
              >
                <Archive className="w-3.5 h-3.5 shrink-0" />
                Архив
                <span className="font-mono tabular-nums text-[11px] opacity-75">
                  ({receipts.length})
                </span>
              </button>
            </div>

            {activeSubView === 'entry' && (
              <div className="hidden md:flex items-center gap-2 text-xs text-[#5B6470] dark:text-[#A7B0BA] whitespace-nowrap">
                <span>Итого в квитанции:</span>
                <span className="font-mono tabular-nums font-bold text-sm text-[#2E8B3C] dark:text-[#46B958]">
                  {formatRuMoneyInt(totals.totalAmount)} ₽
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {activeSubView === 'entry' ? (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveReceipt(true)}
                className="inline-flex items-center gap-2 px-4 py-1.5 text-xs font-semibold bg-[#E6C800] hover:bg-[#F2D829] text-[#121417] rounded-lg disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
              >
                <Printer className="w-3.5 h-3.5 shrink-0" />
                {saving ? 'Сохранение...' : 'Сохранить и печать'}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={filteredReceipts.length === 0}
                  onClick={handleExportArchiveExcel}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium glass-control text-[#121417] dark:text-[#F3F5F7] hover:bg-white/90 dark:hover:bg-white/[0.1] rounded-lg disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5 shrink-0" />
                  Excel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleResetForm();
                    onSelectSubView('entry');
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-[#E6C800] hover:bg-[#F2D829] text-[#121417] rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  Новая квитанция
                </button>
              </>
            )}
          </div>
        </HeaderPortal>

        {/* Feedback Banners */}
        {errorMsg && (
          <div className="glass-banner-danger rounded-xl px-4 py-2.5 flex items-center justify-between gap-3 text-xs font-medium text-[#DC2626] dark:text-[#FCA5A5]">
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="p-0.5 hover:opacity-75"
              aria-label="Скрыть ошибку"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {successMsg && (
          <div className="glass-banner-ok rounded-xl px-4 py-2.5 flex items-center justify-between gap-3 text-xs font-medium text-[#2E8B3C] dark:text-[#46B958]">
            <span className="inline-flex items-center gap-2">
              <Check className="w-3.5 h-3.5 shrink-0" />
              {successMsg}
            </span>
            <button
              type="button"
              onClick={() => setSuccessMsg(null)}
              className="p-0.5 hover:opacity-75"
              aria-label="Скрыть уведомление"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* ====================================================================
            VIEW 1: CASHIER SHIFT HANDOVER ENTRY (Compact Single-Screen Layout)
           ==================================================================== */}
        {activeSubView === 'entry' && (
          <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_384px] gap-4 items-start">
            {/* Left: Compact Data Entry Form */}
            <section className="glass-card-dense rounded-2xl p-3.5 space-y-3">
              {/* Edit Mode Notice */}
              {editingId && (
                <div className="glass-banner-warn rounded-lg px-3 py-1.5 flex items-center justify-between gap-3 text-xs">
                  <span className="font-medium text-[#121417] dark:text-[#F3F5F7]">
                    Редактирование квитанции из архива
                  </span>
                  <button
                    type="button"
                    onClick={handleResetForm}
                    className="text-xs font-semibold text-[#121417] dark:text-[#E6C800] hover:underline whitespace-nowrap"
                  >
                    Отменить и создать новую
                  </button>
                </div>
              )}

              {/* Header Fields: ФИО, № сейфпакета, Дата сдачи + Quick Select */}
              <div className="space-y-2">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label
                      htmlFor="cashier-fio-input"
                      className="block text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-0.5"
                    >
                      ФИО кассира
                    </label>
                    <input
                      id="cashier-fio-input"
                      type="text"
                      list="cashier-names-datalist"
                      value={draft.cashierName}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, cashierName: e.target.value }))
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          safeBagInputRef.current?.focus();
                        }
                      }}
                      placeholder="Фамилия И.О."
                      className="w-full px-2.5 py-1.5 text-xs font-medium bg-white dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg text-[#121417] dark:text-[#F3F5F7] focus:outline-none focus:border-[#E6C800] focus:ring-2 focus:ring-[#E6C800]/25"
                    />
                    <datalist id="cashier-names-datalist">
                      {cashierSuggestions.map((name) => (
                        <option key={name} value={name} />
                      ))}
                    </datalist>
                  </div>

                  <div>
                    <label
                      htmlFor="cashier-safebag-input"
                      className="block text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-0.5"
                    >
                      № сейфпакета
                    </label>
                    <input
                      ref={safeBagInputRef}
                      id="cashier-safebag-input"
                      type="text"
                      inputMode="numeric"
                      value={draft.safeBagNumber}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, safeBagNumber: e.target.value }))
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          const first = denomInputRefs.current.b5000;
                          first?.focus();
                          first?.select();
                        }
                      }}
                      placeholder="97194753"
                      className="w-full px-2.5 py-1.5 text-xs font-mono font-semibold tabular-nums bg-white dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg text-[#DC2626] dark:text-[#F87171] placeholder:text-[#94A3B8] placeholder:font-normal focus:outline-none focus:border-[#E6C800] focus:ring-2 focus:ring-[#E6C800]/25"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="cashier-date-input"
                      className="block text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-0.5"
                    >
                      Дата сдачи
                    </label>
                    <input
                      id="cashier-date-input"
                      type="date"
                      value={draft.handoverDate}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, handoverDate: e.target.value }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg text-[#121417] dark:text-[#F3F5F7] focus:outline-none focus:border-[#E6C800] focus:ring-2 focus:ring-[#E6C800]/25"
                    />
                  </div>
                </div>

                {/* One-tap Cashier Quick Selector */}
                {cashierSuggestions.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-[11px] text-[#7A8491] dark:text-[#8E97A4] mr-1">
                      Кассир:
                    </span>
                    {cashierSuggestions.slice(0, 6).map((name) => {
                      const active =
                        draft.cashierName.trim().toLowerCase() === name.toLowerCase();
                      return (
                        <button
                          key={name}
                          type="button"
                          onClick={() => {
                            setDraft((prev) => ({ ...prev, cashierName: name }));
                            if (!draft.safeBagNumber) {
                              safeBagInputRef.current?.focus();
                            }
                          }}
                          className={`px-2 py-0.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                            active
                              ? 'bg-[#121417] dark:bg-[#E6C800] text-white dark:text-[#121417]'
                              : 'bg-[#ECEFF2] dark:bg-[#23282F] text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                          }`}
                        >
                          {name}
                        </button>
                      );
                    })}
                    {reconcileData?.plannedFiller && (
                      <button
                        type="button"
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            cashierName: reconcileData.plannedFiller || prev.cashierName,
                          }))
                        }
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-md bg-[#FDF8D6] dark:bg-[#2E2B14] text-[#92400E] dark:text-[#E6C800] border border-[#E6C800]/50 hover:bg-[#E6C800] hover:text-[#121417] transition-colors whitespace-nowrap"
                        title="Подставить наполнителя из Графика смен"
                      >
                        <CalendarClock className="w-3 h-3" />
                        По графику: {reconcileData.plannedFiller}
                      </button>
                    )}
                  </div>
                )}

                {/* Cross-Module Reconciliation Strip (Equipment Journal + Shelf Cash) */}
                {reconcileData && (
                  <div className="pt-1.5 border-t border-[#ECEFF2] dark:border-[#262C36] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[#5B6470] dark:text-[#A7B0BA] font-mono tabular-nums">
                      <span>
                        Журнал ({isoDateToRu(reconcileData.handoverDate)}):{' '}
                        <strong className="text-[#121417] dark:text-[#F3F5F7]">
                          {reconcileData.journalCashM3 !== null
                            ? `${formatRuDecimal2(reconcileData.journalCashM3)} м³ нал.`
                            : 'нет данных'}
                        </strong>
                      </span>
                      {reconcileData.shelfCashRub !== null && (
                        <>
                          <span>
                            Shelf нал.:{' '}
                            <strong className="text-[#121417] dark:text-[#F3F5F7]">
                              {formatRuDecimal2(reconcileData.shelfCashRub)} ₽
                            </strong>
                            {reconcileData.shelfCashM3 !== null
                              ? ` (${formatRuDecimal2(reconcileData.shelfCashM3)} м³)`
                              : ''}
                          </span>
                          {totals.totalAmount > 0 && (() => {
                            const delta = Math.round((totals.totalAmount - reconcileData.shelfCashRub) * 100) / 100;
                            const isOk = Math.abs(delta) <= 50;
                            return (
                              <span
                                className={`font-semibold ${
                                  isOk
                                    ? 'text-[#2E8B3C] dark:text-[#46B958]'
                                    : 'text-[#DC2626] dark:text-[#F87171]'
                                }`}
                              >
                                {delta > 0 ? '+' : ''}
                                {formatRuDecimal2(delta)} ₽ к Shelf
                              </span>
                            );
                          })()}
                        </>
                      )}
                      {reconcileData.shelfError && (
                        <span className="text-[#DC2626] dark:text-[#FCA5A5] font-sans">
                          {reconcileData.shelfError}
                        </span>
                      )}
                    </div>

                    {reconcileData.shelfConfigured && (
                      <button
                        type="button"
                        disabled={reconcileLoadingShelf}
                        onClick={() => void handleFetchShelfCash()}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-[#121417] dark:text-[#F3F5F7] bg-[#F4F5F7] dark:bg-[#23282F] hover:bg-[#E6C800] hover:text-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg disabled:opacity-50 transition-colors whitespace-nowrap"
                      >
                        <CloudDownload className="w-3 h-3" />
                        {reconcileLoadingShelf ? 'Запрос Shelf...' : 'Сверить нал. с Shelf'}
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Side-by-Side Compact Entry Grid: Banknotes (Left) | Coins + Summary & Actions (Right) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-start">
                {/* Banknotes Table (9 compact rows) */}
                <div className="border border-[#D4DAE1] dark:border-[#3A414B] rounded-xl overflow-hidden bg-white/80 dark:bg-[#161A20]/80">
                  <table className="w-full border-collapse">
                    <thead>
                      <tr className="bg-[#F4F5F7] dark:bg-[#1E232B] border-b border-[#D4DAE1] dark:border-[#3A414B] text-[11px] font-semibold text-[#5B6470] dark:text-[#A7B0BA]">
                        <th className="text-left py-1.5 px-2.5">Купюры</th>
                        <th className="text-center py-1.5 px-2 w-[96px]">Штук</th>
                        <th className="text-right py-1.5 px-2.5 font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                          {formatRuMoneyInt(totals.banknotesTotal)} ₽
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#ECEFF2] dark:divide-[#262C36]">
                      {banknotesDefs.map((def, idx) => {
                        const qty = draft.counts[def.key] || 0;
                        const sum = qty * def.value;
                        return (
                          <tr
                            key={def.key}
                            className="hover:bg-[#FDF8D6]/35 dark:hover:bg-[#2E2B14]/25 transition-colors"
                          >
                            <td className="py-1 px-2.5 whitespace-nowrap">
                              <span
                                className={`font-mono tabular-nums text-xs font-semibold ${
                                  def.isRedBanknote
                                    ? 'text-[#DC2626] dark:text-[#F87171]'
                                    : 'text-[#121417] dark:text-[#F3F5F7]'
                                }`}
                              >
                                {def.value} руб.
                              </span>
                              {def.isRedBanknote && (
                                <span className="ml-1.5 text-[10px] font-semibold text-[#DC2626] dark:text-[#F87171]">
                                  куп.
                                </span>
                              )}
                            </td>
                            <td className="py-0.5 px-1.5">
                              <input
                                ref={(el) => {
                                  denomInputRefs.current[def.key] = el;
                                }}
                                type="text"
                                inputMode="numeric"
                                aria-label={`Количество купюр ${def.value} руб.`}
                                value={qty > 0 ? String(qty) : ''}
                                onChange={(e) => handleCountChange(def.key, e.target.value)}
                                onKeyDown={(e) => handleDenomKeyDown(idx, e)}
                                placeholder="0"
                                className="w-full text-center font-mono tabular-nums text-xs font-semibold py-1 px-2 bg-white dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7] placeholder:text-[#B8C0CA] dark:placeholder:text-[#4B5360] focus:outline-none focus:border-[#E6C800] focus:ring-2 focus:ring-[#E6C800]/25"
                              />
                            </td>
                            <td
                              className={`py-1 px-2.5 text-right font-mono tabular-nums text-xs whitespace-nowrap ${
                                sum > 0
                                  ? 'font-semibold text-[#121417] dark:text-[#F3F5F7]'
                                  : 'text-[#9AA3AE] dark:text-[#5B6470]'
                              }`}
                            >
                              {formatRuMoneyInt(sum)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Right Sub-Column: Coins Table (4 rows) + Total + Actions */}
                <div className="space-y-3">
                  <div className="border border-[#D4DAE1] dark:border-[#3A414B] rounded-xl overflow-hidden bg-white/80 dark:bg-[#161A20]/80">
                    <table className="w-full border-collapse">
                      <thead>
                        <tr className="bg-[#F4F5F7] dark:bg-[#1E232B] border-b border-[#D4DAE1] dark:border-[#3A414B] text-[11px] font-semibold text-[#5B6470] dark:text-[#A7B0BA]">
                          <th className="text-left py-1.5 px-2.5">Монеты</th>
                          <th className="text-center py-1.5 px-2 w-[96px]">Штук</th>
                          <th className="text-right py-1.5 px-2.5 font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                            {formatRuMoneyInt(totals.coinsTotal)} ₽
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#ECEFF2] dark:divide-[#262C36]">
                        {coinsDefs.map((def, coinIdx) => {
                          const overallIdx = banknotesDefs.length + coinIdx;
                          const qty = draft.counts[def.key] || 0;
                          const sum = qty * def.value;
                          return (
                            <tr
                              key={def.key}
                              className="hover:bg-[#FDF8D6]/35 dark:hover:bg-[#2E2B14]/25 transition-colors"
                            >
                              <td className="py-1 px-2.5 whitespace-nowrap">
                                <span className="font-mono tabular-nums text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                                  {def.value} руб.
                                </span>
                                {def.isBoldCoin && (
                                  <span className="ml-1.5 text-[10px] font-medium text-[#5B6470] dark:text-[#A7B0BA]">
                                    мон.
                                  </span>
                                )}
                              </td>
                              <td className="py-0.5 px-1.5">
                                <input
                                  ref={(el) => {
                                    denomInputRefs.current[def.key] = el;
                                  }}
                                  type="text"
                                  inputMode="numeric"
                                  aria-label={`Количество монет ${def.value} руб.`}
                                  value={qty > 0 ? String(qty) : ''}
                                  onChange={(e) => handleCountChange(def.key, e.target.value)}
                                  onKeyDown={(e) => handleDenomKeyDown(overallIdx, e)}
                                  placeholder="0"
                                  className="w-full text-center font-mono tabular-nums text-xs font-semibold py-1 px-2 bg-white dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7] placeholder:text-[#B8C0CA] dark:placeholder:text-[#4B5360] focus:outline-none focus:border-[#E6C800] focus:ring-2 focus:ring-[#E6C800]/25"
                                />
                              </td>
                              <td
                                className={`py-1 px-2.5 text-right font-mono tabular-nums text-xs whitespace-nowrap ${
                                  sum > 0
                                    ? 'font-semibold text-[#121417] dark:text-[#F3F5F7]'
                                    : 'text-[#9AA3AE] dark:text-[#5B6470]'
                                }`}
                              >
                                {formatRuMoneyInt(sum)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Compact Total & Primary Action Box */}
                  <div className="rounded-xl border border-[#D4DAE1] dark:border-[#3A414B] bg-[#F9FAFB] dark:bg-[#181C22] p-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                      <span>
                        Купюры:{' '}
                        <strong className="font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                          {formatRuMoneyInt(totals.banknotesTotal)}
                        </strong>
                      </span>
                      <span>
                        Монеты:{' '}
                        <strong className="font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                          {formatRuMoneyInt(totals.coinsTotal)}
                        </strong>
                      </span>
                    </div>

                    <div className="flex items-baseline justify-between gap-2 pt-1.5 border-t border-[#E2E6EC] dark:border-[#2B313B]">
                      <span className="text-xs font-semibold text-[#5B6470] dark:text-[#A7B0BA]">
                        Итого к сдаче:
                      </span>
                      <span className="text-xl font-bold font-mono tabular-nums text-[#2E8B3C] dark:text-[#46B958]">
                        {formatRuMoneyInt(totals.totalAmount)} ₽
                      </span>
                    </div>

                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSaveReceipt(true)}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-bold bg-[#E6C800] hover:bg-[#F2D829] text-[#121417] rounded-lg shadow-[0_6px_18px_-6px_rgba(230,200,0,0.6)] disabled:opacity-60 transition-all whitespace-nowrap"
                    >
                      <Printer className="w-4 h-4 shrink-0" />
                      {saving ? 'Сохранение...' : 'Сохранить и печать'}
                    </button>

                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleSaveReceipt(false)}
                        className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold glass-control text-[#121417] dark:text-[#F3F5F7] hover:bg-white/95 dark:hover:bg-white/[0.1] rounded-lg disabled:opacity-60 transition-colors whitespace-nowrap"
                      >
                        <Save className="w-3.5 h-3.5 shrink-0" />
                        В архив
                      </button>
                      <button
                        type="button"
                        onClick={handleResetForm}
                        className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] rounded-lg hover:bg-[#ECEFF2] dark:hover:bg-[#23282F] transition-colors whitespace-nowrap"
                      >
                        <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                        Очистить
                      </button>
                    </div>
                  </div>

                  {/* Optional Z-Reports Reconciliation Toggle (collapsed by default) */}
                  <div>
                    <button
                      type="button"
                      onClick={() => {
                        const next = !showZReports;
                        setShowZReports(next);
                        if (next && draft.zReports.length === 0) {
                          handleAddZReportRow();
                        }
                      }}
                      className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] transition-colors"
                    >
                      {showZReports ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                      <span>Z-отчёты для сверки (необязательно)</span>
                      {zSummary.activeRows.length > 0 && (
                        <span className="font-mono tabular-nums text-[#2E8B3C] dark:text-[#46B958]">
                          · {zSummary.activeRows.length}
                        </span>
                      )}
                    </button>
                  </div>
                </div>
              </div>

              {/* Expanded Optional Z-Reports Block (spans full width only when opened) */}
              {showZReports && (
                <div className="p-3 rounded-xl border border-[#D4DAE1] dark:border-[#3A414B] bg-[#F9FAFB] dark:bg-[#181C22] space-y-2">
                  <div className="space-y-1.5">
                    {draft.zReports.map((row, idx) => {
                      const rounded =
                        row.exactAmount > 0 ? Math.ceil(row.exactAmount) : 0;
                      const diff =
                        row.exactAmount > 0
                          ? Math.round((rounded - row.exactAmount) * 100) / 100
                          : 0;
                      return (
                        <div
                          key={idx}
                          className="grid grid-cols-[76px_minmax(0,1fr)_88px_58px_24px] gap-1.5 items-center"
                        >
                          <input
                            type="text"
                            value={row.number}
                            onChange={(e) =>
                              handleUpdateZRow(idx, 'number', e.target.value)
                            }
                            placeholder="№ Z"
                            className="px-2 py-1 text-xs font-mono tabular-nums bg-white dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                          />
                          <input
                            type="text"
                            inputMode="decimal"
                            value={zInputStrings[idx] ?? ''}
                            onChange={(e) =>
                              handleUpdateZRow(idx, 'exactAmount', e.target.value)
                            }
                            placeholder="Сумма Z-отчёта, напр. 135571,42"
                            className="px-2 py-1 text-xs font-mono tabular-nums bg-white dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                          />
                          <div className="text-right font-mono tabular-nums text-xs font-semibold text-[#2E8B3C] dark:text-[#46B958]">
                            {formatRuMoneyInt(rounded)} ₽
                          </div>
                          <div className="text-right font-mono tabular-nums text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                            +{formatRuDecimal2(diff)}
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRemoveZRow(idx)}
                            aria-label="Удалить строку Z-отчёта"
                            className="p-0.5 text-[#7A8491] hover:text-[#DC2626] transition-colors"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[#E2E6EC] dark:border-[#2B313B]">
                    <button
                      type="button"
                      disabled={draft.zReports.length >= 6}
                      onClick={handleAddZReportRow}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#121417] dark:text-[#F3F5F7] hover:underline disabled:opacity-40"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Добавить Z-отчёт
                    </button>

                    {zSummary.activeRows.length > 0 && (
                      <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
                        <span className="text-[#5B6470] dark:text-[#A7B0BA]">
                          По Z-отчётам: {formatRuMoneyInt(zSummary.roundedTotal)} ₽
                        </span>
                        <span
                          className={`font-semibold ${
                            Math.abs(zSummary.discrepancy) < 0.01
                              ? 'text-[#2E8B3C] dark:text-[#46B958]'
                              : 'text-[#DC2626] dark:text-[#F87171]'
                          }`}
                        >
                          Расхождение: {formatRuDecimal2(zSummary.discrepancy)} ₽
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </section>

            {/* Right: Compact Live Printable Receipt Preview */}
            <aside className="glass-card rounded-2xl p-3 xl:sticky xl:top-16 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                  Вид квитанции
                </h2>
                <span className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                  А4 · портрет
                </span>
              </div>

              <div className="bg-white rounded-xl border border-[#D4DAE1] p-2.5 shadow-xs overflow-x-auto">
                <CashierReceiptSheet receipt={draft} />
              </div>
            </aside>
          </div>
        )}

        {/* ====================================================================
            VIEW 2: ARCHIVE OF SAVED CASHIER RECEIPTS
           ==================================================================== */}
        {activeSubView === 'archive' && (
          <div className="space-y-4">
            {/* Monthly Encashment Registry Summary */}
            <div className="glass-card rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                  Реестр инкассаций за месяц:
                </span>
                <select
                  aria-label="Месяц реестра инкассаций"
                  value={summaryMonth}
                  onChange={(e) => setSummaryMonth(e.target.value)}
                  className="px-2.5 py-1 text-xs font-mono tabular-nums bg-white dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg text-[#121417] dark:text-[#F3F5F7]"
                >
                  {availableMonths.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs font-mono tabular-nums">
                <span className="text-[#5B6470] dark:text-[#A7B0BA]">
                  Сейфпакетов:{' '}
                  <strong className="text-[#121417] dark:text-[#F3F5F7]">{monthlySummary.count}</strong>
                </span>
                <span className="text-[#5B6470] dark:text-[#A7B0BA]">
                  Итого:{' '}
                  <strong className="text-[#2E8B3C] dark:text-[#46B958]">
                    {formatRuMoneyInt(monthlySummary.total)} ₽
                  </strong>
                </span>
                <span className="text-[#5B6470] dark:text-[#A7B0BA]">
                  Купюры: {formatRuMoneyInt(monthlySummary.banknotes)} ₽ · Монеты:{' '}
                  {formatRuMoneyInt(monthlySummary.coins)} ₽
                </span>
                {monthlySummary.zCheckedCount > 0 && (
                  <span
                    className={
                      Math.abs(monthlySummary.zDiffTotal) < 0.01
                        ? 'text-[#2E8B3C] dark:text-[#46B958] font-medium'
                        : 'text-[#DC2626] dark:text-[#F87171] font-semibold'
                    }
                  >
                    Σ расх. Z: {monthlySummary.zDiffTotal > 0 ? '+' : ''}
                    {formatRuDecimal2(monthlySummary.zDiffTotal)} ₽
                  </span>
                )}
              </div>
            </div>

            {/* Search & Filters Bar */}
            <div className="glass-card-dense rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-56 sm:w-64">
                  <Search className="w-3.5 h-3.5 text-[#7A8491] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Поиск ФИО, № сейфпакета..."
                    className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg text-[#121417] dark:text-[#F3F5F7]"
                  />
                </div>

                <select
                  aria-label="Фильтр по кассиру"
                  value={filterCashier}
                  onChange={(e) => setFilterCashier(e.target.value)}
                  className="px-2.5 py-1.5 text-xs bg-white dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg text-[#121417] dark:text-[#F3F5F7]"
                >
                  <option value="all">Все кассиры</option>
                  {cashierSuggestions.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>

                <div className="inline-flex items-center gap-1.5">
                  <input
                    type="date"
                    aria-label="Дата с"
                    value={filterDateFrom}
                    onChange={(e) => setFilterDateFrom(e.target.value)}
                    className="px-2 py-1.5 text-xs font-mono tabular-nums bg-white dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg text-[#121417] dark:text-[#F3F5F7]"
                  />
                  <span className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">—</span>
                  <input
                    type="date"
                    aria-label="Дата по"
                    value={filterDateTo}
                    onChange={(e) => setFilterDateTo(e.target.value)}
                    className="px-2 py-1.5 text-xs font-mono tabular-nums bg-white dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg text-[#121417] dark:text-[#F3F5F7]"
                  />
                </div>

                {(searchQuery || filterCashier !== 'all' || filterDateFrom || filterDateTo) && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setFilterCashier('all');
                      setFilterDateFrom('');
                      setFilterDateTo('');
                    }}
                    className="text-xs text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] px-2 py-1"
                  >
                    Сбросить
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2 text-xs text-[#5B6470] dark:text-[#A7B0BA] whitespace-nowrap">
                <span>
                  Квитанций:{' '}
                  <strong className="font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                    {archiveSummary.count}
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Сумма:{' '}
                  <strong className="font-mono tabular-nums text-[#2E8B3C] dark:text-[#46B958]">
                    {formatRuMoneyInt(archiveSummary.totalAmount)} ₽
                  </strong>
                </span>
              </div>
            </div>

            {loading ? (
              <div className="glass-card-dense rounded-2xl p-10 text-center text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                Загрузка архива квитанций...
              </div>
            ) : filteredReceipts.length === 0 ? (
              <div className="glass-card-dense rounded-2xl p-10 text-center space-y-3">
                <p className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
                  {receipts.length === 0
                    ? 'Архив квитанций пока пуст'
                    : 'По выбранным фильтрам квитанции не найдены'}
                </p>
                <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                  {receipts.length === 0
                    ? 'Заполните количество купюр на экране «Сдача смены» и нажмите «Сохранить и печать».'
                    : 'Попробуйте изменить период или очистить строку поиска.'}
                </p>
                {receipts.length === 0 && (
                  <button
                    type="button"
                    onClick={() => onSelectSubView('entry')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#E6C800] hover:bg-[#F2D829] text-[#121417] rounded-lg transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Оформить первую квитанцию
                  </button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_400px] gap-5 items-start">
                {/* Archive Table */}
                <div className="glass-card-dense rounded-2xl overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-xs">
                      <thead>
                        <tr className="bg-[#F4F5F7] dark:bg-[#1E232B] border-b border-[#D4DAE1] dark:border-[#3A414B] text-[11px] font-semibold text-[#5B6470] dark:text-[#A7B0BA]">
                          <th className="text-left py-2.5 px-3.5 whitespace-nowrap">Дата сдачи</th>
                          <th className="text-left py-2.5 px-3 whitespace-nowrap">ФИО кассира</th>
                          <th className="text-left py-2.5 px-3 whitespace-nowrap">№ сейфпакета</th>
                          <th className="text-right py-2.5 px-3 whitespace-nowrap">Купюры</th>
                          <th className="text-right py-2.5 px-3 whitespace-nowrap">Монеты</th>
                          <th className="text-right py-2.5 px-3 whitespace-nowrap">Итого</th>
                          <th className="text-right py-2.5 px-3.5 whitespace-nowrap">Действия</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#ECEFF2] dark:divide-[#262C36]">
                        {filteredReceipts.map((rec) => {
                          const isSelected = selectedArchivedReceipt?.id === rec.id;
                          return (
                            <tr
                              key={rec.id}
                              onClick={() => setSelectedArchiveId(rec.id)}
                              className={`cursor-pointer transition-colors ${
                                isSelected
                                  ? 'bg-[#FDF8D6]/65 dark:bg-[#2E2B14]/45'
                                  : 'hover:bg-[#F4F5F7]/70 dark:hover:bg-white/[0.04]'
                              }`}
                            >
                              <td className="py-2.5 px-3.5 font-mono tabular-nums font-medium text-[#121417] dark:text-[#F3F5F7] whitespace-nowrap">
                                {isoDateToRu(rec.handoverDate)}
                              </td>
                              <td className="py-2.5 px-3 font-semibold text-[#121417] dark:text-[#F3F5F7] whitespace-nowrap">
                                {rec.cashierName}
                              </td>
                              <td className="py-2.5 px-3 font-mono tabular-nums font-semibold text-[#DC2626] dark:text-[#F87171] whitespace-nowrap">
                                {rec.safeBagNumber}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA] whitespace-nowrap">
                                {formatRuMoneyInt(rec.banknotesTotal)} ₽
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA] whitespace-nowrap">
                                {formatRuMoneyInt(rec.coinsTotal)} ₽
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-[#2E8B3C] dark:text-[#46B958] whitespace-nowrap">
                                {formatRuMoneyInt(rec.totalAmount)} ₽
                              </td>
                              <td
                                className="py-2 px-3.5 text-right whitespace-nowrap"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => void handleReprintArchived(rec)}
                                    title="Печать квитанции"
                                    aria-label="Печать квитанции"
                                    className="p-1.5 rounded-lg text-[#121417] dark:text-[#F3F5F7] hover:bg-[#E6C800] hover:text-[#121417] transition-colors"
                                  >
                                    <Printer className="w-3.5 h-3.5" />
                                  </button>

                                  {canEditRecord(rec) && (
                                    <button
                                      type="button"
                                      onClick={() => handleLoadIntoEditor(rec)}
                                      title="Редактировать"
                                      aria-label="Редактировать квитанцию"
                                      className="p-1.5 rounded-lg text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] hover:bg-[#ECEFF2] dark:hover:bg-[#23282F] transition-colors"
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                    </button>
                                  )}

                                  {canDeleteRecord(rec) &&
                                    (confirmDeleteId === rec.id ? (
                                      <span className="inline-flex items-center gap-1 ml-1">
                                        <button
                                          type="button"
                                          onClick={() => void handleDeleteArchived(rec.id)}
                                          className="px-2 py-1 text-[11px] font-semibold bg-[#DC2626] text-white rounded-md hover:bg-[#B91C1C]"
                                        >
                                          Удалить
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setConfirmDeleteId(null)}
                                          className="px-1.5 py-1 text-[11px] text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]"
                                        >
                                          Отмена
                                        </button>
                                      </span>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteId(rec.id)}
                                        title="Удалить из архива"
                                        aria-label="Удалить из архива"
                                        className="p-1.5 rounded-lg text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#DC2626] dark:hover:text-[#F87171] hover:bg-[#FEE2E2] dark:hover:bg-[#3A1E22] transition-colors"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    ))}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Selected Archived Receipt Preview */}
                {selectedArchivedReceipt && (
                  <aside className="glass-card rounded-2xl p-4 xl:sticky xl:top-20 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <h2 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7] truncate">
                          {selectedArchivedReceipt.cashierName} · №{selectedArchivedReceipt.safeBagNumber}
                        </h2>
                        <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                          Создано {formatCreatedAtRu(selectedArchivedReceipt.createdAt)} · Печатей:{' '}
                          {selectedArchivedReceipt.printedCount}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleReprintArchived(selectedArchivedReceipt)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#E6C800] hover:bg-[#F2D829] text-[#121417] rounded-lg transition-colors whitespace-nowrap shrink-0"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        Печать
                      </button>
                    </div>

                    <div className="bg-white rounded-xl border border-[#D4DAE1] p-4 shadow-xs overflow-x-auto">
                      <CashierReceiptSheet receipt={selectedArchivedReceipt} />
                    </div>
                  </aside>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
};
