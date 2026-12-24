import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  BarChart2,
  ChevronLeft,
  ChevronRight,
  Search,
  Upload,
} from 'lucide-react';
import { HeaderPortal } from '../lib/headerPortal';
import {
  ActiveView,
  AuditAnalysis,
  CardSummary,
  EnrichedReceipt,
  InspectorTarget,
  RiskLevel,
  ShiftSummary,
  TimesheetState,
} from '../types/audit';
import {
  formatDurationSec,
  formatInt,
  formatMoney,
  formatMoneyCompact,
  formatPct,
  formatShortDateTimeFromUtcMs,
  isoToRuDate,
} from '../lib/formatters';
import { CardStatusText, RiskLevelText } from './StatusText';
import { useTheme } from '../lib/theme';

interface OverviewViewProps {
  analysis: AuditAnalysis;
  timesheet: TimesheetState | null;
  onNavigate: (view: ActiveView) => void;
  onInspect: (target: InspectorTarget) => void;
  onQuickUploadXlsm: () => void;
}

const UNASSIGNED_FILTER_VALUE = '__unassigned__';

interface ScopedCardRow {
  cardNumber: string;
  count: number;
  shiftsCount: number;
  totalAmount: number;
  totalDiscount: number;
  discountSharePct: number;
  cashCount: number;
  cashExactCount: number;
  rapidRepeatCount: number;
  minGapSec: number | null;
  lastTimestampMs: number;
  topFillerName: string | null;
  topFillerCount: number;
  uniqueFillersCount: number;
  flaggedCount: number;
  globalCard: CardSummary | undefined;
  riskLevel: RiskLevel;
}

function shortShiftTag(shift: ShiftSummary): string {
  if (shift.shiftType === 'day') return 'День';
  if (shift.shiftType === 'night') return 'Ночь';
  return '00–08';
}

function shortDateDdMm(dateStr: string): string {
  // DD.MM.YYYY -> DD.MM
  return dateStr.length >= 5 ? dateStr.slice(0, 5) : dateStr;
}

export function OverviewView({
  analysis,
  timesheet,
  onInspect,
  onQuickUploadXlsm,
}: OverviewViewProps) {
  const { isDark } = useTheme();
  const { kpis, shifts, receipts, cards, fillers, dailySeries, hourlySeries } = analysis;

  // Chronological shifts (oldest -> newest) for intuitive Left/Right stepping
  const chronologicalShifts = useMemo(
    () => [...shifts].sort((a, b) => a.startMs - b.startMs),
    [shifts]
  );

  const reportMinIso = chronologicalShifts[0]?.isoDate ?? '';
  const reportMaxIso = chronologicalShifts[chronologicalShifts.length - 1]?.isoDate ?? '';

  const [dateFrom, setDateFrom] = useState(reportMinIso);
  const [dateTo, setDateTo] = useState(reportMaxIso);
  const [selectedFiller, setSelectedFiller] = useState<string>('all');
  const [selectedShiftKey, setSelectedShiftKey] = useState<string | null>(null);
  const [showChart, setShowChart] = useState(false);
  const [chartMode, setChartMode] = useState<'daily' | 'hourly'>('daily');
  const [cardQuery, setCardQuery] = useState('');
  const [hideWhitelist, setHideWhitelist] = useState(false);
  const [onlyRepeats, setOnlyRepeats] = useState(false);

  const shiftTileRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  // Sync date bounds whenever a different report dataset is loaded
  useEffect(() => {
    setDateFrom(reportMinIso);
    setDateTo(reportMaxIso);
    setSelectedShiftKey(null);
  }, [reportMinIso, reportMaxIso]);

  // Build filler dropdown options
  const fillerOptions = useMemo(() => {
    const opts: { value: string; label: string; shiftsCount: number }[] = [];
    for (const f of fillers) {
      if (f.isUnassignedBucket) {
        opts.push({
          value: UNASSIGNED_FILTER_VALUE,
          label: 'Без наполнителя (нет в табеле)',
          shiftsCount: f.shiftsCount,
        });
      } else {
        opts.push({
          value: f.fillerName,
          label: f.fillerName,
          shiftsCount: f.shiftsCount,
        });
      }
    }
    return opts;
  }, [fillers]);

  // Reset filler filter if the selected filler no longer exists after report/timesheet change
  useEffect(() => {
    if (selectedFiller !== 'all' && !fillerOptions.some((o) => o.value === selectedFiller)) {
      setSelectedFiller('all');
    }
  }, [fillerOptions, selectedFiller]);

  // Shifts matching current Date + Filler filters
  const filteredShifts = useMemo(() => {
    return chronologicalShifts.filter((s) => {
      if (dateFrom && s.isoDate < dateFrom) return false;
      if (dateTo && s.isoDate > dateTo) return false;
      if (selectedFiller === UNASSIGNED_FILTER_VALUE) {
        if (s.fillerName) return false;
      } else if (selectedFiller !== 'all') {
        if (s.fillerName !== selectedFiller) return false;
      }
      return true;
    });
  }, [chronologicalShifts, dateFrom, dateTo, selectedFiller]);

  // Keep selectedShiftKey valid if filters narrow the shift list
  useEffect(() => {
    if (selectedShiftKey && !filteredShifts.some((s) => s.shiftKey === selectedShiftKey)) {
      setSelectedShiftKey(null);
    }
  }, [filteredShifts, selectedShiftKey]);

  const activeShiftIdx = useMemo(() => {
    if (!selectedShiftKey) return -1;
    return filteredShifts.findIndex((s) => s.shiftKey === selectedShiftKey);
  }, [filteredShifts, selectedShiftKey]);

  const activeShift: ShiftSummary | null =
    activeShiftIdx >= 0 ? filteredShifts[activeShiftIdx] : null;

  // Step left / right through filtered shifts
  const stepShift = (dir: -1 | 1) => {
    if (filteredShifts.length === 0) return;
    if (activeShiftIdx === -1) {
      // Starting from "Весь период": Left jumps to newest shift, Right jumps to oldest shift
      const target =
        dir === -1 ? filteredShifts[filteredShifts.length - 1] : filteredShifts[0];
      setSelectedShiftKey(target.shiftKey);
      return;
    }
    const nextIdx = activeShiftIdx + dir;
    if (nextIdx >= 0 && nextIdx < filteredShifts.length) {
      setSelectedShiftKey(filteredShifts[nextIdx].shiftKey);
    }
  };

  // Keyboard Left / Right navigation when not typing in an input/select
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'select' || tag === 'textarea' || target?.isContentEditable) {
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepShift(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepShift(1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  // Scroll active shift tile into view smoothly
  useEffect(() => {
    if (!selectedShiftKey) return;
    const el = shiftTileRefs.current[selectedShiftKey];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    }
  }, [selectedShiftKey]);

  // Period totals across all filtered shifts (always visible for comparison alongside a single shift)
  const periodTotals = useMemo(() => {
    const shiftKeySet = new Set(filteredShifts.map((s) => s.shiftKey));
    let receiptCount = 0;
    let totalAmount = 0;
    let totalDiscount = 0;
    let rapidRepeatCount = 0;
    let cashExactCount = 0;
    const uniqueCards = new Set<string>();

    for (const r of receipts) {
      if (!shiftKeySet.has(r.shiftKey)) continue;
      receiptCount++;
      totalAmount += r.amount;
      totalDiscount += r.estimatedDiscount;
      if (r.isRapidRepeat) rapidRepeatCount++;
      if (r.isCashExactDiscount) cashExactCount++;
      uniqueCards.add(r.cardNumber);
    }

    return {
      shiftKeySet,
      receiptCount,
      totalAmount,
      totalDiscount,
      rapidRepeatCount,
      cashExactCount,
      uniqueCardsCount: uniqueCards.size,
      avgDiscountPerShift: filteredShifts.length > 0 ? totalDiscount / filteredShifts.length : 0,
    };
  }, [filteredShifts, receipts]);

  // Receipts in the active scope (either selected single shift OR entire filtered period)
  const scopedReceipts = useMemo(() => {
    if (activeShift) {
      return receipts.filter((r) => r.shiftKey === activeShift.shiftKey);
    }
    return receipts.filter((r) => periodTotals.shiftKeySet.has(r.shiftKey));
  }, [activeShift, receipts, periodTotals.shiftKeySet]);

  const cardByNumber = useMemo(() => {
    const map = new Map<string, CardSummary>();
    for (const c of cards) map.set(c.cardNumber, c);
    return map;
  }, [cards]);

  // Active scope KPI summary
  const scopeStats = useMemo(() => {
    let totalAmount = 0;
    let totalDiscount = 0;
    let rapidRepeatCount = 0;
    let cashExactCount = 0;
    const uniqueCards = new Set<string>();

    for (const r of scopedReceipts) {
      totalAmount += r.amount;
      totalDiscount += r.estimatedDiscount;
      if (r.isRapidRepeat) rapidRepeatCount++;
      if (r.isCashExactDiscount) cashExactCount++;
      uniqueCards.add(r.cardNumber);
    }

    return {
      receiptCount: scopedReceipts.length,
      uniqueCardsCount: uniqueCards.size,
      totalAmount,
      totalDiscount,
      rapidRepeatCount,
      cashExactCount,
      shareOfPeriodDiscountPct:
        periodTotals.totalDiscount > 0
          ? (totalDiscount / periodTotals.totalDiscount) * 100
          : 0,
    };
  }, [scopedReceipts, periodTotals.totalDiscount]);

  // Group scoped receipts by card number, strictly sorted by swipe count DESC, then discount DESC
  const scopedCards = useMemo<ScopedCardRow[]>(() => {
    const byCard = new Map<string, EnrichedReceipt[]>();
    for (const r of scopedReceipts) {
      const list = byCard.get(r.cardNumber);
      if (list) list.push(r);
      else byCard.set(r.cardNumber, [r]);
    }

    const totalScopeDiscount = scopeStats.totalDiscount;
    const rows: ScopedCardRow[] = [];

    for (const [cardNumber, list] of byCard.entries()) {
      list.sort((a, b) => a.timestampMs - b.timestampMs);
      const shiftSet = new Set<string>();
      const fillerCounts = new Map<string, number>();
      let totalAmount = 0;
      let totalDiscount = 0;
      let cashCount = 0;
      let cashExactCount = 0;
      let rapidRepeatCount = 0;
      let flaggedCount = 0;
      let minGapSec: number | null = null;

      for (let i = 0; i < list.length; i++) {
        const r = list[i];
        shiftSet.add(r.shiftKey);
        totalAmount += r.amount;
        totalDiscount += r.estimatedDiscount;
        if (r.paymentType === 'cash') cashCount++;
        if (r.isCashExactDiscount) cashExactCount++;
        if (r.isRapidRepeat) rapidRepeatCount++;
        if (r.flags.length > 0) flaggedCount++;
        if (r.fillerName) {
          fillerCounts.set(r.fillerName, (fillerCounts.get(r.fillerName) ?? 0) + 1);
        }
        if (i > 0) {
          const gapSec = Math.max(0, Math.round((r.timestampMs - list[i - 1].timestampMs) / 1000));
          if (minGapSec === null || gapSec < minGapSec) minGapSec = gapSec;
        }
      }

      let topFillerName: string | null = null;
      let topFillerCount = 0;
      for (const [fname, cnt] of fillerCounts.entries()) {
        if (cnt > topFillerCount) {
          topFillerName = fname;
          topFillerCount = cnt;
        }
      }

      const globalCard = cardByNumber.get(cardNumber);
      const riskLevel: RiskLevel =
        globalCard?.status === 'whitelist'
          ? 'whitelist'
          : globalCard?.riskLevel ?? (flaggedCount > 0 ? 'medium' : 'none');

      rows.push({
        cardNumber,
        count: list.length,
        shiftsCount: shiftSet.size,
        totalAmount,
        totalDiscount,
        discountSharePct: totalScopeDiscount > 0 ? (totalDiscount / totalScopeDiscount) * 100 : 0,
        cashCount,
        cashExactCount,
        rapidRepeatCount,
        minGapSec,
        lastTimestampMs: list[list.length - 1].timestampMs,
        topFillerName,
        topFillerCount,
        uniqueFillersCount: fillerCounts.size,
        flaggedCount,
        globalCard,
        riskLevel,
      });
    }

    rows.sort(
      (a, b) =>
        b.count - a.count ||
        b.totalDiscount - a.totalDiscount ||
        a.cardNumber.localeCompare(b.cardNumber)
    );
    return rows;
  }, [scopedReceipts, scopeStats.totalDiscount, cardByNumber]);

  const riskCardsInScopeCount = useMemo(
    () =>
      scopedCards.filter(
        (c) => c.riskLevel === 'high' || c.riskLevel === 'medium'
      ).length,
    [scopedCards]
  );

  // Apply table search & visibility checkboxes
  const visibleCards = useMemo(() => {
    const q = cardQuery.trim().toLowerCase();
    return scopedCards.filter((row) => {
      if (hideWhitelist && row.globalCard?.status === 'whitelist') return false;
      if (onlyRepeats && row.count < 2) return false;
      if (!q) return true;
      return (
        row.cardNumber.toLowerCase().includes(q) ||
        (row.topFillerName && row.topFillerName.toLowerCase().includes(q)) ||
        (row.globalCard?.comment && row.globalCard.comment.toLowerCase().includes(q))
      );
    });
  }, [scopedCards, hideWhitelist, onlyRepeats, cardQuery]);

  const isDateFiltered =
    (dateFrom && dateFrom !== reportMinIso) || (dateTo && dateTo !== reportMaxIso);

  const canStepLeft =
    filteredShifts.length > 0 && (activeShiftIdx === -1 || activeShiftIdx > 0);
  const canStepRight =
    filteredShifts.length > 0 &&
    (activeShiftIdx === -1 || activeShiftIdx < filteredShifts.length - 1);

  const chartGridStroke = isDark ? '#3A414B' : '#D4DAE1';
  const chartTickFill = isDark ? '#A7B0BA' : '#5B6470';
  const chartPrimaryBar = isDark ? '#F3F5F7' : '#121417';
  const chartSecondaryBar = isDark ? '#66707D' : '#8E97A4';
  const chartDangerBar = isDark ? '#F87171' : '#DC2626';
  const chartCashBar = '#E6C800';
  const chartTooltipStyle = {
    backgroundColor: isDark ? '#23282F' : '#FFFFFF',
    border: isDark ? '1px solid #3A414B' : '1px solid #D4DAE1',
    borderRadius: '8px',
    fontSize: '12px',
    fontFamily: 'Manrope',
    color: isDark ? '#F3F5F7' : '#121417',
  };

  return (
    <div className="space-y-4">
      {/* Compact XLSM prompt when timesheet is missing or mismatched */}
      {(!timesheet || kpis.matchedReceiptsPct === 0) && (
        <div className="bg-[#FDF8D6] dark:bg-[#2E2B14] border border-[#E6C800]/60 dark:border-[#E6C800]/40 rounded-lg px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
            <strong className="text-[#121417] dark:text-[#F3F5F7]">
              {!timesheet ? 'Табель смен не загружен.' : 'Даты табеля не совпадают с отчётом.'}
            </strong>{' '}
            Загрузите файл <span className="font-mono">.xlsx / .xlsm</span>, чтобы фильтровать и листать смены по фамилиям наполнителей.
          </p>
          <button
            type="button"
            onClick={onQuickUploadXlsm}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#E6C800] hover:bg-[#F2D829] text-[#121417] rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            Загрузить табель
          </button>
        </div>
      )}

      {/* Top Control Row mounted in top header */}
      <HeaderPortal>
        <div className="flex flex-wrap items-center gap-2">
            {/* Period by Days */}
            <div className="inline-flex items-center gap-1.5 text-xs text-[#5B6470] dark:text-[#A7B0BA]">
              <span>Дни:</span>
              <input
                type="date"
                aria-label="Дата с"
                value={dateFrom}
                min={reportMinIso}
                max={dateTo || reportMaxIso}
                onChange={(e) => setDateFrom(e.target.value)}
                className="px-2 py-1 text-xs font-mono tabular-nums bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
              />
              <span>—</span>
              <input
                type="date"
                aria-label="Дата по"
                value={dateTo}
                min={dateFrom || reportMinIso}
                max={reportMaxIso}
                onChange={(e) => setDateTo(e.target.value)}
                className="px-2 py-1 text-xs font-mono tabular-nums bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
              />
              {isDateFiltered && (
                <button
                  type="button"
                  onClick={() => {
                    setDateFrom(reportMinIso);
                    setDateTo(reportMaxIso);
                  }}
                  className="text-xs font-medium text-[#121417] dark:text-[#F3F5F7] hover:text-[#9A7B00] dark:hover:text-[#E6C800] underline underline-offset-2 ml-0.5 whitespace-nowrap"
                >
                  Все дни
                </button>
              )}
            </div>

            {/* Filler Filter */}
            <select
              aria-label="Фильтр по наполнителю"
              value={selectedFiller}
              onChange={(e) => {
                setSelectedFiller(e.target.value);
                setSelectedShiftKey(null);
              }}
              className="px-2.5 py-1 text-xs bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7] max-w-[230px]"
            >
              <option value="all">Все наполнители ({fillers.length})</option>
              {fillerOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label} ({opt.shiftsCount} см.)
                </option>
              ))}
            </select>

            {/* Shift Stepper Left / Select / Right */}
            <div className="inline-flex items-center border border-[#D4DAE1] dark:border-[#3A414B] rounded-md bg-[#F4F5F7] dark:bg-[#23282F] overflow-hidden">
              <button
                type="button"
                disabled={!canStepLeft}
                onClick={() => stepShift(-1)}
                title="Предыдущая смена (клавиша ←)"
                className="px-2 py-1 text-[#121417] dark:text-[#F3F5F7] hover:bg-[#ECEFF2] dark:hover:bg-[#2C333C] disabled:text-[#BFC7D1] dark:disabled:text-[#4E5763] disabled:hover:bg-transparent transition-colors border-r border-[#D4DAE1] dark:border-[#3A414B]"
                aria-label="Предыдущая смена"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <select
                aria-label="Выбор смены"
                value={selectedShiftKey ?? '__all__'}
                onChange={(e) =>
                  setSelectedShiftKey(e.target.value === '__all__' ? null : e.target.value)
                }
                className="px-2.5 py-1 text-xs font-medium bg-transparent text-[#121417] dark:text-[#F3F5F7] focus:outline-none max-w-[260px]"
              >
                <option value="__all__">
                  Весь период ({filteredShifts.length} см.)
                </option>
                {filteredShifts.map((s) => (
                  <option key={s.shiftKey} value={s.shiftKey}>
                    {shortDateDdMm(s.dateStr)} · {shortShiftTag(s)}
                    {s.fillerName ? ` · ${s.fillerName}` : ''} ({s.receiptCount})
                  </option>
                ))}
              </select>

              <button
                type="button"
                disabled={!canStepRight}
                onClick={() => stepShift(1)}
                title="Следующая смена (клавиша →)"
                className="px-2 py-1 text-[#121417] dark:text-[#F3F5F7] hover:bg-[#ECEFF2] dark:hover:bg-[#2C333C] disabled:text-[#BFC7D1] dark:disabled:text-[#4E5763] disabled:hover:bg-transparent transition-colors border-l border-[#D4DAE1] dark:border-[#3A414B]"
                aria-label="Следующая смена"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Collapsible Chart Button */}
          <button
            type="button"
            onClick={() => setShowChart((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap shrink-0 ${
              showChart
                ? 'bg-[#E6C800] text-[#121417] border-[#E6C800]'
                : 'bg-[#F4F5F7] dark:bg-[#23282F] text-[#5B6470] dark:text-[#A7B0BA] border-[#D4DAE1] dark:border-[#3A414B] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
            }`}
          >
            <BarChart2 className="w-3.5 h-3.5" />
            {showChart ? 'Скрыть график' : 'Показать график'}
          </button>
      </HeaderPortal>

      {/* KPI Strip + Compact Shift Ribbon */}
      <section className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg overflow-hidden">

        {/* Compact 4-Metric Strip (Reacts Immediately to Selected Period / Shift) */}
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[#D4DAE1] dark:divide-[#3A414B] border-b border-[#D4DAE1] dark:border-[#3A414B]">
          <div className="px-4 py-3.5">
            <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
              {activeShift ? 'Проведений за смену' : 'Проведений за период'}
            </p>
            <p className="mt-1 text-xl font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
              {formatInt(scopeStats.receiptCount)}
            </p>
            <p className="mt-0.5 text-[11px] text-[#5B6470] dark:text-[#A7B0BA] tabular-nums">
              Уник. карт: {formatInt(scopeStats.uniqueCardsCount)}
              {activeShift && ` · За период: ${formatInt(periodTotals.receiptCount)}`}
            </p>
          </div>

          <div className="px-4 py-3.5">
            <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
              {activeShift ? 'Скидок за смену' : 'Скидок за выбранный период'}
            </p>
            <p className="mt-1 text-xl font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
              {formatMoney(scopeStats.totalDiscount)}
            </p>
            <p className="mt-0.5 text-[11px] text-[#5B6470] dark:text-[#A7B0BA] tabular-nums">
              {activeShift ? (
                <>
                  Всего за период:{' '}
                  <span className="font-mono text-[#121417] dark:text-[#F3F5F7]">
                    {formatMoney(periodTotals.totalDiscount)}
                  </span>{' '}
                  ({formatPct(scopeStats.shareOfPeriodDiscountPct, 1)})
                </>
              ) : (
                <>
                  Оборот: {formatMoneyCompact(scopeStats.totalAmount)} · Ср./смена:{' '}
                  {formatMoneyCompact(periodTotals.avgDiscountPerShift)}
                </>
              )}
            </p>
          </div>

          <div className="px-4 py-3.5">
            <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">Карт в зоне риска</p>
            <p
              className={`mt-1 text-xl font-bold font-mono tabular-nums ${
                riskCardsInScopeCount > 0
                  ? 'text-[#DC2626] dark:text-[#F87171]'
                  : 'text-[#121417] dark:text-[#F3F5F7]'
              }`}
            >
              {formatInt(riskCardsInScopeCount)}
            </p>
            <p className="mt-0.5 text-[11px] text-[#5B6470] dark:text-[#A7B0BA] tabular-nums">
              Быстрых повторов:{' '}
              <span
                className={
                  scopeStats.rapidRepeatCount > 0
                    ? 'text-[#9A7B00] dark:text-[#E6C800] font-semibold'
                    : ''
                }
              >
                {formatInt(scopeStats.rapidRepeatCount)}
              </span>
            </p>
          </div>

          <div className="px-4 py-3.5">
            <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
              {activeShift ? 'Дежурная смена' : 'Наличные со сдачей ~5%'}
            </p>
            {activeShift ? (
              <>
                <p className="mt-1 text-sm font-semibold text-[#121417] dark:text-[#F3F5F7] truncate">
                  {activeShift.fillerName || 'Наполнитель не назначен'}
                </p>
                <p className="mt-1 text-[11px] text-[#5B6470] dark:text-[#A7B0BA] truncate tabular-nums">
                  {activeShift.dateStr} · {shortShiftTag(activeShift)}
                  {activeShift.machinistName ? ` · маш. ${activeShift.machinistName}` : ''} · Нал. 5%:{' '}
                  {scopeStats.cashExactCount}
                </p>
              </>
            ) : (
              <>
                <p className="mt-1 text-xl font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                  {formatInt(scopeStats.cashExactCount)}
                </p>
                <p className="mt-0.5 text-[11px] text-[#5B6470] dark:text-[#A7B0BA] tabular-nums">
                  Смен в выборке: {formatInt(filteredShifts.length)}
                </p>
              </>
            )}
          </div>
        </div>

        {/* Compact Horizontal Shift Ribbon (Direct Jump + Discount per Shift) */}
        <div className="px-4 py-2.5 bg-[#F4F5F7] dark:bg-[#121417]">
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA]">
              Лента смен — нажмите на смену или листайте клавишами ← / →
            </span>
            {activeShift && (
              <button
                type="button"
                onClick={() => setSelectedShiftKey(null)}
                className="text-[11px] font-semibold text-[#121417] dark:text-[#F3F5F7] hover:text-[#9A7B00] dark:hover:text-[#E6C800] whitespace-nowrap"
              >
                Показать весь период ({filteredShifts.length} см.)
              </button>
            )}
          </div>

          {filteredShifts.length === 0 ? (
            <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA] py-2">
              За выбранные даты и наполнителя смен не найдено.
            </p>
          ) : (
            <div className="flex items-stretch gap-2 overflow-x-auto pb-1">
              {/* All Period Summary Tile */}
              <button
                type="button"
                onClick={() => setSelectedShiftKey(null)}
                className={`shrink-0 text-left px-3 py-2 rounded-md border transition-colors min-w-[144px] ${
                  selectedShiftKey === null
                    ? 'bg-[#121417] dark:bg-[#23282F] text-[#F3F5F7] border-[#121417] dark:border-[#E6C800]'
                    : 'bg-white dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] border-[#D4DAE1] dark:border-[#3A414B] hover:border-[#8E97A4] dark:hover:border-[#5A6472]'
                }`}
              >
                <div className="text-[11px] font-semibold">
                  Весь период ({filteredShifts.length})
                </div>
                <div
                  className={`text-[11px] truncate mt-0.5 ${
                    selectedShiftKey === null
                      ? 'text-[#A7B0BA]'
                      : 'text-[#5B6470] dark:text-[#A7B0BA]'
                  }`}
                >
                  {selectedFiller === 'all'
                    ? 'Все наполнители'
                    : selectedFiller === UNASSIGNED_FILTER_VALUE
                      ? 'Без наполнителя'
                      : selectedFiller}
                </div>
                <div className="mt-1 flex items-center justify-between gap-2 font-mono tabular-nums text-[11px]">
                  <span>{formatInt(periodTotals.receiptCount)} чек.</span>
                  <span
                    className={
                      selectedShiftKey === null
                        ? 'text-[#E6C800] font-semibold'
                        : 'text-[#121417] dark:text-[#F3F5F7] font-semibold'
                    }
                  >
                    {formatMoneyCompact(periodTotals.totalDiscount)}
                  </span>
                </div>
              </button>

              {/* Individual Shift Tiles */}
              {filteredShifts.map((s) => {
                const isSelected = selectedShiftKey === s.shiftKey;
                const hasHighRisk = s.riskLevel === 'high';
                const hasMedRisk = s.riskLevel === 'medium';
                return (
                  <button
                    key={s.shiftKey}
                    ref={(el) => {
                      shiftTileRefs.current[s.shiftKey] = el;
                    }}
                    type="button"
                    onClick={() => setSelectedShiftKey(s.shiftKey)}
                    className={`shrink-0 text-left px-3 py-2 rounded-md border transition-colors min-w-[148px] ${
                      isSelected
                        ? 'bg-[#121417] dark:bg-[#23282F] text-[#F3F5F7] border-[#121417] dark:border-[#E6C800]'
                        : 'bg-white dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] border-[#D4DAE1] dark:border-[#3A414B] hover:border-[#8E97A4] dark:hover:border-[#5A6472]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5 text-[11px]">
                      <span className="font-mono font-semibold tabular-nums">
                        {shortDateDdMm(s.dateStr)} · {shortShiftTag(s)}
                      </span>
                      {(hasHighRisk || hasMedRisk) && (
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            hasHighRisk
                              ? 'bg-[#DC2626] dark:bg-[#F87171]'
                              : 'bg-[#E6C800]'
                          }`}
                          title={hasHighRisk ? 'Высокий риск в смене' : 'Есть повторы в смене'}
                        />
                      )}
                    </div>
                    <div
                      className={`text-[11px] truncate mt-0.5 max-w-[140px] ${
                        isSelected ? 'text-[#A7B0BA]' : 'text-[#5B6470] dark:text-[#A7B0BA]'
                      }`}
                    >
                      {s.fillerName || 'Без наполнителя'}
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-2 font-mono tabular-nums text-[11px]">
                      <span>{formatInt(s.receiptCount)} чек.</span>
                      <span
                        className={
                          isSelected
                            ? 'text-[#E6C800] font-semibold'
                            : 'text-[#121417] dark:text-[#F3F5F7] font-semibold'
                        }
                      >
                        {formatMoneyCompact(s.totalDiscount)}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Collapsible Activity Chart (Hidden by Default) */}
      {showChart && (
        <section className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
                Динамика проведений дисконтных карт
              </h2>
              <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA] mt-0.5">
                {chartMode === 'daily'
                  ? 'Распределение чеков по дням (дневная и ночная смены + чеки с риском)'
                  : 'Почасовая активность (00:00–23:59) по текущему отчёту'}
              </p>
            </div>
            <div className="inline-flex items-center gap-1 p-1 bg-[#ECEFF2] dark:bg-[#121417] rounded-lg self-start sm:self-auto">
              <button
                type="button"
                onClick={() => setChartMode('daily')}
                className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  chartMode === 'daily'
                    ? 'bg-[#E6C800] text-[#121417] shadow-xs'
                    : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                }`}
              >
                По дням и сменам
              </button>
              <button
                type="button"
                onClick={() => setChartMode('hourly')}
                className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  chartMode === 'hourly'
                    ? 'bg-[#E6C800] text-[#121417] shadow-xs'
                    : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                }`}
              >
                По часам суток
              </button>
            </div>
          </div>

          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              {chartMode === 'daily' ? (
                <BarChart data={dailySeries} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartGridStroke} />
                  <XAxis
                    dataKey="dateLabel"
                    tick={{ fontSize: 12, fill: chartTickFill, fontFamily: 'JetBrains Mono' }}
                    axisLine={{ stroke: chartGridStroke }}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 12, fill: chartTickFill, fontFamily: 'JetBrains Mono' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip contentStyle={chartTooltipStyle} />
                  <Bar
                    dataKey="dayCount"
                    name="Дневная смена"
                    fill={chartPrimaryBar}
                    radius={[3, 3, 0, 0]}
                    maxBarSize={28}
                  />
                  <Bar
                    dataKey="nightCount"
                    name="Ночная смена"
                    fill={chartSecondaryBar}
                    radius={[3, 3, 0, 0]}
                    maxBarSize={28}
                  />
                  <Bar
                    dataKey="flaggedCount"
                    name="С признаками риска"
                    fill={chartDangerBar}
                    radius={[3, 3, 0, 0]}
                    maxBarSize={28}
                  />
                </BarChart>
              ) : (
                <BarChart data={hourlySeries} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartGridStroke} />
                  <XAxis
                    dataKey="hourLabel"
                    tick={{ fontSize: 11, fill: chartTickFill, fontFamily: 'JetBrains Mono' }}
                    axisLine={{ stroke: chartGridStroke }}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 12, fill: chartTickFill, fontFamily: 'JetBrains Mono' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip contentStyle={chartTooltipStyle} />
                  <Bar
                    dataKey="totalCount"
                    name="Всего чеков"
                    fill={chartPrimaryBar}
                    radius={[3, 3, 0, 0]}
                    maxBarSize={16}
                  />
                  <Bar
                    dataKey="cashExactCount"
                    name="Наличные 5%"
                    fill={chartCashBar}
                    radius={[3, 3, 0, 0]}
                    maxBarSize={16}
                  />
                  <Bar
                    dataKey="flaggedCount"
                    name="С признаками риска"
                    fill={chartDangerBar}
                    radius={[3, 3, 0, 0]}
                    maxBarSize={16}
                  />
                </BarChart>
              )}
            </ResponsiveContainer>
          </div>
        </section>
      )}

      {/* Primary Focus: Sorted Cards List for Active Period / Shift */}
      <section className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#D4DAE1] dark:border-[#3A414B] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
              {activeShift
                ? `Карты за смену ${activeShift.dateStr} · ${shortShiftTag(activeShift)}${activeShift.fillerName ? ` (${activeShift.fillerName})` : ''}`
                : `Карты за период ${dateFrom ? isoToRuDate(dateFrom) : ''} — ${dateTo ? isoToRuDate(dateTo) : ''}`}
            </h2>
            <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA] mt-0.5 tabular-nums">
              Отсортировано по числу проведений · показано {formatInt(visibleCards.length)} из{' '}
              {formatInt(scopedCards.length)} карт · кликните по карте для полного разбора
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-1.5 text-xs text-[#5B6470] dark:text-[#A7B0BA] cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={onlyRepeats}
                onChange={(e) => setOnlyRepeats(e.target.checked)}
                className="rounded border-[#BFC7D1] dark:border-[#3A414B] accent-[#E6C800]"
              />
              <span>Только повторы (2+)</span>
            </label>

            <label className="inline-flex items-center gap-1.5 text-xs text-[#5B6470] dark:text-[#A7B0BA] cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={hideWhitelist}
                onChange={(e) => setHideWhitelist(e.target.checked)}
                className="rounded border-[#BFC7D1] dark:border-[#3A414B] accent-[#E6C800]"
              />
              <span>Скрыть белый список</span>
            </label>

            <div className="relative w-52">
              <Search className="w-3.5 h-3.5 text-[#5B6470] dark:text-[#A7B0BA] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={cardQuery}
                onChange={(e) => setCardQuery(e.target.value)}
                placeholder="Поиск карты..."
                className="w-full pl-8 pr-2.5 py-1 text-xs bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7] placeholder:text-[#7A8491] dark:placeholder:text-[#7B8591]"
              />
            </div>
          </div>
        </div>

        {visibleCards.length === 0 ? (
          <div className="px-5 py-12 text-center text-xs text-[#5B6470] dark:text-[#A7B0BA]">
            По текущему фильтру карт не найдено.
          </div>
        ) : (
          <div className="overflow-auto max-h-[calc(100vh-180px)]">
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 z-20 shadow-[0_1px_0_0_#D4DAE1] dark:shadow-[0_1px_0_0_#3A414B]">
                <tr className="border-b border-[#D4DAE1] dark:border-[#3A414B] bg-[#ECEFF2] dark:bg-[#23282F] text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA]">
                  <th className="py-2.5 pl-5 pr-2 w-10">#</th>
                  <th className="py-2.5 px-3">Дисконтная карта</th>
                  <th className="py-2.5 px-3 text-right">Проведений</th>
                  <th className="py-2.5 px-3 text-right">Скидка по карте</th>
                  <th className="py-2.5 px-3 text-right">Мин. интервал</th>
                  <th className="py-2.5 px-3 text-right">Наличные 5%</th>
                  <th className="py-2.5 px-3">
                    {activeShift ? 'Последний чек' : 'Наполнитель'}
                  </th>
                  <th className="py-2.5 pl-3 pr-5 text-right">Статус</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D4DAE1] dark:divide-[#2B313A] text-xs">
                {visibleCards.map((row, idx) => {
                  const status = row.globalCard?.status ?? 'normal';
                  const hasFastGap = row.rapidRepeatCount > 0;
                  const topFlagText =
                    row.globalCard?.comment ||
                    row.globalCard?.flags
                      .slice(0, 2)
                      .map((f) => f.label)
                      .join(' · ') ||
                    '';

                  return (
                    <tr
                      key={row.cardNumber}
                      onClick={() => onInspect({ type: 'card', cardNumber: row.cardNumber })}
                      className="hover:bg-[#F4F5F7] dark:hover:bg-[#23282F] transition-colors cursor-pointer"
                    >
                      <td className="py-2.5 pl-5 pr-2 font-mono tabular-nums text-[#7A8491] dark:text-[#7B8591]">
                        {idx + 1}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold text-[#121417] dark:text-[#F3F5F7] tabular-nums">
                            {row.cardNumber}
                          </span>
                          {status !== 'normal' && <CardStatusText status={status} />}
                        </div>
                        {topFlagText && (
                          <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] truncate max-w-[280px] mt-0.5">
                            {topFlagText}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <span className="font-mono tabular-nums text-sm font-bold text-[#121417] dark:text-[#F3F5F7]">
                          {formatInt(row.count)}
                        </span>
                        {!activeShift && row.shiftsCount > 1 && (
                          <span className="ml-1.5 text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                            ({row.shiftsCount} см.)
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <div className="font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7]">
                          {formatMoney(row.totalDiscount)}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                          {formatPct(row.discountSharePct, 1)} от среза
                        </div>
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap ${
                          hasFastGap
                            ? 'text-[#DC2626] dark:text-[#F87171] font-semibold'
                            : 'text-[#5B6470] dark:text-[#A7B0BA]'
                        }`}
                      >
                        {formatDurationSec(row.minGapSec)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap text-[#121417] dark:text-[#F3F5F7]">
                        {row.cashExactCount > 0 ? (
                          <span>
                            {row.cashExactCount}
                            <span className="text-[#7A8491] dark:text-[#7B8591]">
                              {' '}
                              / {row.cashCount}
                            </span>
                          </span>
                        ) : (
                          <span className="text-[#7A8491] dark:text-[#7B8591]">0</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-[#5B6470] dark:text-[#A7B0BA] whitespace-nowrap">
                        {activeShift ? (
                          <span className="font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                            {formatShortDateTimeFromUtcMs(row.lastTimestampMs)}
                          </span>
                        ) : row.topFillerName ? (
                          <span className="text-[#121417] dark:text-[#F3F5F7]">
                            {row.topFillerName}
                            {row.uniqueFillersCount > 1 ? (
                              <span className="text-[#7A8491] dark:text-[#7B8591] ml-1">
                                +{row.uniqueFillersCount - 1}
                              </span>
                            ) : null}
                          </span>
                        ) : (
                          <span className="text-[#7A8491] dark:text-[#7B8591]">—</span>
                        )}
                      </td>
                      <td className="py-2.5 pl-3 pr-5 text-right whitespace-nowrap">
                        <RiskLevelText level={row.riskLevel} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
