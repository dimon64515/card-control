import React, { useEffect, useMemo, useState } from 'react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowDownRight,
  ArrowUpRight,
  Calendar,
  ChevronLeft,
  ChevronRight,
  GitCompareArrows,
  Minus,
} from 'lucide-react';
import { ComputedEquipmentRow, ComputedShiftRow } from '../types';
import {
  addDaysIso,
  formatDurationHMS,
  formatMonthLabelRu,
  formatRuNum,
  isoToRuDate,
} from '../formulaEngine';
import {
  AnalyticsPoint,
  buildAnalyticsDataset,
  ChartGranularity,
  CompareMode,
  DateRange,
  diffDaysIso,
  formatRangeLabelRu,
  getMonthBoundsIso,
  MetricDelta,
  PeriodPreset,
  ShiftFilterMode,
} from '../analyticsEngine';
import { useTheme } from '../../../lib/theme';

interface EquipmentAnalyticsViewProps {
  computedRows: ComputedEquipmentRow[];
  selectedMonth: string;
  availableMonths: string[];
  onSelectMonth: (month: string) => void;
  todayIso?: string;
  imbalanceGreenMaxM3?: number;
}

function getLocalTodayIso(): string {
  const now = new Date();
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function formatSpacedInt(n: number): string {
  if (!Number.isFinite(n)) return '0';
  return Math.round(n).toLocaleString('ru-RU');
}

function formatSignedPct(val: number, decimals = 1): string {
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(decimals).replace('.', ',')}%`;
}

function formatSignedNum(val: number, decimals = 0): string {
  const sign = val > 0 ? '+' : '';
  if (decimals === 0) {
    return `${sign}${Math.round(val).toLocaleString('ru-RU')}`;
  }
  return `${sign}${val.toFixed(decimals).replace('.', ',')}`;
}

interface MiniSparklineProps {
  values: number[];
  stroke: string;
  fill: string;
}

const MiniSparkline: React.FC<MiniSparklineProps> = ({ values, stroke, fill }) => {
  if (values.length < 2) {
    return <div className="h-7" aria-hidden="true" />;
  }
  const width = 120;
  const height = 28;
  const padY = 3;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;

  const coords = values.map((v, idx) => {
    const x = (idx / (values.length - 1)) * width;
    const y = height - padY - ((v - min) / span) * (height - padY * 2);
    return { x, y };
  });

  const linePath = coords
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L${width},${height} L0,${height} Z`;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className="w-full h-7 overflow-visible"
      aria-hidden="true"
    >
      <path d={areaPath} fill={fill} />
      <path
        d={linePath}
        fill="none"
        stroke={stroke}
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
};

interface DeltaDisplayProps {
  delta: MetricDelta;
  higherIsBetter: boolean;
  unit?: string;
  absDecimals?: number;
  showAbs?: boolean;
  isPercentagePoints?: boolean;
}

const DeltaDisplay: React.FC<DeltaDisplayProps> = ({
  delta,
  higherIsBetter,
  unit = '',
  absDecimals = 0,
  showAbs = false,
  isPercentagePoints = false,
}) => {
  if (!delta.hasPrev) return null;

  const metricChange = isPercentagePoints ? delta.abs : delta.pct ?? delta.abs;
  const isNeutral = Math.abs(metricChange) < 0.05;
  const isPositiveMove = isNeutral
    ? null
    : higherIsBetter
      ? delta.abs > 0
      : delta.abs < 0;

  const toneClass = isNeutral
    ? 'text-[#5B6470] dark:text-[#A7B0BA]'
    : isPositiveMove
      ? 'text-[#2E8B3C] dark:text-[#46B958]'
      : 'text-[#DC2626] dark:text-[#F87171]';

  const Icon = isNeutral ? Minus : delta.abs > 0 ? ArrowUpRight : ArrowDownRight;

  return (
    <div className={`inline-flex items-center gap-1 text-[11px] font-mono tabular-nums font-medium ${toneClass}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>
        {isPercentagePoints
          ? `${formatSignedNum(delta.abs, 1)} п.п.`
          : delta.pct !== null
            ? formatSignedPct(delta.pct, 1)
            : `${formatSignedNum(delta.abs, absDecimals)}${unit ? ` ${unit}` : ''}`}
      </span>
      {showAbs && !isPercentagePoints && delta.pct !== null && (
        <span className="text-[#5B6470] dark:text-[#A7B0BA] font-normal">
          ({formatSignedNum(delta.abs, absDecimals)}
          {unit ? ` ${unit}` : ''})
        </span>
      )}
    </div>
  );
};

interface TooltipCardProps {
  title: string;
  subtitle?: string | null;
  rows: {
    label: string;
    value: string;
    color?: string;
    highlight?: 'good' | 'bad' | 'muted';
  }[];
}

const ChartTooltipCard: React.FC<TooltipCardProps> = ({ title, subtitle, rows }) => (
  <div className="bg-white dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg px-3 py-2.5 shadow-lg text-xs min-w-[190px]">
    <div className="font-semibold text-[#121417] dark:text-[#F3F5F7] mb-0.5">{title}</div>
    {subtitle && (
      <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] mb-1.5">{subtitle}</div>
    )}
    <div className="space-y-1 pt-1 border-t border-[#E6EAEF] dark:border-[#323943]">
      {rows.map((r, i) => (
        <div key={i} className="flex items-center justify-between gap-4">
          <span className="inline-flex items-center gap-1.5 text-[#5B6470] dark:text-[#A7B0BA]">
            {r.color && (
              <span
                className="w-2 h-2 rounded-[2px] shrink-0"
                style={{ backgroundColor: r.color }}
                aria-hidden="true"
              />
            )}
            <span>{r.label}</span>
          </span>
          <span
            className={`font-mono tabular-nums font-semibold ${
              r.highlight === 'good'
                ? 'text-[#2E8B3C] dark:text-[#46B958]'
                : r.highlight === 'bad'
                  ? 'text-[#DC2626] dark:text-[#F87171]'
                  : r.highlight === 'muted'
                    ? 'text-[#5B6470] dark:text-[#A7B0BA] font-normal'
                    : 'text-[#121417] dark:text-[#F3F5F7]'
            }`}
          >
            {r.value}
          </span>
        </div>
      ))}
    </div>
  </div>
);

export const EquipmentAnalyticsView: React.FC<EquipmentAnalyticsViewProps> = ({
  computedRows,
  selectedMonth,
  availableMonths,
  onSelectMonth,
  todayIso: todayIsoProp,
  imbalanceGreenMaxM3 = -250,
}) => {
  const { isDark } = useTheme();
  const todayIso = todayIsoProp || getLocalTodayIso();

  // Discover populated date bounds in the journal
  const dataBounds = useMemo(() => {
    let minIso: string | null = null;
    let maxIso: string | null = null;
    for (const r of computedRows) {
      if (r.rowType !== 'shift') continue;
      const s = r as ComputedShiftRow;
      const populated =
        s.soldTotalM3 > 0 ||
        s.gasInShiftM3 > 0 ||
        s.elecConsumedKwh > 0 ||
        (s.kuTotalShiftMin ?? 0) > 0;
      if (!populated) continue;
      if (!minIso || s.isoDate < minIso) minIso = s.isoDate;
      if (!maxIso || s.isoDate > maxIso) maxIso = s.isoDate;
    }
    return { minIso, maxIso };
  }, [computedRows]);

  // Anchor date for rolling presets (7d/14d/30d): today if journal has data on/after today, else latest populated day
  const rollingAnchorIso = useMemo(() => {
    if (!dataBounds.maxIso) return todayIso;
    return todayIso <= dataBounds.maxIso ? todayIso : dataBounds.maxIso;
  }, [dataBounds.maxIso, todayIso]);

  // Initial range: selectedMonth if specific, otherwise latest populated month (or rolling 30d)
  const computeInitialRange = (): { preset: PeriodPreset; range: DateRange } => {
    if (selectedMonth !== 'ALL' && /^\d{4}-\d{2}$/.test(selectedMonth)) {
      return { preset: 'month', range: getMonthBoundsIso(selectedMonth) };
    }
    if (dataBounds.maxIso) {
      const latestMonth = dataBounds.maxIso.slice(0, 7);
      return { preset: 'month', range: getMonthBoundsIso(latestMonth) };
    }
    return {
      preset: '30d',
      range: { startIso: addDaysIso(todayIso, -29), endIso: todayIso },
    };
  };

  const initial = useMemo(computeInitialRange, []);
  const [activePreset, setActivePreset] = useState<PeriodPreset>(initial.preset);
  const [dateRange, setDateRange] = useState<DateRange>(initial.range);
  const [compareMode, setCompareMode] = useState<CompareMode>('prev_period');
  const [customCompareRange, setCustomCompareRange] = useState<DateRange>(() => {
    const span = Math.max(0, diffDaysIso(initial.range.startIso, initial.range.endIso));
    const end = addDaysIso(initial.range.startIso, -1);
    return { startIso: addDaysIso(end, -span), endIso: end };
  });
  const [shiftFilter, setShiftFilter] = useState<ShiftFilterMode>('all');
  const [granularity, setGranularity] = useState<ChartGranularity>('auto');

  // Local chart display toggles
  const [realizationChartType, setRealizationChartType] = useState<'bar' | 'line'>('bar');
  const [showTrendLine, setShowTrendLine] = useState<boolean>(true);
  const [imbalanceUnit, setImbalanceUnit] = useState<'pct' | 'm3'>('pct');
  const [kuChartMode, setKuChartMode] = useState<'hours' | 'productivity'>('hours');
  const [secondaryChartMode, setSecondaryChartMode] = useState<'weekday' | 'traffic'>('weekday');

  const didHydrateInitialBoundsRef = React.useRef<boolean>(Boolean(dataBounds.maxIso));

  // Keep range synced if journal hydrated asynchronously after initial mount
  useEffect(() => {
    if (!dataBounds.maxIso || didHydrateInitialBoundsRef.current) return;
    didHydrateInitialBoundsRef.current = true;
    const latestMonth = dataBounds.maxIso.slice(0, 7);
    const bounds = getMonthBoundsIso(latestMonth);
    setActivePreset('month');
    setDateRange(bounds);
    const span = Math.max(0, diffDaysIso(bounds.startIso, bounds.endIso));
    const compEnd = addDaysIso(bounds.startIso, -1);
    setCustomCompareRange({ startIso: addDaysIso(compEnd, -span), endIso: compEnd });
  }, [dataBounds.maxIso]);

  // Preset handlers
  const applyPreset = (preset: PeriodPreset) => {
    setActivePreset(preset);
    if (preset === 'today') {
      setDateRange({ startIso: todayIso, endIso: todayIso });
    } else if (preset === 'yesterday') {
      const yest = addDaysIso(todayIso, -1);
      setDateRange({ startIso: yest, endIso: yest });
    } else if (preset === '7d') {
      setDateRange({ startIso: addDaysIso(rollingAnchorIso, -6), endIso: rollingAnchorIso });
    } else if (preset === '14d') {
      setDateRange({ startIso: addDaysIso(rollingAnchorIso, -13), endIso: rollingAnchorIso });
    } else if (preset === '30d') {
      setDateRange({ startIso: addDaysIso(rollingAnchorIso, -29), endIso: rollingAnchorIso });
    } else if (preset === 'month') {
      const mKey = rollingAnchorIso.slice(0, 7);
      setDateRange(getMonthBoundsIso(mKey));
      if (availableMonths.includes(mKey)) onSelectMonth(mKey);
    } else if (preset === 'prev_month') {
      const [y, m] = rollingAnchorIso.slice(0, 7).split('-').map(Number);
      const prevDt = new Date(Date.UTC(y, m - 2, 1));
      const prevKey = `${prevDt.getUTCFullYear()}-${String(prevDt.getUTCMonth() + 1).padStart(2, '0')}`;
      setDateRange(getMonthBoundsIso(prevKey));
      if (availableMonths.includes(prevKey)) onSelectMonth(prevKey);
    } else if (preset === 'all') {
      if (dataBounds.minIso && dataBounds.maxIso) {
        setDateRange({ startIso: dataBounds.minIso, endIso: dataBounds.maxIso });
      }
    }
  };

  // ±1 day shift (shifts current date or entire window by deltaDays)
  const shiftByDays = (deltaDays: number) => {
    setActivePreset('custom');
    setDateRange((prev) => ({
      startIso: addDaysIso(prev.startIso, deltaDays),
      endIso: addDaysIso(prev.endIso, deltaDays),
    }));
  };

  // Shift entire window by its own duration (e.g. previous/next 7-day or month block)
  const shiftByPeriod = (direction: -1 | 1) => {
    const span = Math.max(0, diffDaysIso(dateRange.startIso, dateRange.endIso)) + 1;
    // If currently a full calendar month, jump by whole calendar month
    const startM = dateRange.startIso.slice(0, 7);
    const endM = dateRange.endIso.slice(0, 7);
    if (startM === endM) {
      const b = getMonthBoundsIso(startM);
      if (dateRange.startIso === b.startIso && dateRange.endIso === b.endIso) {
        const [y, m] = startM.split('-').map(Number);
        const dt = new Date(Date.UTC(y, m - 1 + direction, 1));
        const nextKey = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
        setActivePreset('month');
        setDateRange(getMonthBoundsIso(nextKey));
        if (availableMonths.includes(nextKey)) onSelectMonth(nextKey);
        return;
      }
    }
    setActivePreset('custom');
    setDateRange((prev) => ({
      startIso: addDaysIso(prev.startIso, direction * span),
      endIso: addDaysIso(prev.endIso, direction * span),
    }));
  };

  const handleMonthDropdownChange = (monthKey: string) => {
    if (monthKey === 'ALL') {
      applyPreset('all');
      onSelectMonth('ALL');
      return;
    }
    setActivePreset('month');
    setDateRange(getMonthBoundsIso(monthKey));
    onSelectMonth(monthKey);
  };

  const handleStartDateChange = (nextStart: string) => {
    if (!nextStart) return;
    setActivePreset('custom');
    setDateRange((prev) => ({
      startIso: nextStart,
      endIso: nextStart > prev.endIso ? nextStart : prev.endIso,
    }));
  };

  const handleEndDateChange = (nextEnd: string) => {
    if (!nextEnd) return;
    setActivePreset('custom');
    setDateRange((prev) => ({
      startIso: nextEnd < prev.startIso ? nextEnd : prev.startIso,
      endIso: nextEnd,
    }));
  };

  const handleJumpToLatestDay = () => {
    if (!dataBounds.maxIso) return;
    setActivePreset('custom');
    setDateRange({ startIso: dataBounds.maxIso, endIso: dataBounds.maxIso });
  };

  const handleJumpToLatestMonth = () => {
    if (!dataBounds.maxIso) return;
    const mKey = dataBounds.maxIso.slice(0, 7);
    setActivePreset('month');
    setDateRange(getMonthBoundsIso(mKey));
    if (availableMonths.includes(mKey)) onSelectMonth(mKey);
  };

  // Compute full analytics dataset
  const dataset = useMemo(
    () =>
      buildAnalyticsDataset({
        computedRows,
        currentRange: dateRange,
        compareMode,
        customCompareRange,
        shiftFilter,
        granularity,
        imbalanceGreenMaxM3,
      }),
    [
      computedRows,
      dateRange,
      compareMode,
      customCompareRange,
      shiftFilter,
      granularity,
      imbalanceGreenMaxM3,
    ]
  );

  const hasData = dataset.points.length > 0 && dataset.current.shiftsCount > 0;
  const hasComparison = Boolean(dataset.previous && dataset.compareRange);
  const spanDays = Math.max(0, diffDaysIso(dateRange.startIso, dateRange.endIso)) + 1;
  const showWeekdayDefault = dataset.current.activeDays >= 7;
  const activeSecondaryMode =
    secondaryChartMode === 'weekday' && !showWeekdayDefault ? 'traffic' : secondaryChartMode;

  // Derived month select value if range exactly matches an available month
  const matchedMonthKey = useMemo(() => {
    const startM = dateRange.startIso.slice(0, 7);
    const endM = dateRange.endIso.slice(0, 7);
    if (startM === endM && availableMonths.includes(startM)) {
      const b = getMonthBoundsIso(startM);
      if (dateRange.startIso === b.startIso && dateRange.endIso === b.endIso) {
        return startM;
      }
    }
    if (
      dataBounds.minIso &&
      dataBounds.maxIso &&
      dateRange.startIso === dataBounds.minIso &&
      dateRange.endIso === dataBounds.maxIso
    ) {
      return 'ALL';
    }
    return '';
  }, [dateRange, availableMonths, dataBounds]);

  // Chart theme tokens
  const chartGrid = isDark ? '#2B313A' : '#E5E9EF';
  const chartAxis = isDark ? '#9BA5B1' : '#5B6470';
  const lemonFill = '#E6C800';
  const trendStroke = isDark ? '#60A5FA' : '#1D4ED8';
  const compareStroke = isDark ? '#94A3B8' : '#64748B';
  const nominalColor = isDark ? '#46B958' : '#2E8B3C';
  const dangerColor = isDark ? '#F87171' : '#DC2626';
  const ureStroke = isDark ? '#F59E0B' : '#B45309';
  const ku1Color = isDark ? '#8B95A5' : '#3A414B';
  const ku2Color = nominalColor;
  const ku3Color = lemonFill;

  // Tight URE Y-axis domain so small fluctuations are clearly visible
  const ureDomain = useMemo<[number, number]>(() => {
    const vals: number[] = [];
    for (const p of dataset.points) {
      if (p.ure > 0) vals.push(p.ure);
      if (hasComparison && p.compUre && p.compUre > 0) vals.push(p.compUre);
    }
    if (vals.length === 0) return [0, 0.4];
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const pad = Math.max((max - min) * 0.18, 0.015);
    return [Math.max(0, Number((min - pad).toFixed(3))), Number((max + pad).toFixed(3))];
  }, [dataset.points, hasComparison]);

  const bucketUnitLabel =
    dataset.effectiveGranularity === 'shift'
      ? 'за смену'
      : dataset.effectiveGranularity === 'week'
        ? 'за неделю'
        : 'за сутки';

  const avgBucketSoldM3 = useMemo(() => {
    if (dataset.points.length === 0) return 0;
    const sum = dataset.points.reduce((acc, p) => acc + p.soldM3, 0);
    return Math.round(sum / dataset.points.length);
  }, [dataset.points]);

  const imbalanceThresholdForChart =
    dataset.effectiveGranularity === 'week' ? imbalanceGreenMaxM3 * 7 : imbalanceGreenMaxM3;

  // Sparkline series
  const sparkSold = useMemo(() => dataset.points.map((p) => p.soldM3), [dataset.points]);
  const sparkVehicles = useMemo(() => dataset.points.map((p) => p.vehicles), [dataset.points]);
  const sparkUre = useMemo(
    () => dataset.points.filter((p) => p.ure > 0).map((p) => p.ure),
    [dataset.points]
  );
  const sparkImb = useMemo(() => dataset.points.map((p) => p.imbalancePct), [dataset.points]);
  const sparkProd = useMemo(
    () => dataset.points.filter((p) => p.productivityM3PerH > 0).map((p) => p.productivityM3PerH),
    [dataset.points]
  );

  // Shift split shares
  const totalShiftSplitSold = dataset.current.daySoldM3 + dataset.current.nightSoldM3;
  const daySharePct =
    totalShiftSplitSold > 0 ? (dataset.current.daySoldM3 / totalShiftSplitSold) * 100 : 0;
  const nightSharePct =
    totalShiftSplitSold > 0 ? (dataset.current.nightSoldM3 / totalShiftSplitSold) * 100 : 0;

  // KU shares
  const kuShares = useMemo(() => {
    const total = dataset.current.kuTotalMin;
    const prevTotal = dataset.previous?.kuTotalMin ?? 0;
    const items = [
      {
        name: 'СКУ-1',
        min: dataset.current.ku1Min,
        prevMin: dataset.previous?.ku1Min ?? null,
        color: ku1Color,
      },
      {
        name: 'СКУ-2',
        min: dataset.current.ku2Min,
        prevMin: dataset.previous?.ku2Min ?? null,
        color: ku2Color,
      },
      {
        name: 'СКУ-3',
        min: dataset.current.ku3Min,
        prevMin: dataset.previous?.ku3Min ?? null,
        color: ku3Color,
      },
    ];
    return items.map((it) => ({
      ...it,
      hours: it.min / 60,
      sharePct: total > 0 ? (it.min / total) * 100 : 0,
      deltaHours:
        hasComparison && it.prevMin !== null && prevTotal > 0
          ? (it.min - it.prevMin) / 60
          : null,
    }));
  }, [dataset.current, dataset.previous, hasComparison, ku1Color, ku2Color, ku3Color]);

  const presetButtons: { id: PeriodPreset; label: string }[] = [
    { id: 'today', label: 'Сегодня' },
    { id: 'yesterday', label: 'Вчера' },
    { id: '7d', label: '7 дн' },
    { id: '14d', label: '14 дн' },
    { id: '30d', label: '30 дн' },
    { id: 'month', label: 'Месяц' },
    { id: 'all', label: 'Весь период' },
  ];

  const compareButtons: { id: CompareMode; label: string }[] = [
    { id: 'none', label: 'Выкл' },
    { id: 'prev_period', label: 'Пред. период' },
    { id: 'prev_month', label: 'Пред. месяц' },
    { id: 'custom', label: 'Свой' },
  ];

  return (
    <div className="space-y-4">
      {/* Unified Filter & Comparison Command Strip */}
      <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg">
        {/* Row 1: Quick Period Presets + ±1 Day Steppers + Date Range Inputs + Month Jump */}
        <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {/* Quick Period Presets */}
            <div
              role="group"
              aria-label="Быстрый выбор периода"
              className="inline-flex items-center gap-0.5 p-1 bg-[#ECEFF2] dark:bg-[#121417] rounded-lg overflow-x-auto max-w-full"
            >
              {presetButtons.map((btn) => {
                const isActive = activePreset === btn.id;
                return (
                  <button
                    key={btn.id}
                    type="button"
                    onClick={() => applyPreset(btn.id)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      isActive
                        ? 'bg-[#E6C800] text-[#121417] font-semibold shadow-xs'
                        : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                    }`}
                  >
                    {btn.label}
                  </button>
                );
              })}
            </div>

            {/* ±1 Day Quick Steppers */}
            <div
              role="group"
              aria-label="Сдвиг на день"
              className="inline-flex items-center bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg overflow-hidden shrink-0"
            >
              <button
                type="button"
                onClick={() => shiftByDays(-1)}
                title="Сдвинуть выбранный период на 1 день назад"
                className="inline-flex items-center gap-0.5 px-2 py-1.5 text-xs font-medium text-[#121417] dark:text-[#F3F5F7] hover:bg-[#ECEFF2] dark:hover:bg-[#2D343E] transition-colors whitespace-nowrap"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>−1 д</span>
              </button>
              <span className="w-px h-4 bg-[#D4DAE1] dark:bg-[#3A414B]" aria-hidden="true" />
              <button
                type="button"
                onClick={() => shiftByDays(1)}
                title="Сдвинуть выбранный период на 1 день вперёд"
                className="inline-flex items-center gap-0.5 px-2 py-1.5 text-xs font-medium text-[#121417] dark:text-[#F3F5F7] hover:bg-[#ECEFF2] dark:hover:bg-[#2D343E] transition-colors whitespace-nowrap"
              >
                <span>+1 д</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Right side: Explicit Date Inputs + Period Block Stepper + Month Dropdown */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1.5 bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg px-2 py-1">
              <Calendar className="w-3.5 h-3.5 text-[#5B6470] dark:text-[#A7B0BA] shrink-0" />
              <input
                type="date"
                aria-label="Дата начала периода"
                value={dateRange.startIso}
                onChange={(e) => handleStartDateChange(e.target.value)}
                className="bg-transparent text-xs font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] focus:outline-none w-[114px]"
              />
              <span className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">—</span>
              <input
                type="date"
                aria-label="Дата окончания периода"
                value={dateRange.endIso}
                onChange={(e) => handleEndDateChange(e.target.value)}
                className="bg-transparent text-xs font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] focus:outline-none w-[114px]"
              />
            </div>

            {spanDays > 1 && (
              <div
                role="group"
                aria-label="Сдвиг на целый период"
                className="inline-flex items-center bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg overflow-hidden shrink-0"
              >
                <button
                  type="button"
                  onClick={() => shiftByPeriod(-1)}
                  title="Предыдущий аналогичный период"
                  aria-label="Предыдущий период"
                  className="p-1.5 text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] hover:bg-[#ECEFF2] dark:hover:bg-[#2D343E] transition-colors"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span className="w-px h-4 bg-[#D4DAE1] dark:bg-[#3A414B]" aria-hidden="true" />
                <button
                  type="button"
                  onClick={() => shiftByPeriod(1)}
                  title="Следующий аналогичный период"
                  aria-label="Следующий период"
                  className="p-1.5 text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] hover:bg-[#ECEFF2] dark:hover:bg-[#2D343E] transition-colors"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {availableMonths.length > 0 && (
              <select
                aria-label="Быстрый выбор месяца"
                value={matchedMonthKey}
                onChange={(e) => {
                  if (e.target.value) handleMonthDropdownChange(e.target.value);
                }}
                className="px-2.5 py-1.5 text-xs font-medium text-[#121417] dark:text-[#F3F5F7] bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg"
              >
                <option value="" disabled>
                  Месяц…
                </option>
                {availableMonths.map((m) => (
                  <option key={m} value={m}>
                    {formatMonthLabelRu(m)}
                  </option>
                ))}
                <option value="ALL">Весь журнал</option>
              </select>
            )}
          </div>
        </div>

        {/* Row 2: Comparison Controls + Shift Filter + Granularity */}
        <div className="px-4 py-2.5 border-t border-[#E6EAEF] dark:border-[#2C333C] flex flex-wrap items-center justify-between gap-2.5 bg-[#FAFBFD] dark:bg-[#171A1F] rounded-b-lg">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="inline-flex items-center gap-1.5 text-xs text-[#5B6470] dark:text-[#A7B0BA]">
              <GitCompareArrows className="w-3.5 h-3.5 shrink-0" />
              <span className="font-medium">Сравнение:</span>
            </div>

            <div
              role="group"
              aria-label="Режим сравнения периодов"
              className="inline-flex items-center gap-0.5 p-0.5 bg-[#ECEFF2] dark:bg-[#121417] rounded-md"
            >
              {compareButtons.map((btn) => {
                const isActive = compareMode === btn.id;
                return (
                  <button
                    key={btn.id}
                    type="button"
                    onClick={() => setCompareMode(btn.id)}
                    className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                      isActive
                        ? 'bg-white dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] font-semibold shadow-xs'
                        : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                    }`}
                  >
                    {btn.label}
                  </button>
                );
              })}
            </div>

            {compareMode === 'custom' && (
              <div className="inline-flex items-center gap-1.5 bg-white dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md px-2 py-0.5">
                <input
                  type="date"
                  aria-label="Начало периода сравнения"
                  value={customCompareRange.startIso}
                  onChange={(e) =>
                    setCustomCompareRange((prev) => ({
                      startIso: e.target.value,
                      endIso: e.target.value > prev.endIso ? e.target.value : prev.endIso,
                    }))
                  }
                  className="bg-transparent text-[11px] font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] focus:outline-none w-[108px]"
                />
                <span className="text-[11px] text-[#5B6470]">—</span>
                <input
                  type="date"
                  aria-label="Конец периода сравнения"
                  value={customCompareRange.endIso}
                  onChange={(e) =>
                    setCustomCompareRange((prev) => ({
                      startIso: e.target.value < prev.startIso ? e.target.value : prev.startIso,
                      endIso: e.target.value,
                    }))
                  }
                  className="bg-transparent text-[11px] font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] focus:outline-none w-[108px]"
                />
              </div>
            )}

            {dataset.compareRange && compareMode !== 'none' && (
              <span className="text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                vs {formatRangeLabelRu(dataset.compareRange)}
                {!hasComparison && ' (нет данных)'}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Shift Filter */}
            <div className="inline-flex items-center gap-1.5">
              <span className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">Смены:</span>
              <div className="inline-flex items-center gap-0.5 p-0.5 bg-[#ECEFF2] dark:bg-[#121417] rounded-md">
                {(
                  [
                    { id: 'all', label: 'Все' },
                    { id: 'day', label: 'День' },
                    { id: 'night', label: 'Ночь' },
                  ] as { id: ShiftFilterMode; label: string }[]
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setShiftFilter(item.id)}
                    className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                      shiftFilter === item.id
                        ? 'bg-white dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] font-semibold shadow-xs'
                        : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Granularity Filter */}
            <div className="inline-flex items-center gap-1.5">
              <span className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">Шаг:</span>
              <div className="inline-flex items-center gap-0.5 p-0.5 bg-[#ECEFF2] dark:bg-[#121417] rounded-md">
                {(
                  [
                    { id: 'auto', label: 'Авто' },
                    { id: 'shift', label: 'Смены' },
                    { id: 'day', label: 'Сутки' },
                    { id: 'week', label: 'Недели' },
                  ] as { id: ChartGranularity; label: string }[]
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setGranularity(item.id)}
                    className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                      granularity === item.id
                        ? 'bg-white dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] font-semibold shadow-xs'
                        : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Empty State with 1-Click Recovery to Populated Dates */}
      {!hasData ? (
        <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-10 text-center space-y-3">
          <p className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
            За период {formatRangeLabelRu(dateRange)} пока нет заполненных показаний
          </p>
          <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA] max-w-md mx-auto">
            {dataBounds.minIso && dataBounds.maxIso
              ? `В журнале есть данные за период ${isoToRuDate(dataBounds.minIso)} – ${isoToRuDate(dataBounds.maxIso)}. Выберите нужные даты или перейдите к последнему заполненному дню.`
              : 'Заполните смены в журнале показателей или импортируйте данные из Excel.'}
          </p>
          {dataBounds.maxIso && (
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={handleJumpToLatestDay}
                className="px-3.5 py-1.5 text-xs font-semibold bg-[#E6C800] hover:bg-[#F2D829] text-[#121417] rounded-lg transition-colors whitespace-nowrap"
              >
                Последний день ({isoToRuDate(dataBounds.maxIso)})
              </button>
              <button
                type="button"
                onClick={handleJumpToLatestMonth}
                className="px-3.5 py-1.5 text-xs font-medium text-[#121417] dark:text-[#F3F5F7] bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg hover:bg-[#ECEFF2] dark:hover:bg-[#2D343E] transition-colors whitespace-nowrap"
              >
                Весь {formatMonthLabelRu(dataBounds.maxIso.slice(0, 7))}
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Active Period Summary & Deterministic At-a-Glance Highlights */}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-1 text-xs text-[#5B6470] dark:text-[#A7B0BA]">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-semibold text-[#121417] dark:text-[#F3F5F7]">
                {formatRangeLabelRu(dateRange)}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {dataset.current.activeDays} сут. / {dataset.current.shiftsCount} см.
              </span>
              {dataset.highlights.peakDay && dataset.current.activeDays > 1 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    Пик:{' '}
                    <span className="font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] font-medium">
                      {dataset.highlights.peakDay.dateRu} ({formatSpacedInt(dataset.highlights.peakDay.soldM3)} м³)
                    </span>
                  </span>
                </>
              )}
              {dataset.highlights.minDay && dataset.current.activeDays > 1 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    Мин.:{' '}
                    <span className="font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] font-medium">
                      {dataset.highlights.minDay.dateRu} ({formatSpacedInt(dataset.highlights.minDay.soldM3)} м³)
                    </span>
                  </span>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>
                Расбаланс вне нормы:{' '}
                <span
                  className={`font-mono tabular-nums font-semibold ${
                    dataset.current.redImbalanceDays > 0
                      ? 'text-[#DC2626] dark:text-[#F87171]'
                      : 'text-[#2E8B3C] dark:text-[#46B958]'
                  }`}
                >
                  {dataset.current.redImbalanceDays} из {dataset.current.activeDays} сут.
                </span>
              </span>
              {dataset.highlights.maxKuShare && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    СКУ:{' '}
                    <span
                      className={`font-mono tabular-nums font-medium ${
                        dataset.highlights.kuSpreadPct > 18
                          ? 'text-[#B8860B] dark:text-[#E6C800]'
                          : 'text-[#121417] dark:text-[#F3F5F7]'
                      }`}
                    >
                      {dataset.highlights.maxKuShare.name} ({dataset.highlights.maxKuShare.sharePct.toFixed(0)}%, разброс {dataset.highlights.kuSpreadPct.toFixed(0)}%)
                    </span>
                  </span>
                </>
              )}
            </div>
          </div>

          {/* 5-Column Executive KPI Strip with Inline Sparklines & Period Comparison Deltas */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3">
            {/* KPI 1: Gas Realization */}
            <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4 flex flex-col justify-between gap-2">
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                  <span>Реализация газа</span>
                  {dataset.current.activeDays > 1 && (
                    <span className="font-mono tabular-nums text-[11px]">
                      {formatSpacedInt(dataset.current.avgDailySoldM3)} м³/сут
                    </span>
                  )}
                </div>
                <div className="text-xl font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                  {formatSpacedInt(dataset.current.soldM3)}{' '}
                  <span className="text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA]">м³</span>
                </div>
                <div className="min-h-[18px] flex items-center justify-between gap-2">
                  <DeltaDisplay
                    delta={dataset.deltas.soldM3}
                    higherIsBetter={true}
                    unit="м³"
                    showAbs={false}
                  />
                  {hasComparison && dataset.previous && (
                    <span className="text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                      пред. {formatSpacedInt(dataset.previous.soldM3)}
                    </span>
                  )}
                </div>
              </div>
              <MiniSparkline
                values={sparkSold}
                stroke={isDark ? '#E6C800' : '#B89D00'}
                fill={isDark ? 'rgba(230,200,0,0.12)' : 'rgba(230,200,0,0.18)'}
              />
            </div>

            {/* KPI 2: Vehicles & Avg Fill */}
            <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4 flex flex-col justify-between gap-2">
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                  <span>Заправлено авто</span>
                  <span className="font-mono tabular-nums text-[11px]">
                    ср. {formatRuNum(dataset.current.avgFillM3, 1)} м³
                  </span>
                </div>
                <div className="text-xl font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                  {formatSpacedInt(dataset.current.vehicles)}{' '}
                  <span className="text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA]">авто</span>
                </div>
                <div className="min-h-[18px] flex items-center justify-between gap-2">
                  <DeltaDisplay
                    delta={dataset.deltas.vehicles}
                    higherIsBetter={true}
                    unit="авто"
                  />
                  {hasComparison && dataset.previous && (
                    <span className="text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                      пред. {formatSpacedInt(dataset.previous.vehicles)}
                    </span>
                  )}
                </div>
              </div>
              <MiniSparkline
                values={sparkVehicles}
                stroke={nominalColor}
                fill={isDark ? 'rgba(70,185,88,0.12)' : 'rgba(46,139,60,0.12)'}
              />
            </div>

            {/* KPI 3: URE (Lower is Better) */}
            <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4 flex flex-col justify-between gap-2">
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                  <span>УРЭ (ср. взвеш.)</span>
                  <span className="font-mono tabular-nums text-[11px]">
                    {formatSpacedInt(dataset.current.elecKwh)} кВт·ч
                  </span>
                </div>
                <div className="text-xl font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                  {formatRuNum(dataset.current.ureKwhPerM3, 3)}{' '}
                  <span className="text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA]">
                    кВт·ч/м³
                  </span>
                </div>
                <div className="min-h-[18px] flex items-center justify-between gap-2">
                  <DeltaDisplay
                    delta={dataset.deltas.ureKwhPerM3}
                    higherIsBetter={false}
                    absDecimals={3}
                  />
                  {hasComparison && dataset.previous && (
                    <span className="text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                      пред. {formatRuNum(dataset.previous.ureKwhPerM3, 3)}
                    </span>
                  )}
                </div>
              </div>
              <MiniSparkline
                values={sparkUre}
                stroke={ureStroke}
                fill={isDark ? 'rgba(245,158,11,0.12)' : 'rgba(180,83,9,0.12)'}
              />
            </div>

            {/* KPI 4: Gas Imbalance */}
            <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4 flex flex-col justify-between gap-2">
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                  <span>Расбаланс газа</span>
                  <span
                    className={`text-[11px] font-semibold ${
                      dataset.current.imbalanceSignal === 'green'
                        ? 'text-[#2E8B3C] dark:text-[#46B958]'
                        : 'text-[#DC2626] dark:text-[#F87171]'
                    }`}
                  >
                    {dataset.current.imbalanceSignal === 'green' ? 'В норме' : 'Превышение'}
                  </span>
                </div>
                <div className="flex items-baseline gap-2">
                  <span
                    className={`text-xl font-bold font-mono tabular-nums ${
                      dataset.current.imbalanceSignal === 'green'
                        ? 'text-[#121417] dark:text-[#F3F5F7]'
                        : 'text-[#DC2626] dark:text-[#F87171]'
                    }`}
                  >
                    {formatRuNum(dataset.current.imbalancePct, 1)}%
                  </span>
                  <span className="text-xs font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                    {formatSignedNum(dataset.current.imbalanceM3, 0)} м³
                  </span>
                </div>
                <div className="min-h-[18px] flex items-center justify-between gap-2">
                  <DeltaDisplay
                    delta={dataset.deltas.imbalancePct}
                    higherIsBetter={false}
                    isPercentagePoints={true}
                  />
                  {hasComparison && dataset.previous && (
                    <span className="text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                      пред. {formatRuNum(dataset.previous.imbalancePct, 1)}%
                    </span>
                  )}
                </div>
              </div>
              <MiniSparkline
                values={sparkImb}
                stroke={dataset.current.imbalanceSignal === 'green' ? nominalColor : dangerColor}
                fill={
                  dataset.current.imbalanceSignal === 'green'
                    ? isDark
                      ? 'rgba(70,185,88,0.12)'
                      : 'rgba(46,139,60,0.10)'
                    : isDark
                      ? 'rgba(248,113,113,0.14)'
                      : 'rgba(220,38,38,0.12)'
                }
              />
            </div>

            {/* KPI 5: Station Productivity & KU Hours */}
            <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4 flex flex-col justify-between gap-2 sm:col-span-2 xl:col-span-1">
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                  <span>Производительность</span>
                  <span className="font-mono tabular-nums text-[11px]">
                    СКУ {formatRuNum(dataset.current.kuTotalMin / 60, 1)} ч
                  </span>
                </div>
                <div className="text-xl font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                  {formatSpacedInt(dataset.current.productivityM3PerH)}{' '}
                  <span className="text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA]">м³/ч</span>
                </div>
                <div className="min-h-[18px] flex items-center justify-between gap-2">
                  <DeltaDisplay
                    delta={dataset.deltas.productivityM3PerH}
                    higherIsBetter={true}
                    unit="м³/ч"
                  />
                  {hasComparison && dataset.previous && (
                    <span className="text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                      пред. {formatSpacedInt(dataset.previous.productivityM3PerH)}
                    </span>
                  )}
                </div>
              </div>
              <MiniSparkline
                values={sparkProd}
                stroke={trendStroke}
                fill={isDark ? 'rgba(96,165,250,0.12)' : 'rgba(29,78,216,0.10)'}
              />
            </div>
          </div>

          {/* Row 1 (Focal Anchor): Clean Gas Realization Chart (NO Gas In / UZG!) + Structure Breakdown */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
            {/* Hero Realization Chart */}
            <div className="lg:col-span-8 bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4 flex flex-col justify-between gap-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
                    Динамика реализации газа, м³
                  </h3>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[#5B6470] dark:text-[#A7B0BA] mt-0.5">
                    <span>
                      Среднее {bucketUnitLabel}:{' '}
                      <strong className="font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                        {formatSpacedInt(avgBucketSoldM3)} м³
                      </strong>
                    </span>
                    {showTrendLine && dataset.points.some((p) => p.soldTrendM3 !== null) && (
                      <span className="inline-flex items-center gap-1">
                        <span
                          className="w-3 h-0.5 inline-block"
                          style={{ backgroundColor: trendStroke }}
                        />
                        Линия тренда
                      </span>
                    )}
                    {hasComparison && (
                      <span className="inline-flex items-center gap-1">
                        <span
                          className="w-3 h-0.5 inline-block border-t border-dashed"
                          style={{ borderColor: compareStroke }}
                        />
                        Пред. период
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {dataset.points.some((p) => p.soldTrendM3 !== null) && (
                    <button
                      type="button"
                      onClick={() => setShowTrendLine((v) => !v)}
                      className={`px-2 py-1 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap ${
                        showTrendLine
                          ? 'bg-[#EEF4FF] dark:bg-[#1E293B] border-[#93C5FD] dark:border-[#3B82F6]/60 text-[#1D4ED8] dark:text-[#93C5FD]'
                          : 'bg-[#F4F5F7] dark:bg-[#23282F] border-[#D4DAE1] dark:border-[#3A414B] text-[#5B6470] dark:text-[#A7B0BA]'
                      }`}
                    >
                      Тренд
                    </button>
                  )}
                  <div className="inline-flex items-center p-0.5 bg-[#ECEFF2] dark:bg-[#121417] rounded-md">
                    <button
                      type="button"
                      onClick={() => setRealizationChartType('bar')}
                      className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                        realizationChartType === 'bar'
                          ? 'bg-white dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] font-semibold shadow-xs'
                          : 'text-[#5B6470] dark:text-[#A7B0BA]'
                      }`}
                    >
                      Столбцы
                    </button>
                    <button
                      type="button"
                      onClick={() => setRealizationChartType('line')}
                      className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                        realizationChartType === 'line'
                          ? 'bg-white dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] font-semibold shadow-xs'
                          : 'text-[#5B6470] dark:text-[#A7B0BA]'
                      }`}
                    >
                      Линия
                    </button>
                  </div>
                </div>
              </div>

              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={dataset.points}
                    margin={{ top: 10, right: 12, left: -4, bottom: 0 }}
                  >
                    <defs>
                      <linearGradient id="soldAreaGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor={lemonFill} stopOpacity={isDark ? 0.35 : 0.45} />
                        <stop offset="95%" stopColor={lemonFill} stopOpacity={0.03} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartGrid} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: chartAxis }}
                      tickLine={false}
                      axisLine={{ stroke: chartGrid }}
                      minTickGap={16}
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: chartAxis }}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={(v: number) =>
                        v >= 1000 ? `${(v / 1000).toFixed(v % 1000 === 0 ? 0 : 1)}k` : `${v}`
                      }
                    />
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload || payload.length === 0) return null;
                        const pt = payload[0].payload as AnalyticsPoint;
                        const diffAvgPct =
                          avgBucketSoldM3 > 0
                            ? ((pt.soldM3 - avgBucketSoldM3) / avgBucketSoldM3) * 100
                            : 0;
                        const compDiffPct =
                          pt.compSoldM3 && pt.compSoldM3 > 0
                            ? ((pt.soldM3 - pt.compSoldM3) / pt.compSoldM3) * 100
                            : null;
                        const rows: TooltipCardProps['rows'] = [
                          {
                            label: 'Реализовано',
                            value: `${formatSpacedInt(pt.soldM3)} м³`,
                            color: lemonFill,
                          },
                          {
                            label: 'От среднего',
                            value: formatSignedPct(diffAvgPct, 1),
                            highlight: diffAvgPct >= 0 ? 'good' : 'bad',
                          },
                          {
                            label: 'Заправлено авто',
                            value: `${formatSpacedInt(pt.vehicles)} (ср. ${formatRuNum(pt.avgFillM3, 1)} м³)`,
                            highlight: 'muted',
                          },
                        ];
                        if (showTrendLine && pt.soldTrendM3 !== null) {
                          rows.splice(1, 0, {
                            label: 'Тренд (скольз. ср.)',
                            value: `${formatSpacedInt(pt.soldTrendM3)} м³`,
                            color: trendStroke,
                          });
                        }
                        if (hasComparison && pt.compSoldM3 !== null) {
                          rows.push({
                            label: pt.compLabel ? `Пред. (${pt.compLabel})` : 'Пред. период',
                            value: `${formatSpacedInt(pt.compSoldM3)} м³${
                              compDiffPct !== null ? ` (${formatSignedPct(compDiffPct, 1)})` : ''
                            }`,
                            color: compareStroke,
                            highlight:
                              compDiffPct === null ? 'muted' : compDiffPct >= 0 ? 'good' : 'bad',
                          });
                        }
                        return <ChartTooltipCard title={pt.fullLabel} rows={rows} />;
                      }}
                    />

                    {avgBucketSoldM3 > 0 && dataset.points.length > 1 && (
                      <ReferenceLine
                        y={avgBucketSoldM3}
                        stroke={isDark ? '#64748B' : '#94A3B8'}
                        strokeDasharray="4 4"
                        strokeWidth={1.25}
                      />
                    )}

                    {realizationChartType === 'bar' ? (
                      <Bar
                        dataKey="soldM3"
                        name="Реализовано, м³"
                        fill={lemonFill}
                        radius={[3, 3, 0, 0]}
                        maxBarSize={42}
                      />
                    ) : (
                      <Area
                        type="monotone"
                        dataKey="soldM3"
                        name="Реализовано, м³"
                        stroke={isDark ? '#E6C800' : '#B89D00'}
                        strokeWidth={2.2}
                        fill="url(#soldAreaGrad)"
                        dot={dataset.points.length <= 20 ? { r: 2.5, fill: lemonFill } : false}
                        activeDot={{ r: 4.5 }}
                      />
                    )}

                    {showTrendLine && (
                      <Line
                        type="monotone"
                        dataKey="soldTrendM3"
                        name="Тренд"
                        stroke={trendStroke}
                        strokeWidth={2}
                        dot={false}
                        connectNulls
                      />
                    )}

                    {hasComparison && (
                      <Line
                        type="monotone"
                        dataKey="compSoldM3"
                        name="Пред. период"
                        stroke={compareStroke}
                        strokeWidth={1.75}
                        strokeDasharray="5 4"
                        dot={false}
                        connectNulls
                      />
                    )}
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Right Sidebar Card: Payment Structure + Day vs Night Split */}
            <div className="lg:col-span-4 bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4 flex flex-col justify-between gap-4">
              {/* Payment Structure */}
              <div className="space-y-3">
                <div>
                  <h3 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
                    Структура реализации
                  </h3>
                  <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                    Доли по видам оплаты за выбранный период
                  </p>
                </div>

                {/* Single Clean Proportional Stacked Bar */}
                <div className="h-2.5 w-full rounded-sm overflow-hidden flex bg-[#ECEFF2] dark:bg-[#23282F]">
                  {dataset.payments.map((p) =>
                    p.sharePct > 0.2 ? (
                      <div
                        key={p.key}
                        style={{
                          width: `${p.sharePct}%`,
                          backgroundColor: isDark ? p.colorDark : p.colorLight,
                        }}
                        title={`${p.label}: ${formatRuNum(p.sharePct, 1)}% (${formatSpacedInt(p.soldM3)} м³)`}
                      />
                    ) : null
                  )}
                </div>

                <div className="space-y-2">
                  {dataset.payments.map((p) => (
                    <div
                      key={p.key}
                      className="flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                          style={{ backgroundColor: isDark ? p.colorDark : p.colorLight }}
                          aria-hidden="true"
                        />
                        <span className="text-[#121417] dark:text-[#F3F5F7] truncate">
                          {p.label}
                        </span>
                      </div>
                      <div className="flex items-center gap-2.5 font-mono tabular-nums shrink-0">
                        <span className="text-[#121417] dark:text-[#F3F5F7] font-semibold">
                          {formatSpacedInt(p.soldM3)} м³
                        </span>
                        <span className="w-11 text-right text-[#5B6470] dark:text-[#A7B0BA]">
                          {formatRuNum(p.sharePct, 1)}%
                        </span>
                        {hasComparison && p.deltaPct !== null && (
                          <span
                            className={`w-12 text-right text-[11px] ${
                              p.deltaPct >= 0
                                ? 'text-[#2E8B3C] dark:text-[#46B958]'
                                : 'text-[#DC2626] dark:text-[#F87171]'
                            }`}
                          >
                            {formatSignedPct(p.deltaPct, 0)}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Divider + Day vs Night Split */}
              <div className="pt-3 border-t border-[#E6EAEF] dark:border-[#2C333C] space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#121417] dark:text-[#F3F5F7]">
                    Смены: День и Ночь
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                    {formatRuNum(daySharePct, 0)}% / {formatRuNum(nightSharePct, 0)}%
                  </span>
                </div>

                <div className="h-2 w-full rounded-sm overflow-hidden flex bg-[#ECEFF2] dark:bg-[#23282F]">
                  <div
                    style={{ width: `${daySharePct}%`, backgroundColor: lemonFill }}
                    title={`День: ${formatSpacedInt(dataset.current.daySoldM3)} м³`}
                  />
                  <div
                    style={{
                      width: `${nightSharePct}%`,
                      backgroundColor: isDark ? '#475569' : '#334155',
                    }}
                    title={`Ночь: ${formatSpacedInt(dataset.current.nightSoldM3)} м³`}
                  />
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs pt-0.5">
                  <div>
                    <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                      День ({dataset.current.dayShiftsCount} см.)
                    </div>
                    <div className="font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7]">
                      {formatSpacedInt(dataset.current.daySoldM3)} м³
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                      {formatSpacedInt(dataset.current.dayVehicles)} авто
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                      Ночь ({dataset.current.nightShiftsCount} см.)
                    </div>
                    <div className="font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7]">
                      {formatSpacedInt(dataset.current.nightSoldM3)} м³
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                      {formatSpacedInt(dataset.current.nightVehicles)} авто
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Row 2: SEPARATED Dedicated Charts — URE (Left) and Gas Imbalance (Right) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Dedicated Chart A: URE (Specific Energy Consumption) */}
            <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
                    Удельный расход электроэнергии (УРЭ), кВт·ч/м³
                  </h3>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[#5B6470] dark:text-[#A7B0BA] mt-0.5">
                    <span>
                      Среднее за период:{' '}
                      <strong className="font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                        {formatRuNum(dataset.current.ureKwhPerM3, 3)}
                      </strong>
                    </span>
                    <span>Ниже — экономичнее</span>
                  </div>
                </div>
                {hasComparison && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-[#5B6470] dark:text-[#A7B0BA] shrink-0">
                    <span
                      className="w-3 h-0.5 inline-block border-t border-dashed"
                      style={{ borderColor: compareStroke }}
                    />
                    Пред. период
                  </span>
                )}
              </div>

              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={dataset.points}
                    margin={{ top: 10, right: 12, left: -4, bottom: 0 }}
                  >
                    <defs>
                      <linearGradient id="ureAreaGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor={ureStroke} stopOpacity={isDark ? 0.25 : 0.2} />
                        <stop offset="95%" stopColor={ureStroke} stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartGrid} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: chartAxis }}
                      tickLine={false}
                      axisLine={{ stroke: chartGrid }}
                      minTickGap={16}
                    />
                    <YAxis
                      domain={ureDomain}
                      tick={{ fontSize: 11, fill: chartAxis }}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={(v: number) => v.toFixed(3).replace('.', ',')}
                      width={46}
                    />
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload || payload.length === 0) return null;
                        const pt = payload[0].payload as AnalyticsPoint;
                        const diffAvg = pt.ure - dataset.current.ureKwhPerM3;
                        const compDiff =
                          pt.compUre && pt.compUre > 0 ? pt.ure - pt.compUre : null;
                        const rows: TooltipCardProps['rows'] = [
                          {
                            label: 'УРЭ',
                            value: `${formatRuNum(pt.ure, 3)} кВт·ч/м³`,
                            color: ureStroke,
                          },
                          {
                            label: 'От ср. по периоду',
                            value: formatSignedNum(diffAvg, 3),
                            highlight: diffAvg <= 0 ? 'good' : 'bad',
                          },
                          {
                            label: 'Электроэнергия',
                            value: `${formatSpacedInt(pt.elecKwh)} кВт·ч`,
                            highlight: 'muted',
                          },
                        ];
                        if (hasComparison && pt.compUre !== null) {
                          rows.push({
                            label: pt.compLabel ? `Пред. (${pt.compLabel})` : 'Пред. период',
                            value: `${formatRuNum(pt.compUre, 3)}${
                              compDiff !== null ? ` (${formatSignedNum(compDiff, 3)})` : ''
                            }`,
                            color: compareStroke,
                            highlight:
                              compDiff === null ? 'muted' : compDiff <= 0 ? 'good' : 'bad',
                          });
                        }
                        return <ChartTooltipCard title={pt.fullLabel} rows={rows} />;
                      }}
                    />

                    {dataset.current.ureKwhPerM3 > 0 && (
                      <ReferenceLine
                        y={Number(dataset.current.ureKwhPerM3.toFixed(3))}
                        stroke={isDark ? '#64748B' : '#94A3B8'}
                        strokeDasharray="4 4"
                        strokeWidth={1.25}
                      />
                    )}

                    <Area
                      type="monotone"
                      dataKey="ure"
                      name="УРЭ, кВт·ч/м³"
                      stroke={ureStroke}
                      strokeWidth={2.2}
                      fill="url(#ureAreaGrad)"
                      dot={dataset.points.length <= 22 ? { r: 2.5, fill: ureStroke } : false}
                      activeDot={{ r: 4.5 }}
                    />

                    {showTrendLine && dataset.points.some((p) => p.ureTrend !== null) && (
                      <Line
                        type="monotone"
                        dataKey="ureTrend"
                        name="Тренд УРЭ"
                        stroke={trendStroke}
                        strokeWidth={1.75}
                        dot={false}
                        connectNulls
                      />
                    )}

                    {hasComparison && (
                      <Line
                        type="monotone"
                        dataKey="compUre"
                        name="Пред. период"
                        stroke={compareStroke}
                        strokeWidth={1.6}
                        strokeDasharray="5 4"
                        dot={false}
                        connectNulls
                      />
                    )}
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Dedicated Chart B: Gas Imbalance (% or m³) with Norm Coloring & Threshold */}
            <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
                    Расбаланс газа ({imbalanceUnit === 'pct' ? '%' : 'м³'})
                  </h3>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[#5B6470] dark:text-[#A7B0BA] mt-0.5">
                    <span className="inline-flex items-center gap-1">
                      <span
                        className="w-2 h-2 rounded-[2px] inline-block"
                        style={{ backgroundColor: nominalColor }}
                      />
                      В норме (≤ {formatSpacedInt(imbalanceThresholdForChart)} м³)
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span
                        className="w-2 h-2 rounded-[2px] inline-block"
                        style={{ backgroundColor: dangerColor }}
                      />
                      Превышение
                    </span>
                  </div>
                </div>

                <div className="inline-flex items-center p-0.5 bg-[#ECEFF2] dark:bg-[#121417] rounded-md shrink-0">
                  <button
                    type="button"
                    onClick={() => setImbalanceUnit('pct')}
                    className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                      imbalanceUnit === 'pct'
                        ? 'bg-white dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] font-semibold shadow-xs'
                        : 'text-[#5B6470] dark:text-[#A7B0BA]'
                    }`}
                  >
                    В %
                  </button>
                  <button
                    type="button"
                    onClick={() => setImbalanceUnit('m3')}
                    className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                      imbalanceUnit === 'm3'
                        ? 'bg-white dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] font-semibold shadow-xs'
                        : 'text-[#5B6470] dark:text-[#A7B0BA]'
                    }`}
                  >
                    В м³
                  </button>
                </div>
              </div>

              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={dataset.points}
                    margin={{ top: 10, right: 12, left: -4, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartGrid} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: chartAxis }}
                      tickLine={false}
                      axisLine={{ stroke: chartGrid }}
                      minTickGap={16}
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: chartAxis }}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={(v: number) =>
                        imbalanceUnit === 'pct'
                          ? `${v.toFixed(0)}%`
                          : formatSpacedInt(v)
                      }
                      width={48}
                    />
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload || payload.length === 0) return null;
                        const pt = payload[0].payload as AnalyticsPoint;
                        const rows: TooltipCardProps['rows'] = [
                          {
                            label: 'Расбаланс, %',
                            value: `${formatRuNum(pt.imbalancePct, 1)}%`,
                            color: pt.imbalanceSignal === 'green' ? nominalColor : dangerColor,
                            highlight: pt.imbalanceSignal === 'green' ? 'good' : 'bad',
                          },
                          {
                            label: 'Расбаланс, м³',
                            value: `${formatSignedNum(pt.imbalanceM3, 0)} м³`,
                            highlight: pt.imbalanceSignal === 'green' ? 'good' : 'bad',
                          },
                          {
                            label: 'Поступило УЗГ',
                            value: `${formatSpacedInt(pt.gasInM3)} м³`,
                            highlight: 'muted',
                          },
                          {
                            label: 'Реализовано',
                            value: `${formatSpacedInt(pt.soldM3)} м³`,
                            highlight: 'muted',
                          },
                        ];
                        if (hasComparison) {
                          const compVal =
                            imbalanceUnit === 'pct' ? pt.compImbalancePct : pt.compImbalanceM3;
                          if (compVal !== null) {
                            rows.push({
                              label: pt.compLabel ? `Пред. (${pt.compLabel})` : 'Пред. период',
                              value:
                                imbalanceUnit === 'pct'
                                  ? `${formatRuNum(compVal, 1)}%`
                                  : `${formatSignedNum(compVal, 0)} м³`,
                              color: compareStroke,
                              highlight: 'muted',
                            });
                          }
                        }
                        return (
                          <ChartTooltipCard
                            title={pt.fullLabel}
                            subtitle={
                              pt.imbalanceSignal === 'green'
                                ? 'Статус: В норме'
                                : 'Статус: Превышение порога'
                            }
                            rows={rows}
                          />
                        );
                      }}
                    />

                    <ReferenceLine y={0} stroke={chartAxis} strokeWidth={1} />
                    {imbalanceUnit === 'm3' && (
                      <ReferenceLine
                        y={imbalanceThresholdForChart}
                        stroke={dangerColor}
                        strokeDasharray="4 4"
                        strokeWidth={1.3}
                      />
                    )}

                    <Bar
                      dataKey={imbalanceUnit === 'pct' ? 'imbalancePct' : 'imbalanceM3'}
                      name={imbalanceUnit === 'pct' ? 'Расбаланс, %' : 'Расбаланс, м³'}
                      maxBarSize={32}
                      radius={[2, 2, 2, 2]}
                    >
                      {dataset.points.map((pt) => (
                        <Cell
                          key={pt.key}
                          fill={pt.imbalanceSignal === 'green' ? nominalColor : dangerColor}
                        />
                      ))}
                    </Bar>

                    {hasComparison && (
                      <Line
                        type="monotone"
                        dataKey={
                          imbalanceUnit === 'pct' ? 'compImbalancePct' : 'compImbalanceM3'
                        }
                        name="Пред. период"
                        stroke={compareStroke}
                        strokeWidth={1.75}
                        strokeDasharray="5 4"
                        dot={false}
                        connectNulls
                      />
                    )}
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Row 3: Compressor Load Balance / Productivity + Weekday Seasonality / Traffic */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Compressor Load & Productivity */}
            <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
                    {kuChartMode === 'hours'
                      ? 'Баланс и наработка компрессоров СКУ 1–3, ч'
                      : 'Производительность станции, м³/ч'}
                  </h3>
                  <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] mt-0.5">
                    {kuChartMode === 'hours'
                      ? `Всего за период: ${formatDurationHMS(dataset.current.kuTotalMin)}`
                      : `Средняя за период: ${formatSpacedInt(dataset.current.productivityM3PerH)} м³/ч`}
                  </p>
                </div>

                <div className="inline-flex items-center p-0.5 bg-[#ECEFF2] dark:bg-[#121417] rounded-md shrink-0">
                  <button
                    type="button"
                    onClick={() => setKuChartMode('hours')}
                    className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                      kuChartMode === 'hours'
                        ? 'bg-white dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] font-semibold shadow-xs'
                        : 'text-[#5B6470] dark:text-[#A7B0BA]'
                    }`}
                  >
                    СКУ (часы)
                  </button>
                  <button
                    type="button"
                    onClick={() => setKuChartMode('productivity')}
                    className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                      kuChartMode === 'productivity'
                        ? 'bg-white dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] font-semibold shadow-xs'
                        : 'text-[#5B6470] dark:text-[#A7B0BA]'
                    }`}
                  >
                    м³/ч
                  </button>
                </div>
              </div>

              {/* Compact 3-KU Load Balance Strip */}
              {kuChartMode === 'hours' && (
                <div className="space-y-1.5">
                  <div className="h-2 w-full rounded-sm overflow-hidden flex bg-[#ECEFF2] dark:bg-[#23282F]">
                    {kuShares.map((k) =>
                      k.sharePct > 0 ? (
                        <div
                          key={k.name}
                          style={{ width: `${k.sharePct}%`, backgroundColor: k.color }}
                          title={`${k.name}: ${formatRuNum(k.hours, 1)} ч (${formatRuNum(k.sharePct, 1)}%)`}
                        />
                      ) : null
                    )}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                    {kuShares.map((k) => (
                      <div key={k.name} className="inline-flex items-center gap-1.5">
                        <span
                          className="w-2 h-2 rounded-[2px] shrink-0"
                          style={{ backgroundColor: k.color }}
                        />
                        <span className="text-[#5B6470] dark:text-[#A7B0BA] font-sans">
                          {k.name}
                        </span>
                        <span className="font-semibold text-[#121417] dark:text-[#F3F5F7]">
                          {formatRuNum(k.hours, 1)} ч
                        </span>
                        <span className="text-[#5B6470] dark:text-[#A7B0BA]">
                          ({formatRuNum(k.sharePct, 0)}%)
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  {kuChartMode === 'hours' ? (
                    <BarChart
                      data={dataset.points}
                      margin={{ top: 8, right: 12, left: -10, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartGrid} />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 11, fill: chartAxis }}
                        tickLine={false}
                        axisLine={{ stroke: chartGrid }}
                        minTickGap={16}
                      />
                      <YAxis
                        tick={{ fontSize: 11, fill: chartAxis }}
                        tickLine={false}
                        axisLine={false}
                      />
                      <Tooltip
                        content={({ active, payload }) => {
                          if (!active || !payload || payload.length === 0) return null;
                          const pt = payload[0].payload as AnalyticsPoint;
                          return (
                            <ChartTooltipCard
                              title={pt.fullLabel}
                              rows={[
                                { label: 'СКУ-1', value: `${formatRuNum(pt.ku1H, 1)} ч`, color: ku1Color },
                                { label: 'СКУ-2', value: `${formatRuNum(pt.ku2H, 1)} ч`, color: ku2Color },
                                { label: 'СКУ-3', value: `${formatRuNum(pt.ku3H, 1)} ч`, color: ku3Color },
                                {
                                  label: 'Итого СКУ',
                                  value: `${formatRuNum(pt.kuTotalH, 1)} ч`,
                                },
                              ]}
                            />
                          );
                        }}
                      />
                      <Bar dataKey="ku1H" stackId="ku" name="СКУ-1, ч" fill={ku1Color} maxBarSize={34} />
                      <Bar dataKey="ku2H" stackId="ku" name="СКУ-2, ч" fill={ku2Color} maxBarSize={34} />
                      <Bar
                        dataKey="ku3H"
                        stackId="ku"
                        name="СКУ-3, ч"
                        fill={ku3Color}
                        radius={[3, 3, 0, 0]}
                        maxBarSize={34}
                      />
                    </BarChart>
                  ) : (
                    <ComposedChart
                      data={dataset.points}
                      margin={{ top: 8, right: 12, left: -6, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartGrid} />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 11, fill: chartAxis }}
                        tickLine={false}
                        axisLine={{ stroke: chartGrid }}
                        minTickGap={16}
                      />
                      <YAxis
                        domain={['auto', 'auto']}
                        tick={{ fontSize: 11, fill: chartAxis }}
                        tickLine={false}
                        axisLine={false}
                      />
                      <Tooltip
                        content={({ active, payload }) => {
                          if (!active || !payload || payload.length === 0) return null;
                          const pt = payload[0].payload as AnalyticsPoint;
                          const rows: TooltipCardProps['rows'] = [
                            {
                              label: 'Производительность',
                              value: `${formatSpacedInt(pt.productivityM3PerH)} м³/ч`,
                              color: trendStroke,
                            },
                            {
                              label: 'Наработка СКУ',
                              value: `${formatRuNum(pt.kuTotalH, 1)} ч`,
                              highlight: 'muted',
                            },
                          ];
                          if (hasComparison && pt.compProductivityM3PerH !== null) {
                            rows.push({
                              label: pt.compLabel ? `Пред. (${pt.compLabel})` : 'Пред. период',
                              value: `${formatSpacedInt(pt.compProductivityM3PerH)} м³/ч`,
                              color: compareStroke,
                              highlight: 'muted',
                            });
                          }
                          return <ChartTooltipCard title={pt.fullLabel} rows={rows} />;
                        }}
                      />
                      <ReferenceLine
                        y={Math.round(dataset.current.productivityM3PerH)}
                        stroke={isDark ? '#64748B' : '#94A3B8'}
                        strokeDasharray="4 4"
                      />
                      <Line
                        type="monotone"
                        dataKey="productivityM3PerH"
                        name="Производительность, м³/ч"
                        stroke={trendStroke}
                        strokeWidth={2.2}
                        dot={dataset.points.length <= 22 ? { r: 2.5, fill: trendStroke } : false}
                      />
                      {hasComparison && (
                        <Line
                          type="monotone"
                          dataKey="compProductivityM3PerH"
                          name="Пред. период"
                          stroke={compareStroke}
                          strokeWidth={1.6}
                          strokeDasharray="5 4"
                          dot={false}
                          connectNulls
                        />
                      )}
                    </ComposedChart>
                  )}
                </ResponsiveContainer>
              </div>
            </div>

            {/* Weekday Seasonality Profile / Vehicles Traffic */}
            <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
                    {activeSecondaryMode === 'weekday'
                      ? 'Профиль спроса по дням недели, м³/сут'
                      : 'Трафик автомобилей и средний чек'}
                  </h3>
                  <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] mt-0.5">
                    {activeSecondaryMode === 'weekday'
                      ? 'Средняя суточная реализация по дням недели (для планирования смен и ТО)'
                      : `Всего: ${formatSpacedInt(dataset.current.vehicles)} авто · Средняя заправка: ${formatRuNum(dataset.current.avgFillM3, 1)} м³`}
                  </p>
                </div>

                <div className="inline-flex items-center p-0.5 bg-[#ECEFF2] dark:bg-[#121417] rounded-md shrink-0">
                  {showWeekdayDefault && (
                    <button
                      type="button"
                      onClick={() => setSecondaryChartMode('weekday')}
                      className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                        activeSecondaryMode === 'weekday'
                          ? 'bg-white dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] font-semibold shadow-xs'
                          : 'text-[#5B6470] dark:text-[#A7B0BA]'
                      }`}
                    >
                      Дни недели
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSecondaryChartMode('traffic')}
                    className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                      activeSecondaryMode === 'traffic'
                        ? 'bg-white dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] font-semibold shadow-xs'
                        : 'text-[#5B6470] dark:text-[#A7B0BA]'
                    }`}
                  >
                    Трафик авто
                  </button>
                </div>
              </div>

              <div className="h-[258px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  {activeSecondaryMode === 'weekday' ? (
                    <BarChart
                      data={dataset.weekdays}
                      margin={{ top: 10, right: 12, left: -4, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartGrid} />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 11, fill: chartAxis }}
                        tickLine={false}
                        axisLine={{ stroke: chartGrid }}
                      />
                      <YAxis
                        tick={{ fontSize: 11, fill: chartAxis }}
                        tickLine={false}
                        axisLine={false}
                        tickFormatter={(v: number) =>
                          v >= 1000 ? `${(v / 1000).toFixed(v % 1000 === 0 ? 0 : 1)}k` : `${v}`
                        }
                      />
                      <Tooltip
                        content={({ active, payload }) => {
                          if (!active || !payload || payload.length === 0) return null;
                          const wd = payload[0].payload as (typeof dataset.weekdays)[number];
                          const compDiffPct =
                            wd.compAvgSoldM3 && wd.compAvgSoldM3 > 0
                              ? ((wd.avgSoldM3 - wd.compAvgSoldM3) / wd.compAvgSoldM3) * 100
                              : null;
                          const rows: TooltipCardProps['rows'] = [
                            {
                              label: 'Средняя реализация',
                              value: `${formatSpacedInt(wd.avgSoldM3)} м³`,
                              color: lemonFill,
                            },
                            {
                              label: 'Средний трафик',
                              value: `${formatSpacedInt(wd.avgVehicles)} авто`,
                              highlight: 'muted',
                            },
                            {
                              label: 'Средний УРЭ',
                              value: `${formatRuNum(wd.avgUre, 3)} кВт·ч/м³`,
                              highlight: 'muted',
                            },
                          ];
                          if (hasComparison && wd.compAvgSoldM3 !== null) {
                            rows.push({
                              label: 'Пред. период (ср.)',
                              value: `${formatSpacedInt(wd.compAvgSoldM3)} м³${
                                compDiffPct !== null ? ` (${formatSignedPct(compDiffPct, 1)})` : ''
                              }`,
                              color: compareStroke,
                              highlight:
                                compDiffPct === null ? 'muted' : compDiffPct >= 0 ? 'good' : 'bad',
                            });
                          }
                          return (
                            <ChartTooltipCard
                              title={`${wd.label} (${wd.daysCount} дн. в выборке)`}
                              rows={rows}
                            />
                          );
                        }}
                      />
                      {hasComparison && (
                        <Bar
                          dataKey="compAvgSoldM3"
                          name="Пред. период, м³"
                          fill={isDark ? '#475569' : '#CBD5E1'}
                          radius={[3, 3, 0, 0]}
                          maxBarSize={24}
                        />
                      )}
                      <Bar
                        dataKey="avgSoldM3"
                        name="Текущий период, м³"
                        fill={lemonFill}
                        radius={[3, 3, 0, 0]}
                        maxBarSize={32}
                      />
                    </BarChart>
                  ) : (
                    <ComposedChart
                      data={dataset.points}
                      margin={{ top: 10, right: 8, left: -8, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartGrid} />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 11, fill: chartAxis }}
                        tickLine={false}
                        axisLine={{ stroke: chartGrid }}
                        minTickGap={16}
                      />
                      <YAxis
                        yAxisId="left"
                        tick={{ fontSize: 11, fill: chartAxis }}
                        tickLine={false}
                        axisLine={false}
                      />
                      <YAxis
                        yAxisId="right"
                        orientation="right"
                        domain={['auto', 'auto']}
                        tick={{ fontSize: 11, fill: chartAxis }}
                        tickLine={false}
                        axisLine={false}
                        width={36}
                        tickFormatter={(v: number) => `${v.toFixed(0)}`}
                      />
                      <Tooltip
                        content={({ active, payload }) => {
                          if (!active || !payload || payload.length === 0) return null;
                          const pt = payload[0].payload as AnalyticsPoint;
                          const rows: TooltipCardProps['rows'] = [
                            {
                              label: 'Заправлено авто',
                              value: `${formatSpacedInt(pt.vehicles)}`,
                              color: nominalColor,
                            },
                            {
                              label: 'Средняя заправка',
                              value: `${formatRuNum(pt.avgFillM3, 1)} м³/авто`,
                              color: trendStroke,
                            },
                          ];
                          if (hasComparison && pt.compVehicles !== null) {
                            rows.push({
                              label: pt.compLabel ? `Пред. (${pt.compLabel})` : 'Пред. период',
                              value: `${formatSpacedInt(pt.compVehicles)} авто`,
                              color: compareStroke,
                              highlight: 'muted',
                            });
                          }
                          return <ChartTooltipCard title={pt.fullLabel} rows={rows} />;
                        }}
                      />
                      <Bar
                        yAxisId="left"
                        dataKey="vehicles"
                        name="Авто"
                        fill={nominalColor}
                        radius={[3, 3, 0, 0]}
                        maxBarSize={32}
                      />
                      <Line
                        yAxisId="right"
                        type="monotone"
                        dataKey="avgFillM3"
                        name="Ср. чек, м³/авто"
                        stroke={trendStroke}
                        strokeWidth={2}
                        dot={false}
                      />
                      {hasComparison && (
                        <Line
                          yAxisId="left"
                          type="monotone"
                          dataKey="compVehicles"
                          name="Пред. период (авто)"
                          stroke={compareStroke}
                          strokeWidth={1.6}
                          strokeDasharray="5 4"
                          dot={false}
                          connectNulls
                        />
                      )}
                    </ComposedChart>
                  )}
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
