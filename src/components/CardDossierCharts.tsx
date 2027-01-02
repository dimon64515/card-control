import { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { CardSummary, EnrichedReceipt } from '../types/audit';
import {
  formatInt,
  formatMoney,
  formatMoneyCompact,
  formatPct,
  isoToRuDate,
  toIsoDateFromUtcMs,
} from '../lib/formatters';
import { useTheme } from '../lib/theme';

interface CardDossierChartsProps {
  cardSummary: CardSummary;
  cardReceipts: EnrichedReceipt[];
  selectedIsoDate: string | null;
  onSelectIsoDate: (isoDate: string | null) => void;
  onSelectFiller: (fillerName: string) => void;
}

const WEEKDAYS_RU = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'] as const;

const MONTHS_RU = [
  'Январь',
  'Февраль',
  'Март',
  'Апрель',
  'Май',
  'Июнь',
  'Июль',
  'Август',
  'Сентябрь',
  'Октябрь',
  'Ноябрь',
  'Декабрь',
] as const;

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

function formatTypicalHour(h: number): string {
  const norm = ((h % 24) + 24) % 24;
  const totalMin = Math.round(norm * 60) % (24 * 60);
  return `${pad2(Math.floor(totalMin / 60))}:${pad2(totalMin % 60)}`;
}

function isReceiptAnomalous(r: EnrichedReceipt): boolean {
  if (r.cardStatus === 'whitelist') return false;
  return r.isBehaviorAnomaly || r.isRapidRepeat;
}

interface DayBucket {
  isoDate: string;
  count: number;
  anomalyCount: number;
  totalAmount: number;
  totalDiscount: number;
  fillers: string[];
}

interface PaymentSlice {
  key: string;
  name: string;
  count: number;
  amount: number;
  pct: number;
  color: string;
}

interface HourBucket {
  hour: number;
  hourLabel: string;
  normalCount: number;
  anomalyCount: number;
  total: number;
}

interface FillerChartRow {
  fillerName: string;
  shortName: string;
  isUnassigned: boolean;
  normalCount: number;
  anomalyCount: number;
  total: number;
  sharePct: number;
  totalDiscount: number;
}

function shortenFillerName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length <= 15) return trimmed;
  const parts = trimmed.split(/\s+/);
  if (parts.length >= 2) {
    const surname = parts[0];
    const initials = parts
      .slice(1)
      .map((p) => (p ? `${p[0]}.` : ''))
      .join('');
    const compact = `${surname} ${initials}`.trim();
    if (compact.length <= 16) return compact;
  }
  return `${trimmed.slice(0, 14)}…`;
}

export function CardDossierCharts({
  cardSummary,
  cardReceipts,
  selectedIsoDate,
  onSelectIsoDate,
  onSelectFiller,
}: CardDossierChartsProps) {
  const { isDark } = useTheme();

  // 1. Daily aggregation for calendar heatmap
  const { dayMap, availableMonths } = useMemo(() => {
    const map = new Map<string, DayBucket>();
    const monthSet = new Set<string>();

    for (const r of cardReceipts) {
      const iso = toIsoDateFromUtcMs(r.timestampMs);
      const ym = iso.slice(0, 7); // YYYY-MM
      monthSet.add(ym);

      let bucket = map.get(iso);
      if (!bucket) {
        bucket = {
          isoDate: iso,
          count: 0,
          anomalyCount: 0,
          totalAmount: 0,
          totalDiscount: 0,
          fillers: [],
        };
        map.set(iso, bucket);
      }
      bucket.count++;
      if (isReceiptAnomalous(r)) bucket.anomalyCount++;
      bucket.totalAmount += r.amount;
      bucket.totalDiscount += r.estimatedDiscount;
      if (r.fillerName && !bucket.fillers.includes(r.fillerName)) {
        bucket.fillers.push(r.fillerName);
      }
    }

    const months = Array.from(monthSet).sort();
    return { dayMap: map, availableMonths: months };
  }, [cardReceipts]);

  const [activeMonth, setActiveMonth] = useState<string>(
    () => availableMonths[availableMonths.length - 1] ?? ''
  );

  useEffect(() => {
    setActiveMonth(availableMonths[availableMonths.length - 1] ?? '');
  }, [cardSummary.cardNumber, availableMonths]);

  const activeMonthIdx = availableMonths.indexOf(activeMonth);

  const calendarCells = useMemo(() => {
    if (!activeMonth || !/^\d{4}-\d{2}$/.test(activeMonth)) return [];
    const [yStr, mStr] = activeMonth.split('-');
    const year = Number(yStr);
    const monthIdx = Number(mStr) - 1;
    const daysInMonth = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
    // JS getUTCDay(): 0=Sun..6=Sat -> Monday-first offset 0..6
    const firstWeekday = (new Date(Date.UTC(year, monthIdx, 1)).getUTCDay() + 6) % 7;

    const cells: Array<{
      key: string;
      dayNum: number | null;
      isoDate: string | null;
      bucket: DayBucket | null;
    }> = [];

    for (let i = 0; i < firstWeekday; i++) {
      cells.push({ key: `pad_${i}`, dayNum: null, isoDate: null, bucket: null });
    }
    for (let day = 1; day <= daysInMonth; day++) {
      const isoDate = `${year}-${pad2(monthIdx + 1)}-${pad2(day)}`;
      cells.push({
        key: isoDate,
        dayNum: day,
        isoDate,
        bucket: dayMap.get(isoDate) ?? null,
      });
    }
    return cells;
  }, [activeMonth, dayMap]);

  const activeMonthLabel = useMemo(() => {
    if (!activeMonth || !/^\d{4}-\d{2}$/.test(activeMonth)) return '';
    const [yStr, mStr] = activeMonth.split('-');
    const mIdx = Number(mStr) - 1;
    return `${MONTHS_RU[mIdx] ?? mStr} ${yStr}`;
  }, [activeMonth]);

  const activeDaysInMonth = useMemo(() => {
    let cnt = 0;
    for (const c of calendarCells) {
      if (c.bucket && c.bucket.count > 0) cnt++;
    }
    return cnt;
  }, [calendarCells]);

  // 2. Payment types breakdown
  const paymentSlices = useMemo<PaymentSlice[]>(() => {
    let cardCount = 0;
    let cardAmount = 0;
    let cashNormalCount = 0;
    let cashNormalAmount = 0;
    let cashExactCount = 0;
    let cashExactAmount = 0;
    let otherCount = 0;
    let otherAmount = 0;

    for (const r of cardReceipts) {
      if (r.paymentType === 'card') {
        cardCount++;
        cardAmount += r.amount;
      } else if (r.paymentType === 'cash') {
        if (r.isCashExactDiscount) {
          cashExactCount++;
          cashExactAmount += r.amount;
        } else {
          cashNormalCount++;
          cashNormalAmount += r.amount;
        }
      } else {
        otherCount++;
        otherAmount += r.amount;
      }
    }

    const total = cardReceipts.length || 1;
    const list: PaymentSlice[] = [];

    if (cardCount > 0) {
      list.push({
        key: 'card',
        name: 'Безнал (б/н)',
        count: cardCount,
        amount: cardAmount,
        pct: (cardCount / total) * 100,
        color: isDark ? '#46B958' : '#2E8B3C',
      });
    }
    if (cashNormalCount > 0) {
      list.push({
        key: 'cash_normal',
        name: 'Наличные',
        count: cashNormalCount,
        amount: cashNormalAmount,
        pct: (cashNormalCount / total) * 100,
        color: '#E6C800',
      });
    }
    if (cashExactCount > 0) {
      list.push({
        key: 'cash_exact',
        name: 'Нал. (сдача = скидке)',
        count: cashExactCount,
        amount: cashExactAmount,
        pct: (cashExactCount / total) * 100,
        color: isDark ? '#F87171' : '#DC2626',
      });
    }
    if (otherCount > 0) {
      list.push({
        key: 'other',
        name: 'Прочие',
        count: otherCount,
        amount: otherAmount,
        pct: (otherCount / total) * 100,
        color: isDark ? '#66707D' : '#8E97A4',
      });
    }

    return list;
  }, [cardReceipts, isDark]);

  // 3. Time-of-day (24h) stacked distribution
  const hourlyBuckets = useMemo<HourBucket[]>(() => {
    const arr: HourBucket[] = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      hourLabel: pad2(hour),
      normalCount: 0,
      anomalyCount: 0,
      total: 0,
    }));

    for (const r of cardReceipts) {
      const h = new Date(r.timestampMs).getUTCHours();
      arr[h].total++;
      if (isReceiptAnomalous(r)) arr[h].anomalyCount++;
      else arr[h].normalCount++;
    }
    return arr;
  }, [cardReceipts]);

  const typicalHoursLabel = useMemo(() => {
    const hrs = cardSummary.behavior?.typicalHours ?? [];
    if (hrs.length === 0) return null;
    return `Привычно: ~${hrs.map(formatTypicalHour).join(' и ')}`;
  }, [cardSummary.behavior]);

  // 4. Cashiers / Fillers stacked distribution
  const fillerRows = useMemo<FillerChartRow[]>(() => {
    const map = new Map<
      string,
      {
        fillerName: string;
        isUnassigned: boolean;
        normalCount: number;
        anomalyCount: number;
        totalDiscount: number;
      }
    >();

    for (const r of cardReceipts) {
      const key = r.fillerName ?? '__unassigned__';
      let entry = map.get(key);
      if (!entry) {
        entry = {
          fillerName: r.fillerName ?? 'Нет в табеле',
          isUnassigned: r.fillerName === null,
          normalCount: 0,
          anomalyCount: 0,
          totalDiscount: 0,
        };
        map.set(key, entry);
      }
      if (isReceiptAnomalous(r)) entry.anomalyCount++;
      else entry.normalCount++;
      entry.totalDiscount += r.estimatedDiscount;
    }

    const total = cardReceipts.length || 1;
    return Array.from(map.values())
      .map((e) => {
        const cnt = e.normalCount + e.anomalyCount;
        return {
          fillerName: e.fillerName,
          shortName: shortenFillerName(e.fillerName),
          isUnassigned: e.isUnassigned,
          normalCount: e.normalCount,
          anomalyCount: e.anomalyCount,
          total: cnt,
          sharePct: (cnt / total) * 100,
          totalDiscount: e.totalDiscount,
        };
      })
      .sort((a, b) => {
        if (a.isUnassigned !== b.isUnassigned) return a.isUnassigned ? 1 : -1;
        return b.total - a.total;
      });
  }, [cardReceipts]);

  const hasAssignedFillers = fillerRows.some((f) => !f.isUnassigned);

  const chartGridStroke = isDark ? '#2B313A' : '#E5E9EF';
  const chartTickFill = isDark ? '#A7B0BA' : '#5B6470';
  const normalBarColor = isDark ? '#94A3B8' : '#1E242B';
  const fillerNormalBarColor = '#E6C800';
  const anomalyBarColor = isDark ? '#F87171' : '#DC2626';

  return (
    <div className="space-y-4 pb-5 border-b border-[#D4DAE1] dark:border-[#3A414B]">
      {/* Row 1: Calendar + Payment Methods */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Calendar Activity Heatmap */}
        <div className="rounded-lg border border-[#D4DAE1] dark:border-[#3A414B] bg-white dark:bg-[#1B1F24] p-3.5 flex flex-col justify-between gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                Календарь заправок
              </h3>
              <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] tabular-nums">
                {activeMonthLabel} · активных дней: {activeDaysInMonth}
              </p>
            </div>
            <div className="flex items-center gap-1">
              {selectedIsoDate && (
                <button
                  type="button"
                  onClick={() => onSelectIsoDate(null)}
                  className="px-2 py-0.5 text-[11px] font-medium text-[#9A7B00] dark:text-[#E6C800] hover:underline whitespace-nowrap"
                >
                  Сбросить
                </button>
              )}
              {availableMonths.length > 1 && (
                <div className="inline-flex items-center border border-[#D4DAE1] dark:border-[#3A414B] rounded-md overflow-hidden">
                  <button
                    type="button"
                    disabled={activeMonthIdx <= 0}
                    onClick={() => {
                      if (activeMonthIdx > 0) setActiveMonth(availableMonths[activeMonthIdx - 1]);
                    }}
                    aria-label="Предыдущий месяц"
                    className="p-1 text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] disabled:opacity-30"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={activeMonthIdx === -1 || activeMonthIdx >= availableMonths.length - 1}
                    onClick={() => {
                      if (activeMonthIdx < availableMonths.length - 1) {
                        setActiveMonth(availableMonths[activeMonthIdx + 1]);
                      }
                    }}
                    aria-label="Следующий месяц"
                    className="p-1 text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] disabled:opacity-30 border-l border-[#D4DAE1] dark:border-[#3A414B]"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* 7-column Mon–Sun Grid */}
          <div className="space-y-1">
            <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-medium text-[#7A8491] dark:text-[#7B8591]">
              {WEEKDAYS_RU.map((wd) => (
                <div key={wd} className="py-0.5">
                  {wd}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {calendarCells.map((cell) => {
                if (cell.dayNum === null || !cell.isoDate) {
                  return <div key={cell.key} className="h-8" />;
                }

                const b = cell.bucket;
                const isSelected = selectedIsoDate === cell.isoDate;

                if (!b || b.count === 0) {
                  return (
                    <div
                      key={cell.key}
                      className="h-8 rounded-md flex items-center justify-center text-[11px] font-mono tabular-nums text-[#BFC7D1] dark:text-[#4B5563] bg-[#F8F9FB] dark:bg-[#16191D]"
                    >
                      {cell.dayNum}
                    </div>
                  );
                }

                const hasAnom = b.anomalyCount > 0;
                const cellTone = hasAnom
                  ? 'bg-[#FEE2E2] dark:bg-[#F87171]/20 text-[#991B1B] dark:text-[#FCA5A5] ring-1 ring-inset ring-[#DC2626]/45 dark:ring-[#F87171]/45 font-semibold'
                  : b.count >= 3
                    ? 'bg-[#E6C800] text-[#121417] font-semibold'
                    : b.count === 2
                      ? 'bg-[#FEF08A]/75 dark:bg-[#E6C800]/25 text-[#121417] dark:text-[#FDE047] font-semibold'
                      : 'bg-[#E5E9EF] dark:bg-[#2C333C] text-[#121417] dark:text-[#F3F5F7] font-medium';

                const tooltipLines = [
                  `${isoToRuDate(b.isoDate)}: ${b.count} чек. · ${formatMoneyCompact(b.totalAmount)} (скидка ${formatMoney(b.totalDiscount)})`,
                  b.fillers.length > 0 ? `Наполнители: ${b.fillers.join(', ')}` : null,
                  hasAnom ? `Есть отклонения (${b.anomalyCount})` : null,
                  'Нажмите, чтобы отфильтровать хронологию за этот день',
                ]
                  .filter(Boolean)
                  .join('\n');

                return (
                  <button
                    key={cell.key}
                    type="button"
                    title={tooltipLines}
                    onClick={() => onSelectIsoDate(isSelected ? null : cell.isoDate)}
                    className={`h-8 rounded-md flex flex-col items-center justify-center leading-none transition-all cursor-pointer ${cellTone} ${
                      isSelected
                        ? 'ring-2 ring-[#121417] dark:ring-[#F3F5F7] ring-offset-1 ring-offset-white dark:ring-offset-[#1B1F24]'
                        : 'hover:brightness-95 dark:hover:brightness-110'
                    }`}
                  >
                    <span className="text-[11px] font-mono tabular-nums">{cell.dayNum}</span>
                    {b.count >= 2 && (
                      <span className="text-[9px] font-mono tabular-nums opacity-85 mt-0.5">
                        ×{b.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Compact Calendar Legend */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[10px] text-[#5B6470] dark:text-[#A7B0BA]">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#E5E9EF] dark:bg-[#2C333C] inline-block" />
                1×
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#FEF08A] dark:bg-[#E6C800]/30 inline-block" />
                2×
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#E6C800] inline-block" />
                3+×
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#FEE2E2] dark:bg-[#F87171]/30 ring-1 ring-inset ring-[#DC2626]/50 inline-block" />
                Отклонение
              </span>
            </div>
            <span className="text-[#7A8491] dark:text-[#7B8591]">Клик — фильтр дня</span>
          </div>
        </div>

        {/* Payment Methods Breakdown */}
        <div className="rounded-lg border border-[#D4DAE1] dark:border-[#3A414B] bg-white dark:bg-[#1B1F24] p-3.5 flex flex-col justify-between gap-3">
          <div>
            <h3 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
              Виды оплат
            </h3>
            <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] tabular-nums">
              Всего {formatInt(cardReceipts.length)} чек. на {formatMoneyCompact(cardSummary.totalAmount)}
            </p>
          </div>

          <div className="flex items-center gap-4 flex-1">
            <div className="relative w-32 h-32 shrink-0">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={paymentSlices}
                    dataKey="count"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={38}
                    outerRadius={56}
                    paddingAngle={paymentSlices.length > 1 ? 2 : 0}
                    stroke="none"
                    isAnimationActive={false}
                  >
                    {paymentSlices.map((s) => (
                      <Cell key={s.key} fill={s.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    content={({ active, payload }) => {
                      if (!active || !payload || payload.length === 0) return null;
                      const d = payload[0].payload as PaymentSlice;
                      return (
                        <div className="rounded-md border border-[#D4DAE1] dark:border-[#3A414B] bg-white dark:bg-[#23282F] px-2.5 py-1.5 text-[11px] shadow-sm">
                          <div className="font-semibold text-[#121417] dark:text-[#F3F5F7]">
                            {d.name}
                          </div>
                          <div className="font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA] mt-0.5">
                            {d.count} чек. ({formatPct(d.pct, 0)}) · {formatMoneyCompact(d.amount)}
                          </div>
                        </div>
                      );
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
              <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                <span className="text-base font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] leading-none">
                  {cardReceipts.length}
                </span>
                <span className="text-[10px] text-[#7A8491] dark:text-[#7B8591] mt-0.5">чек.</span>
              </div>
            </div>

            <div className="flex-1 min-w-0 space-y-2.5">
              {paymentSlices.map((s) => (
                <div key={s.key} className="space-y-0.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-xs shrink-0"
                        style={{ backgroundColor: s.color }}
                      />
                      <span className="text-[#121417] dark:text-[#F3F5F7] truncate font-medium">
                        {s.name}
                      </span>
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7] shrink-0">
                      {formatPct(s.pct, 0)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA] pl-4">
                    <span>{s.count} чек.</span>
                    <span>{formatMoneyCompact(s.amount)}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {cardSummary.cashExactDiscountCount > 0 ? (
            <p className="text-[10px] text-[#9A7B00] dark:text-[#E6C800] leading-snug pt-1 border-t border-[#D4DAE1]/70 dark:border-[#3A414B]/70">
              Красным выделены наличные чеки, где сдача по кассе совпала со скидкой 5%.
            </p>
          ) : (
            <p className="text-[10px] text-[#7A8491] dark:text-[#7B8591] leading-snug pt-1 border-t border-[#D4DAE1]/70 dark:border-[#3A414B]/70">
              Наличных чеков со сдачей в размер скидки 5% не выявлено.
            </p>
          )}
        </div>
      </div>

      {/* Row 2: Time of Day + Cashiers / Fillers */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Time-of-Day 24h Chart */}
        <div className="rounded-lg border border-[#D4DAE1] dark:border-[#3A414B] bg-white dark:bg-[#1B1F24] p-3.5 flex flex-col gap-2.5">
          <div className="flex items-baseline justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                Время суток (00–23 ч)
              </h3>
              <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                {typicalHoursLabel ?? 'Распределение проведений по часам'}
              </p>
            </div>
            <div className="flex items-center gap-2 text-[10px] text-[#5B6470] dark:text-[#A7B0BA] shrink-0">
              <span className="inline-flex items-center gap-1">
                <span
                  className="w-2 h-2 rounded-xs inline-block"
                  style={{ backgroundColor: normalBarColor }}
                />
                Обычн.
              </span>
              <span className="inline-flex items-center gap-1">
                <span
                  className="w-2 h-2 rounded-xs inline-block"
                  style={{ backgroundColor: anomalyBarColor }}
                />
                Нетип.
              </span>
            </div>
          </div>

          <div className="h-44 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={hourlyBuckets} margin={{ top: 6, right: 4, left: -24, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartGridStroke} />
                <XAxis
                  dataKey="hourLabel"
                  ticks={['00', '04', '08', '12', '16', '20', '23']}
                  tick={{ fontSize: 10, fill: chartTickFill, fontFamily: 'JetBrains Mono' }}
                  axisLine={{ stroke: chartGridStroke }}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fontSize: 10, fill: chartTickFill, fontFamily: 'JetBrains Mono' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ fill: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(18,20,23,0.04)' }}
                  content={({ active, payload }) => {
                    if (!active || !payload || payload.length === 0) return null;
                    const d = payload[0].payload as HourBucket;
                    if (d.total === 0) return null;
                    return (
                      <div className="rounded-md border border-[#D4DAE1] dark:border-[#3A414B] bg-white dark:bg-[#23282F] px-2.5 py-1.5 text-[11px] shadow-sm">
                        <div className="font-mono font-semibold text-[#121417] dark:text-[#F3F5F7]">
                          {d.hourLabel}:00–{d.hourLabel}:59
                        </div>
                        <div className="text-[#5B6470] dark:text-[#A7B0BA] font-mono tabular-nums mt-0.5">
                          Всего: {d.total}
                          {d.anomalyCount > 0 ? ` · нетип.: ${d.anomalyCount}` : ''}
                        </div>
                      </div>
                    );
                  }}
                />
                <Bar
                  dataKey="normalCount"
                  stackId="hour"
                  fill={normalBarColor}
                  radius={[2, 2, 0, 0]}
                  maxBarSize={14}
                  isAnimationActive={false}
                />
                <Bar
                  dataKey="anomalyCount"
                  stackId="hour"
                  fill={anomalyBarColor}
                  radius={[2, 2, 0, 0]}
                  maxBarSize={14}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Cashiers / Fillers Stacked Horizontal Chart */}
        <div className="rounded-lg border border-[#D4DAE1] dark:border-[#3A414B] bg-white dark:bg-[#1B1F24] p-3.5 flex flex-col gap-2.5">
          <div className="flex items-baseline justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                По кассирам / наполнителям
              </h3>
              <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                {hasAssignedFillers
                  ? 'Нажмите на столбец, чтобы открыть кассира'
                  : 'Привязка к сменам не заполнена'}
              </p>
            </div>
            {hasAssignedFillers && (
              <div className="flex items-center gap-2 text-[10px] text-[#5B6470] dark:text-[#A7B0BA] shrink-0">
                <span className="inline-flex items-center gap-1">
                  <span
                    className="w-2 h-2 rounded-xs inline-block"
                    style={{ backgroundColor: fillerNormalBarColor }}
                  />
                  Обычн.
                </span>
                <span className="inline-flex items-center gap-1">
                  <span
                    className="w-2 h-2 rounded-xs inline-block"
                    style={{ backgroundColor: anomalyBarColor }}
                  />
                  Нетип.
                </span>
              </div>
            )}
          </div>

          {!hasAssignedFillers ? (
            <div className="flex-1 flex items-center justify-center text-center px-4 py-8 text-xs text-[#7A8491] dark:text-[#7B8591]">
              Фамилии наполнителей не привязаны — заполните смены в «Журнале показателей», чтобы видеть разбивку по кассирам.
            </div>
          ) : (
            <div
              className="w-full"
              style={{ height: Math.max(176, Math.min(280, fillerRows.length * 32 + 24)) }}
            >
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={fillerRows}
                  layout="vertical"
                  margin={{ top: 4, right: 12, left: 0, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke={chartGridStroke} />
                  <XAxis
                    type="number"
                    allowDecimals={false}
                    tick={{ fontSize: 10, fill: chartTickFill, fontFamily: 'JetBrains Mono' }}
                    axisLine={{ stroke: chartGridStroke }}
                    tickLine={false}
                  />
                  <YAxis
                    type="category"
                    dataKey="shortName"
                    width={96}
                    tick={{ fontSize: 11, fill: isDark ? '#E2E8F0' : '#121417' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(18,20,23,0.04)' }}
                    content={({ active, payload }) => {
                      if (!active || !payload || payload.length === 0) return null;
                      const d = payload[0].payload as FillerChartRow;
                      return (
                        <div className="rounded-md border border-[#D4DAE1] dark:border-[#3A414B] bg-white dark:bg-[#23282F] px-2.5 py-1.5 text-[11px] shadow-sm">
                          <div className="font-semibold text-[#121417] dark:text-[#F3F5F7]">
                            {d.fillerName}
                          </div>
                          <div className="font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA] mt-0.5">
                            {d.total} чек. ({formatPct(d.sharePct, 0)}) · скидка{' '}
                            {formatMoney(d.totalDiscount)}
                          </div>
                          {d.anomalyCount > 0 && (
                            <div className="font-mono tabular-nums text-[#DC2626] dark:text-[#F87171] font-medium mt-0.5">
                              Нетипичных операций: {d.anomalyCount}
                            </div>
                          )}
                        </div>
                      );
                    }}
                  />
                  <Bar
                    dataKey="normalCount"
                    stackId="filler"
                    fill={fillerNormalBarColor}
                    radius={[0, 3, 3, 0]}
                    barSize={16}
                    isAnimationActive={false}
                    className="cursor-pointer"
                    onClick={(data) => {
                      const row = data?.payload as FillerChartRow | undefined;
                      if (row && !row.isUnassigned) onSelectFiller(row.fillerName);
                    }}
                  />
                  <Bar
                    dataKey="anomalyCount"
                    stackId="filler"
                    fill={anomalyBarColor}
                    radius={[0, 3, 3, 0]}
                    barSize={16}
                    isAnimationActive={false}
                    className="cursor-pointer"
                    onClick={(data) => {
                      const row = data?.payload as FillerChartRow | undefined;
                      if (row && !row.isUnassigned) onSelectFiller(row.fillerName);
                    }}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
