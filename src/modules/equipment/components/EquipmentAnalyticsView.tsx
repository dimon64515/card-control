import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Minus,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { ComputedEquipmentRow, EquipmentDensityControlState, EquipmentDowntimeEntry } from '../types';
import {
  addDaysIso,
  formatMeterHM,
  formatMonthLabelRu,
  formatRuNum,
  isoToRuDate,
} from '../formulaEngine';
import {
  AnalyticsPoint,
  buildAnalyticsDataset,
  buildPeriodDiagnostics,
  buildShiftDebrief,
  ChartGranularity,
  CompareMode,
  computePersonnelLeaderboard,
  DateRange,
  diffDaysIso,
  formatRangeLabelRu,
  getMonthBoundsIso,
  getPopulatedShifts,
  MetricDelta,
  PeriodPreset,
  ShiftFilterMode,
} from '../analyticsEngine';
import {
  classifyDensityTrafficLight,
  computeDensityMetrics,
  computeMeasurementRows,
  createDefaultDensityControlState,
  DEFAULT_DENSITY_CONTROL_SETTINGS,
} from '../densityEngine';
import { useTheme } from '../../../lib/theme';
import { HeaderPortal } from '../../../lib/headerPortal';
import { ShiftDebriefPanel } from './ShiftDebriefPanel';
import { SpeedometerGauge } from './SpeedometerGauge';

interface EquipmentAnalyticsViewProps {
  computedRows: ComputedEquipmentRow[];
  downtimes?: EquipmentDowntimeEntry[];
  selectedMonth: string;
  availableMonths: string[];
  onSelectMonth: (month: string) => void;
  todayIso?: string;
  imbalanceGreenMaxM3?: number;
  densityControl?: EquipmentDensityControlState;
  onOpenJournal?: () => void;
  onOpenDensity?: () => void;
}

type ViewScope = 'shift' | 'period';
type RealizationChartMode = 'bar' | 'line' | 'weekday';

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

function makeSimpleDelta(curr: number, prev: number | null | undefined): MetricDelta {
  if (prev === null || prev === undefined) {
    return { abs: 0, pct: null, hasPrev: false };
  }
  const abs = curr - prev;
  const pct = prev !== 0 ? (abs / Math.abs(prev)) * 100 : null;
  return { abs, pct, hasPrev: true };
}

interface MiniSparklineProps {
  values: number[];
  stroke: string;
  fill: string;
}

const MiniSparkline: React.FC<MiniSparklineProps> = ({ values, stroke, fill }) => {
  if (values.length < 2) {
    return <div className="h-6" aria-hidden="true" />;
  }
  const width = 120;
  const height = 24;
  const padY = 2.5;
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
      className="w-full h-6 overflow-visible"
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
  isPercentagePoints?: boolean;
}

const DeltaDisplay: React.FC<DeltaDisplayProps> = ({
  delta,
  higherIsBetter,
  unit = '',
  absDecimals = 0,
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
    <span className={`inline-flex items-center gap-0.5 text-[11px] font-mono tabular-nums font-semibold ${toneClass}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>
        {isPercentagePoints
          ? `${formatSignedNum(delta.abs, 1)} п.п.`
          : delta.pct !== null
            ? formatSignedPct(delta.pct, 1)
            : `${formatSignedNum(delta.abs, absDecimals)}${unit ? ` ${unit}` : ''}`}
      </span>
    </span>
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
  <div className="glass-tooltip rounded-xl px-3.5 py-2.5 text-xs min-w-[180px]">
    <div className="font-semibold text-[#121417] dark:text-[#F3F5F7] mb-0.5">{title}</div>
    {subtitle && (
      <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] mb-1">{subtitle}</div>
    )}
    <div className="space-y-1 pt-1.5 border-t border-[#1E293B]/[0.07] dark:border-white/[0.08]">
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
  downtimes,
  selectedMonth,
  availableMonths,
  onSelectMonth,
  todayIso: todayIsoProp,
  imbalanceGreenMaxM3 = -250,
  densityControl,
  onOpenJournal,
  onOpenDensity,
}) => {
  const { isDark } = useTheme();
  const todayIso = todayIsoProp || getLocalTodayIso();
  const detailsSectionRef = useRef<HTMLDivElement>(null);

  const allPopulatedShifts = useMemo(() => getPopulatedShifts(computedRows), [computedRows]);

  const dataBounds = useMemo(() => {
    if (allPopulatedShifts.length === 0) return { minIso: null, maxIso: null };
    let minIso = allPopulatedShifts[0].isoDate;
    let maxIso = allPopulatedShifts[0].isoDate;
    for (const s of allPopulatedShifts) {
      if (s.isoDate < minIso) minIso = s.isoDate;
      if (s.isoDate > maxIso) maxIso = s.isoDate;
    }
    return { minIso, maxIso };
  }, [allPopulatedShifts]);

  const rollingAnchorIso = useMemo(() => {
    if (!dataBounds.maxIso) return todayIso;
    return todayIso <= dataBounds.maxIso ? todayIso : dataBounds.maxIso;
  }, [dataBounds.maxIso, todayIso]);

  const initialConfig = useMemo<{ preset: PeriodPreset; range: DateRange }>(() => {
    if (selectedMonth !== 'ALL' && /^\d{4}-\d{2}$/.test(selectedMonth)) {
      return { preset: 'month', range: getMonthBoundsIso(selectedMonth) };
    }
    if (dataBounds.maxIso) {
      return {
        preset: '7d',
        range: { startIso: addDaysIso(rollingAnchorIso, -6), endIso: rollingAnchorIso },
      };
    }
    return {
      preset: '7d',
      range: { startIso: addDaysIso(todayIso, -6), endIso: todayIso },
    };
  }, []);

  const [viewScope, setViewScope] = useState<ViewScope>('period');
  const [selectedShiftId, setSelectedShiftId] = useState<string | null>(null);

  const [activePreset, setActivePreset] = useState<PeriodPreset>(initialConfig.preset);
  const [dateRange, setDateRange] = useState<DateRange>(initialConfig.range);
  const [compareMode, setCompareMode] = useState<CompareMode>('prev_period');
  const [customCompareRange, setCustomCompareRange] = useState<DateRange>(() => {
    const span = Math.max(0, diffDaysIso(initialConfig.range.startIso, initialConfig.range.endIso));
    const end = addDaysIso(initialConfig.range.startIso, -1);
    return { startIso: addDaysIso(end, -span), endIso: end };
  });
  const [shiftFilter, setShiftFilter] = useState<ShiftFilterMode>('all');
  const [granularity, setGranularity] = useState<ChartGranularity>('auto');
  const [filtersOpen, setFiltersOpen] = useState<boolean>(false);

  const [realizationChartMode, setRealizationChartMode] = useState<RealizationChartMode>('bar');
  const [detailsOpen, setDetailsOpen] = useState<boolean>(false);
  const [shiftsTableFilter, setShiftsTableFilter] = useState<'all' | 'issues'>('all');

  const didHydrateBoundsRef = useRef<boolean>(Boolean(dataBounds.maxIso));
  useEffect(() => {
    if (!dataBounds.maxIso || didHydrateBoundsRef.current) return;
    didHydrateBoundsRef.current = true;
    const anchor = todayIso <= dataBounds.maxIso ? todayIso : dataBounds.maxIso;
    if (selectedMonth !== 'ALL' && /^\d{4}-\d{2}$/.test(selectedMonth)) {
      const b = getMonthBoundsIso(selectedMonth);
      setActivePreset('month');
      setDateRange(b);
    } else {
      const range = { startIso: addDaysIso(anchor, -6), endIso: anchor };
      setActivePreset('7d');
      setDateRange(range);
      const compEnd = addDaysIso(range.startIso, -1);
      setCustomCompareRange({ startIso: addDaysIso(compEnd, -6), endIso: compEnd });
    }
  }, [dataBounds.maxIso, selectedMonth, todayIso]);

  const applyPreset = (preset: PeriodPreset) => {
    setViewScope('period');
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

  const shiftByPeriod = (direction: -1 | 1) => {
    const span = Math.max(0, diffDaysIso(dateRange.startIso, dateRange.endIso)) + 1;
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
    setViewScope('period');
    setActivePreset('month');
    setDateRange(getMonthBoundsIso(monthKey));
    onSelectMonth(monthKey);
  };

  const openShiftDebrief = (shiftId?: string | null) => {
    setSelectedShiftId(shiftId ?? null);
    setViewScope('shift');
    setFiltersOpen(false);
  };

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

  const periodShifts = useMemo(() => {
    return allPopulatedShifts.filter((s) => {
      if (s.isoDate < dateRange.startIso || s.isoDate > dateRange.endIso) return false;
      if (shiftFilter === 'day') return s.entry.shiftKind === 'day';
      if (shiftFilter === 'night') return s.entry.shiftKind !== 'day';
      return true;
    });
  }, [allPopulatedShifts, dateRange, shiftFilter]);

  const diagnostics = useMemo(
    () => buildPeriodDiagnostics(dataset, periodShifts, imbalanceGreenMaxM3),
    [dataset, periodShifts, imbalanceGreenMaxM3]
  );

  const latestShiftDebrief = useMemo(
    () => buildShiftDebrief(allPopulatedShifts, null, imbalanceGreenMaxM3),
    [allPopulatedShifts, imbalanceGreenMaxM3]
  );

  const activeShiftDebrief = useMemo(
    () =>
      viewScope === 'shift'
        ? buildShiftDebrief(allPopulatedShifts, selectedShiftId, imbalanceGreenMaxM3)
        : latestShiftDebrief,
    [viewScope, allPopulatedShifts, selectedShiftId, imbalanceGreenMaxM3, latestShiftDebrief]
  );

  const hasData = dataset.points.length > 0 && dataset.current.shiftsCount > 0;
  const hasComparison = Boolean(dataset.previous && dataset.compareRange);

  const matchedMonthKey = useMemo(() => {
    const startM = dateRange.startIso.slice(0, 7);
    const endM = dateRange.endIso.slice(0, 7);
    if (startM === endM && availableMonths.includes(startM)) {
      const b = getMonthBoundsIso(startM);
      if (dateRange.startIso === b.startIso && dateRange.endIso === b.endIso) return startM;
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

  const activeFilterSummary = useMemo(() => {
    const parts: string[] = [];
    if (shiftFilter === 'day') parts.push('День');
    if (shiftFilter === 'night') parts.push('Ночь');
    if (compareMode === 'none') parts.push('без сравн.');
    else if (compareMode === 'prev_month') parts.push('к пред. мес.');
    else if (compareMode === 'custom') parts.push('своё сравн.');
    if (granularity !== 'auto') {
      parts.push(
        granularity === 'shift' ? 'смены' : granularity === 'day' ? 'сутки' : 'недели'
      );
    }
    return parts.join(' · ');
  }, [shiftFilter, compareMode, granularity]);

  // Chart colors
  const chartGrid = isDark ? 'rgba(255, 255, 255, 0.07)' : 'rgba(15, 23, 42, 0.065)';
  const chartAxis = isDark ? '#9BA5B1' : '#5B6470';
  const lemonFill = '#E6C800';
  const trendStroke = isDark ? '#60A5FA' : '#1D4ED8';
  const compareStroke = isDark ? '#94A3B8' : '#64748B';
  const nominalColor = isDark ? '#46B958' : '#2E8B3C';
  const ku1Color = isDark ? '#8B95A5' : '#3A414B';
  const ku2Color = nominalColor;
  const ku3Color = lemonFill;

  // Compressors КУ-1, КУ-2, КУ-3 detailed period summary (hours, share, delta, latest meter, idle days)
  const kuDetails = useMemo(() => {
    const anchorIso =
      periodShifts.length > 0 ? periodShifts[periodShifts.length - 1].isoDate : dateRange.endIso;
    const shiftsUpToEnd = allPopulatedShifts.filter((s) => s.isoDate <= anchorIso);

    const findLatestMeter = (key: 'ku1ReadingMin' | 'ku2ReadingMin' | 'ku3ReadingMin') => {
      for (let i = shiftsUpToEnd.length - 1; i >= 0; i--) {
        const v = shiftsUpToEnd[i].entry[key];
        if (v !== null && v !== undefined && Number.isFinite(v)) return v;
      }
      return null;
    };

    const findIdleDays = (key: 'ku1DeltaMin' | 'ku2DeltaMin' | 'ku3DeltaMin') => {
      for (let i = shiftsUpToEnd.length - 1; i >= 0; i--) {
        if ((shiftsUpToEnd[i][key] ?? 0) > 0) {
          return Math.max(0, diffDaysIso(shiftsUpToEnd[i].isoDate, anchorIso));
        }
      }
      return null;
    };

    const total = dataset.current.kuTotalMin;
    const raw = [
      {
        id: 'ku1',
        name: 'КУ-1',
        min: dataset.current.ku1Min,
        prevMin: dataset.previous?.ku1Min ?? null,
        meterMin: findLatestMeter('ku1ReadingMin'),
        idleDays: findIdleDays('ku1DeltaMin'),
        color: ku1Color,
      },
      {
        id: 'ku2',
        name: 'КУ-2',
        min: dataset.current.ku2Min,
        prevMin: dataset.previous?.ku2Min ?? null,
        meterMin: findLatestMeter('ku2ReadingMin'),
        idleDays: findIdleDays('ku2DeltaMin'),
        color: ku2Color,
      },
      {
        id: 'ku3',
        name: 'КУ-3',
        min: dataset.current.ku3Min,
        prevMin: dataset.previous?.ku3Min ?? null,
        meterMin: findLatestMeter('ku3ReadingMin'),
        idleDays: findIdleDays('ku3DeltaMin'),
        color: ku3Color,
      },
    ];

    return raw.map((item) => ({
      ...item,
      hours: item.min / 60,
      sharePct: total > 0 ? (item.min / total) * 100 : 0,
      delta: makeSimpleDelta(item.min, item.prevMin),
    }));
  }, [allPopulatedShifts, periodShifts, dateRange.endIso, dataset, ku1Color, ku2Color, ku3Color]);

  // Density control metrics for active period + latest manual measurement
  const densitySummary = useMemo(() => {
    const state = densityControl || createDefaultDensityControlState();
    const settings = state.settings || DEFAULT_DENSITY_CONTROL_SETTINGS;
    const periodMetrics = computeDensityMetrics(
      {
        uzgStartM3: dataset.current.gasInM3 > 0 ? 0 : null,
        uzgEndM3: dataset.current.gasInM3 > 0 ? dataset.current.gasInM3 : null,
        soldM3: dataset.current.soldM3 > 0 ? dataset.current.soldM3 : null,
        dispenserDensity: state.currentDispenserDensity,
      },
      settings
    );
    const measurements = computeMeasurementRows(state);
    const latestMeasurement =
      measurements.length > 0 ? measurements[measurements.length - 1] : null;

    return {
      state,
      settings,
      periodMetrics,
      measurementsCount: measurements.length,
      latestMeasurement,
    };
  }, [densityControl, dataset.current.gasInM3, dataset.current.soldM3]);

  const personnelLeaderboard = useMemo(
    () => computePersonnelLeaderboard(periodShifts, downtimes || [], dateRange),
    [periodShifts, downtimes, dateRange]
  );

  // Latest UZG meter reading in active period (or up to period end)
  const latestUzgMeter = useMemo(() => {
    const anchorIso =
      periodShifts.length > 0 ? periodShifts[periodShifts.length - 1].isoDate : dateRange.endIso;
    for (let i = allPopulatedShifts.length - 1; i >= 0; i--) {
      const s = allPopulatedShifts[i];
      if (s.isoDate <= anchorIso && s.entry.uzgDirectM3 !== null && s.entry.uzgDirectM3 > 0) {
        return s.entry.uzgDirectM3;
      }
    }
    return null;
  }, [allPopulatedShifts, periodShifts, dateRange.endIso]);

  const gasInDelta = useMemo(
    () => makeSimpleDelta(dataset.current.gasInM3, dataset.previous?.gasInM3 ?? null),
    [dataset.current.gasInM3, dataset.previous]
  );

  const avgDailyGasIn = useMemo(
    () =>
      dataset.current.activeDays > 0
        ? dataset.current.gasInM3 / dataset.current.activeDays
        : 0,
    [dataset.current.gasInM3, dataset.current.activeDays]
  );

  const sparkGasIn = useMemo(() => dataset.points.map((p) => p.gasInM3), [dataset.points]);

  // Speedometer 1: Gas Imbalance
  const imbScale = useMemo(() => {
    const s = densitySummary.settings;
    const min = -12;
    const max = 4;
    const greenMin = Math.min(s.greenMinPct, s.greenMaxPct);
    const greenMax = Math.max(s.greenMinPct, s.greenMaxPct);
    const yellowMargin = Math.max(1, s.yellowMarginPct);

    const zones = [
      { from: min, to: greenMin - yellowMargin, colorLight: '#DC2626', colorDark: '#F87171' },
      { from: greenMin - yellowMargin, to: greenMin, colorLight: '#D97706', colorDark: '#E6C800' },
      { from: greenMin, to: greenMax, colorLight: '#2E8B3C', colorDark: '#46B958' },
      { from: greenMax, to: greenMax + yellowMargin, colorLight: '#D97706', colorDark: '#E6C800' },
      { from: greenMax + yellowMargin, to: max, colorLight: '#DC2626', colorDark: '#F87171' },
    ];

    const light = classifyDensityTrafficLight(dataset.current.imbalancePct, s);
    let tone: 'good' | 'warn' | 'bad' | 'neutral' = 'good';
    let label = 'В норме';

    if (dataset.current.soldM3 <= 0) {
      tone = 'neutral';
      label = 'Нет данных';
    } else if (dataset.current.redImbalanceDays > 0) {
      tone = 'bad';
      label = `Вне нормы ${dataset.current.redImbalanceDays}/${dataset.current.activeDays} дн.`;
    } else if (light === 'green') {
      tone = 'good';
      label = 'В коридоре';
    } else if (light === 'yellow') {
      tone = 'warn';
      label = 'На границе';
    } else if (dataset.current.imbalanceSignal === 'red') {
      tone = 'bad';
      label = 'Превышение';
    } else {
      tone = 'warn';
      label = 'Вне коридора';
    }

    return { min, max, greenMin, greenMax, zones, tone, label };
  }, [densitySummary.settings, dataset.current]);

  // Speedometer 2: URE (Specific Energy Consumption)
  const ureScale = useMemo(() => {
    const curr = dataset.current.ureKwhPerM3;
    const prev =
      hasComparison && dataset.previous && dataset.previous.ureKwhPerM3 > 0
        ? dataset.previous.ureKwhPerM3
        : null;
    const base = prev ?? 0.23;
    const min = Math.max(0.08, Number((base * 0.65).toFixed(2)));
    const max = Math.max(
      Number((base * 1.4).toFixed(2)),
      curr > 0 ? Number((curr * 1.15).toFixed(2)) : 0.34
    );
    const greenEnd = Number((base * 1.03).toFixed(3));
    const warnEnd = Number((base * 1.12).toFixed(3));

    const zones = [
      { from: min, to: greenEnd, colorLight: '#2E8B3C', colorDark: '#46B958' },
      { from: greenEnd, to: warnEnd, colorLight: '#D97706', colorDark: '#E6C800' },
      { from: warnEnd, to: max, colorLight: '#DC2626', colorDark: '#F87171' },
    ];

    let tone: 'good' | 'warn' | 'bad' | 'neutral' = 'neutral';
    let label = 'Нет данных';
    if (curr > 0) {
      if (curr <= greenEnd) {
        tone = 'good';
        label =
          dataset.deltas.ureKwhPerM3.hasPrev &&
          dataset.deltas.ureKwhPerM3.pct !== null &&
          dataset.deltas.ureKwhPerM3.pct <= -2
            ? 'Экономичнее'
            : 'В норме';
      } else if (curr <= warnEnd) {
        tone = 'warn';
        label = 'Выше базы';
      } else {
        tone = 'bad';
        label = 'Перерасход';
      }
    }

    return { min, max, zones, tone, label, prev };
  }, [dataset.current.ureKwhPerM3, dataset.previous, dataset.deltas.ureKwhPerM3, hasComparison]);

  // Day vs Night shares
  const totalShiftSplitSold = dataset.current.daySoldM3 + dataset.current.nightSoldM3;
  const daySharePct =
    totalShiftSplitSold > 0 ? (dataset.current.daySoldM3 / totalShiftSplitSold) * 100 : 0;
  const nightSharePct =
    totalShiftSplitSold > 0 ? (dataset.current.nightSoldM3 / totalShiftSplitSold) * 100 : 0;

  const avgBucketSoldM3 = useMemo(() => {
    if (dataset.points.length === 0) return 0;
    const sum = dataset.points.reduce((acc, p) => acc + p.soldM3, 0);
    return Math.round(sum / dataset.points.length);
  }, [dataset.points]);

  // Period shifts table rows
  const issueShiftsCount = useMemo(
    () =>
      periodShifts.filter((s) => s.imbalanceSignal === 'red' || s.warnings.length > 0).length,
    [periodShifts]
  );

  const visiblePeriodShifts = useMemo(() => {
    const reversed = [...periodShifts].reverse();
    if (shiftsTableFilter === 'issues') {
      return reversed.filter((s) => s.imbalanceSignal === 'red' || s.warnings.length > 0);
    }
    return reversed;
  }, [periodShifts, shiftsTableFilter]);

  const resetFilters = () => {
    setCompareMode('prev_period');
    setShiftFilter('all');
    setGranularity('auto');
  };

  const openDetailsSection = (onlyIssues = false) => {
    if (onlyIssues) setShiftsTableFilter('issues');
    setDetailsOpen(true);
    setTimeout(() => {
      detailsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

  const statusTone =
    diagnostics.overallStatus === 'ok'
      ? 'text-[#2E8B3C] dark:text-[#46B958]'
      : diagnostics.overallStatus === 'warn'
        ? 'text-[#B8860B] dark:text-[#E6C800]'
        : 'text-[#DC2626] dark:text-[#F87171]';

  const densityLight = densitySummary.periodMetrics.trafficLight;
  const densityTone =
    densityLight === 'green'
      ? 'text-[#2E8B3C] dark:text-[#46B958]'
      : densityLight === 'yellow'
        ? 'text-[#B8860B] dark:text-[#E6C800]'
        : densityLight === 'red'
          ? 'text-[#DC2626] dark:text-[#F87171]'
          : 'text-[#5B6470] dark:text-[#A7B0BA]';

  const densityStatusText =
    densityLight === 'green'
      ? 'В коридоре'
      : densityLight === 'yellow'
        ? 'На границе'
        : densityLight === 'red'
          ? 'Вне нормы'
          : 'Нет расчёта';

  const primaryRibbonSignal = diagnostics.issues[0] ?? diagnostics.improvements[0] ?? null;

  const diagnosticsBannerClass =
    diagnostics.overallStatus === 'ok'
      ? 'glass-banner-ok'
      : diagnostics.overallStatus === 'warn'
        ? 'glass-banner-warn'
        : 'glass-banner-danger';

  const diagnosticsIconBg =
    diagnostics.overallStatus === 'ok'
      ? 'bg-[#2E8B3C]/12 dark:bg-[#46B958]/16'
      : diagnostics.overallStatus === 'warn'
        ? 'bg-[#D97706]/14 dark:bg-[#E6C800]/16'
        : 'bg-[#DC2626]/12 dark:bg-[#F87171]/16';

  return (
    <div className="space-y-3.5">
      {/* Clean Single-Row Header Bar */}
      <HeaderPortal>
        <div
          role="group"
          aria-label="Режим просмотра сводки"
          className="inline-flex items-center gap-0.5 p-1 glass-segmented rounded-xl shrink-0"
        >
          <button
            type="button"
            onClick={() => openShiftDebrief(selectedShiftId)}
            className={`px-3 py-1 text-xs font-medium rounded-lg transition-all duration-150 whitespace-nowrap shrink-0 ${
              viewScope === 'shift'
                ? 'glass-tab-active font-semibold'
                : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
            }`}
          >
            Смена
          </button>
          <button
            type="button"
            onClick={() => applyPreset('7d')}
            className={`px-3 py-1 text-xs font-medium rounded-lg transition-all duration-150 whitespace-nowrap shrink-0 ${
              viewScope === 'period' && activePreset === '7d'
                ? 'glass-tab-active font-semibold'
                : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
            }`}
          >
            7 дней
          </button>
          <button
            type="button"
            onClick={() => applyPreset('month')}
            className={`px-3 py-1 text-xs font-medium rounded-lg transition-all duration-150 whitespace-nowrap shrink-0 ${
              viewScope === 'period' && activePreset === 'month'
                ? 'glass-tab-active font-semibold'
                : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
            }`}
          >
            Месяц
          </button>
          <button
            type="button"
            onClick={() => applyPreset('all')}
            className={`px-3 py-1 text-xs font-medium rounded-lg transition-all duration-150 whitespace-nowrap shrink-0 ${
              viewScope === 'period' && activePreset === 'all'
                ? 'glass-tab-active font-semibold'
                : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
            }`}
          >
            Все
          </button>
        </div>

        {viewScope === 'shift' && activeShiftDebrief ? (
          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex items-center glass-control rounded-xl overflow-hidden">
              <button
                type="button"
                disabled={!activeShiftDebrief.prevShiftId}
                onClick={() =>
                  activeShiftDebrief.prevShiftId && setSelectedShiftId(activeShiftDebrief.prevShiftId)
                }
                title="Предыдущая смена"
                aria-label="Предыдущая смена"
                className="p-1.5 text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] hover:bg-white/70 dark:hover:bg-white/[0.08] disabled:opacity-35 transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-2.5 text-xs font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7] whitespace-nowrap">
                {activeShiftDebrief.shift.dateRu} · {activeShiftDebrief.shift.shiftLabel}
              </span>
              <button
                type="button"
                disabled={!activeShiftDebrief.nextShiftId}
                onClick={() =>
                  activeShiftDebrief.nextShiftId && setSelectedShiftId(activeShiftDebrief.nextShiftId)
                }
                title="Следующая смена"
                aria-label="Следующая смена"
                className="p-1.5 text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] hover:bg-white/70 dark:hover:bg-white/[0.08] disabled:opacity-35 transition-colors"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {!activeShiftDebrief.isLatest && (
              <button
                type="button"
                onClick={() => setSelectedShiftId(null)}
                className="px-2.5 py-1.5 text-xs font-semibold text-[#121417] dark:text-[#E6C800] hover:underline whitespace-nowrap shrink-0"
              >
                К последней
              </button>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex items-center glass-control rounded-xl overflow-hidden">
              <button
                type="button"
                onClick={() => shiftByPeriod(-1)}
                title="Предыдущий период"
                aria-label="Предыдущий период"
                className="p-1.5 text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] hover:bg-white/70 dark:hover:bg-white/[0.08] transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setFiltersOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-mono tabular-nums font-medium text-[#121417] dark:text-[#F3F5F7] hover:bg-white/70 dark:hover:bg-white/[0.08] transition-colors whitespace-nowrap"
              >
                <Calendar className="w-3.5 h-3.5 text-[#5B6470] dark:text-[#A7B0BA] shrink-0" />
                <span>{formatRangeLabelRu(dateRange)}</span>
              </button>
              <button
                type="button"
                onClick={() => shiftByPeriod(1)}
                title="Следующий период"
                aria-label="Следующий период"
                className="p-1.5 text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] hover:bg-white/70 dark:hover:bg-white/[0.08] transition-colors"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => setFiltersOpen((v) => !v)}
              aria-expanded={filtersOpen}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-xl transition-all duration-150 whitespace-nowrap shrink-0 ${
                filtersOpen || activeFilterSummary
                  ? 'bg-[#181B22] dark:bg-white/[0.14] text-[#F3F5F7] border border-[#181B22] dark:border-[#E6C800]/60 shadow-[0_6px_16px_-6px_rgba(15,23,42,0.4)]'
                  : 'glass-control text-[#121417] dark:text-[#F3F5F7] hover:bg-white/90 dark:hover:bg-white/[0.1]'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
              <span>Фильтры</span>
              {activeFilterSummary && (
                <span className="hidden xl:inline text-[11px] text-[#E6C800] font-normal">
                  · {activeFilterSummary}
                </span>
              )}
            </button>
          </div>
        )}
      </HeaderPortal>

      {/* Collapsible Filters Drawer */}
      {viewScope === 'period' && filtersOpen && (
        <div className="glass-card rounded-2xl px-4 py-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#1E293B]/[0.06] dark:border-white/[0.07]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                Настройка периода и фильтров
              </span>
              <div className="inline-flex items-center gap-1">
                {(
                  [
                    { id: 'today', label: 'Сегодня' },
                    { id: 'yesterday', label: 'Вчера' },
                    { id: '14d', label: '14 дн' },
                    { id: '30d', label: '30 дн' },
                    { id: 'prev_month', label: 'Пред. месяц' },
                  ] as { id: PeriodPreset; label: string }[]
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => applyPreset(p.id)}
                    className={`px-2.5 py-0.5 text-[11px] font-medium rounded-lg transition-all whitespace-nowrap ${
                      activePreset === p.id
                        ? 'bg-[#E6C800] text-[#121417] font-semibold shadow-xs'
                        : 'text-[#5B6470] dark:text-[#A7B0BA] hover:bg-white/60 dark:hover:bg-white/[0.08]'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {activeFilterSummary && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] underline whitespace-nowrap"
                >
                  Сбросить фильтры
                </button>
              )}
              <button
                type="button"
                onClick={() => setFiltersOpen(false)}
                aria-label="Скрыть фильтры"
                className="p-1 text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] hover:bg-white/50 dark:hover:bg-white/[0.07] rounded-lg transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">Даты:</span>
              <div className="inline-flex items-center gap-1.5 glass-control rounded-xl px-2.5 py-1">
                <input
                  type="date"
                  aria-label="Дата начала"
                  value={dateRange.startIso}
                  onChange={(e) => {
                    if (!e.target.value) return;
                    setActivePreset('custom');
                    setDateRange((prev) => ({
                      startIso: e.target.value,
                      endIso: e.target.value > prev.endIso ? e.target.value : prev.endIso,
                    }));
                  }}
                  className="bg-transparent text-xs font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] focus:outline-none w-[112px]"
                />
                <span className="text-[#5B6470]">—</span>
                <input
                  type="date"
                  aria-label="Дата окончания"
                  value={dateRange.endIso}
                  onChange={(e) => {
                    if (!e.target.value) return;
                    setActivePreset('custom');
                    setDateRange((prev) => ({
                      startIso: e.target.value < prev.startIso ? e.target.value : prev.startIso,
                      endIso: e.target.value,
                    }));
                  }}
                  className="bg-transparent text-xs font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] focus:outline-none w-[112px]"
                />
              </div>

              {availableMonths.length > 0 && (
                <select
                  aria-label="Выбрать месяц"
                  value={matchedMonthKey}
                  onChange={(e) => e.target.value && handleMonthDropdownChange(e.target.value)}
                  className="px-2.5 py-1 text-xs font-medium text-[#121417] dark:text-[#F3F5F7] glass-control rounded-xl"
                >
                  <option value="" disabled>
                    Выбрать месяц…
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

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">Сравнение:</span>
              <div className="inline-flex items-center gap-0.5 p-0.5 glass-segmented rounded-xl">
                {(
                  [
                    { id: 'prev_period', label: 'Пред. период' },
                    { id: 'prev_month', label: 'Пред. месяц' },
                    { id: 'custom', label: 'Свой' },
                    { id: 'none', label: 'Выкл' },
                  ] as { id: CompareMode; label: string }[]
                ).map((btn) => (
                  <button
                    key={btn.id}
                    type="button"
                    onClick={() => setCompareMode(btn.id)}
                    className={`px-2 py-0.5 text-[11px] font-medium rounded-lg transition-all whitespace-nowrap ${
                      compareMode === btn.id
                        ? 'glass-tab-active text-[#121417] dark:text-[#F3F5F7] font-semibold'
                        : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                    }`}
                  >
                    {btn.label}
                  </button>
                ))}
              </div>

              {compareMode === 'custom' && (
                <div className="inline-flex items-center gap-1 glass-control rounded-xl px-2 py-0.5">
                  <input
                    type="date"
                    aria-label="Начало сравнения"
                    value={customCompareRange.startIso}
                    onChange={(e) =>
                      setCustomCompareRange((prev) => ({
                        startIso: e.target.value,
                        endIso: e.target.value > prev.endIso ? e.target.value : prev.endIso,
                      }))
                    }
                    className="bg-transparent text-[11px] font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] focus:outline-none w-[106px]"
                  />
                  <span className="text-[11px] text-[#5B6470]">—</span>
                  <input
                    type="date"
                    aria-label="Конец сравнения"
                    value={customCompareRange.endIso}
                    onChange={(e) =>
                      setCustomCompareRange((prev) => ({
                        startIso: e.target.value < prev.startIso ? e.target.value : prev.startIso,
                        endIso: e.target.value,
                      }))
                    }
                    className="bg-transparent text-[11px] font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] focus:outline-none w-[106px]"
                  />
                </div>
              )}
            </div>

            <div className="inline-flex items-center gap-1.5">
              <span className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">Смены:</span>
              <div className="inline-flex items-center gap-0.5 p-0.5 glass-segmented rounded-xl">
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
                    className={`px-2 py-0.5 text-[11px] font-medium rounded-lg transition-all whitespace-nowrap ${
                      shiftFilter === item.id
                        ? 'glass-tab-active text-[#121417] dark:text-[#F3F5F7] font-semibold'
                        : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="inline-flex items-center gap-1.5">
              <span className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">Шаг:</span>
              <div className="inline-flex items-center gap-0.5 p-0.5 glass-segmented rounded-xl">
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
                    className={`px-2 py-0.5 text-[11px] font-medium rounded-lg transition-all whitespace-nowrap ${
                      granularity === item.id
                        ? 'glass-tab-active text-[#121417] dark:text-[#F3F5F7] font-semibold'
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
      )}

      {/* VIEW A: Single-Shift Debrief Cockpit */}
      {viewScope === 'shift' ? (
        activeShiftDebrief ? (
          <ShiftDebriefPanel
            debrief={activeShiftDebrief}
            imbalanceGreenMaxM3={imbalanceGreenMaxM3}
            densityControl={densityControl}
            onSelectShift={(id) => setSelectedShiftId(id)}
            onOpenJournal={onOpenJournal}
            onOpenDensity={onOpenDensity}
          />
        ) : (
          <div className="glass-card rounded-2xl p-10 text-center space-y-2">
            <p className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
              В журнале пока нет заполненных смен
            </p>
            <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
              Заполните показания смены в «Журнале показателей», чтобы здесь появился автоматический разбор.
            </p>
          </div>
        )
      ) : !hasData ? (
        /* Empty State */
        <div className="glass-card rounded-2xl p-10 text-center space-y-3">
          <p className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
            За период {formatRangeLabelRu(dateRange)} нет заполненных показаний
          </p>
          <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA] max-w-md mx-auto">
            {dataBounds.minIso && dataBounds.maxIso
              ? `Данные в журнале есть с ${isoToRuDate(dataBounds.minIso)} по ${isoToRuDate(dataBounds.maxIso)}. Перейдите к последним 7 дням или к последней смене.`
              : 'Заполните смены в журнале показателей или импортируйте книгу Excel.'}
          </p>
          {dataBounds.maxIso && (
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => applyPreset('7d')}
                className="px-3.5 py-1.5 text-xs font-semibold bg-[#E6C800] hover:bg-[#F2D829] text-[#121417] rounded-xl shadow-[0_4px_12px_-3px_rgba(230,200,0,0.45)] transition-all duration-150 whitespace-nowrap"
              >
                Последние 7 дней
              </button>
              <button
                type="button"
                onClick={() => openShiftDebrief(null)}
                className="px-3.5 py-1.5 text-xs font-medium text-[#121417] dark:text-[#F3F5F7] glass-control rounded-xl hover:bg-white/90 dark:hover:bg-white/[0.1] transition-all duration-150 whitespace-nowrap"
              >
                Последняя смена ({isoToRuDate(dataBounds.maxIso)})
              </button>
            </div>
          )}
        </div>
      ) : (
        /* VIEW B: 1-SCREEN NO-SCROLL EXECUTIVE COCKPIT */
        <>
          {/* Compact 1-Line Verdict & Quick Jump Ribbon (Tinted Glass Banner) */}
          <section className={`${diagnosticsBannerClass} rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3`}>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className={`w-7 h-7 rounded-xl inline-flex items-center justify-center shrink-0 ${diagnosticsIconBg}`}>
                  {diagnostics.overallStatus === 'ok' ? (
                    <CheckCircle2 className={`w-4 h-4 shrink-0 ${statusTone}`} aria-hidden="true" />
                  ) : (
                    <AlertTriangle className={`w-4 h-4 shrink-0 ${statusTone}`} aria-hidden="true" />
                  )}
                </span>
                <span className="text-xs font-bold text-[#121417] dark:text-[#F3F5F7] whitespace-nowrap">
                  {diagnostics.headline}
                </span>
              </div>

              <span className="text-[#1E293B]/15 dark:text-white/15 hidden sm:inline" aria-hidden="true">
                |
              </span>

              {primaryRibbonSignal ? (
                <button
                  type="button"
                  onClick={() => {
                    if (primaryRibbonSignal.targetShiftId) {
                      openShiftDebrief(primaryRibbonSignal.targetShiftId);
                    } else {
                      openDetailsSection(primaryRibbonSignal.severity !== 'good');
                    }
                  }}
                  className={`text-xs truncate max-w-[460px] text-left hover:underline ${
                    primaryRibbonSignal.severity === 'issue'
                      ? 'text-[#DC2626] dark:text-[#F87171] font-medium'
                      : primaryRibbonSignal.severity === 'warn'
                        ? 'text-[#B8860B] dark:text-[#E6C800] font-medium'
                        : 'text-[#2E8B3C] dark:text-[#46B958] font-medium'
                  }`}
                >
                  {primaryRibbonSignal.title} — {primaryRibbonSignal.detail}
                </button>
              ) : (
                <span className="text-xs font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                  {diagnostics.subline}
                </span>
              )}
            </div>

            <div className="flex items-center gap-3 shrink-0">
              {diagnostics.issues.length > 1 && (
                <button
                  type="button"
                  onClick={() => openDetailsSection(true)}
                  className="text-[11px] font-mono tabular-nums font-semibold text-[#DC2626] dark:text-[#F87171] hover:underline whitespace-nowrap"
                >
                  Ещё +{diagnostics.issues.length - 1}
                </button>
              )}

              {latestShiftDebrief && (
                <button
                  type="button"
                  onClick={() => openShiftDebrief(latestShiftDebrief.shift.id)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#121417] dark:text-[#E6C800] hover:underline whitespace-nowrap shrink-0"
                >
                  <span className="hidden md:inline font-normal text-[#5B6470] dark:text-[#A7B0BA]">
                    Последняя:
                  </span>
                  <span className="font-mono tabular-nums">
                    {latestShiftDebrief.shift.dateRu.slice(0, 5)} {latestShiftDebrief.shift.shiftLabel}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </section>

          {/* MAIN 12-COL COCKPIT: Left 7 cols (КУ 3-col + Speedometers 2-col + УЗГ/Плотность 2-col) | Right 5 cols (Реализация) */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 items-stretch">
            {/* LEFT 7 COLUMNS */}
            <div className="xl:col-span-7 flex flex-col gap-3.5">
              {/* ROW 1: 3-Column Compressors Block (КУ-1 · КУ-2 · КУ-3) */}
              <section className="glass-card rounded-2xl">
                <div className="px-4 py-2.5 border-b border-[#1E293B]/[0.06] dark:border-white/[0.07] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-[#121417] dark:text-[#F3F5F7]">
                    Компрессоры КУ 1–3
                  </span>
                  <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                    <span>
                      Наработка:{' '}
                      <strong className="text-[#121417] dark:text-[#F3F5F7]">
                        {formatRuNum(dataset.current.kuTotalMin / 60, 1)} ч
                      </strong>
                    </span>
                    <span>
                      Произв.:{' '}
                      <strong className="text-[#121417] dark:text-[#F3F5F7]">
                        {formatSpacedInt(dataset.current.productivityM3PerH)} м³/ч
                      </strong>
                    </span>
                    <span
                      className={
                        dataset.highlights.kuSpreadPct > 35
                          ? 'text-[#B8860B] dark:text-[#E6C800] font-semibold'
                          : 'text-[#2E8B3C] dark:text-[#46B958]'
                      }
                    >
                      разброс {Math.round(dataset.highlights.kuSpreadPct)}%
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#1E293B]/[0.06] dark:divide-white/[0.07]">
                  {kuDetails.map((ku) => {
                    const isInactive = ku.min <= 0.5;
                    const isLongIdle = ku.idleDays !== null && ku.idleDays >= 3;
                    return (
                      <div key={ku.id} className="px-3.5 py-2.5 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: ku.color }}
                              aria-hidden="true"
                            />
                            {ku.name}
                          </span>
                          <span className="text-xs font-mono tabular-nums font-semibold text-[#5B6470] dark:text-[#A7B0BA]">
                            {Math.round(ku.sharePct)}%
                          </span>
                        </div>

                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-lg font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                            {formatRuNum(ku.hours, 1)}{' '}
                            <span className="text-[11px] font-normal text-[#5B6470] dark:text-[#A7B0BA]">
                              ч
                            </span>
                          </span>
                          {isInactive ? (
                            <span
                              className={`text-[11px] font-medium ${
                                isLongIdle
                                  ? 'text-[#B8860B] dark:text-[#E6C800]'
                                  : 'text-[#5B6470] dark:text-[#A7B0BA]'
                              }`}
                            >
                              {isLongIdle ? `Простой ${ku.idleDays} дн.` : 'Не работал'}
                            </span>
                          ) : hasComparison && ku.delta.hasPrev ? (
                            <DeltaDisplay delta={ku.delta} higherIsBetter={true} />
                          ) : (
                            <span className="text-[11px] font-medium text-[#2E8B3C] dark:text-[#46B958]">
                              В работе
                            </span>
                          )}
                        </div>

                        <div className="relative h-2 w-full rounded-full bg-[#1E293B]/[0.07] dark:bg-white/[0.08] overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{
                              width: `${Math.min(100, ku.sharePct)}%`,
                              backgroundColor: ku.color,
                            }}
                          />
                        </div>

                        <div className="text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA] flex items-center justify-between">
                          <span>Счётчик:</span>
                          <span className="text-[#121417] dark:text-[#F3F5F7]">
                            {ku.meterMin !== null ? formatMeterHM(ku.meterMin, true) : '—'}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* ROW 2: 2-Column Speedometer Gauges (Расбаланс газа | Расход энергии УРЭ) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {/* Gauge 1: Gas Imbalance */}
                <section className="glass-card rounded-2xl px-4 py-3 flex flex-col justify-between">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#121417] dark:text-[#F3F5F7]">
                      Расбаланс газа
                    </span>
                    <span
                      className={`text-[11px] font-mono tabular-nums ${
                        dataset.current.redImbalanceDays > 0
                          ? 'text-[#DC2626] dark:text-[#F87171] font-semibold'
                          : 'text-[#5B6470] dark:text-[#A7B0BA]'
                      }`}
                    >
                      порог ≤ {formatSpacedInt(imbalanceGreenMaxM3)} м³/сут
                    </span>
                  </div>

                  <div className="py-0.5">
                    <SpeedometerGauge
                      value={dataset.current.soldM3 > 0 ? dataset.current.imbalancePct : null}
                      min={imbScale.min}
                      max={imbScale.max}
                      zones={imbScale.zones}
                      formattedValue={
                        dataset.current.soldM3 > 0
                          ? `${formatRuNum(dataset.current.imbalancePct, 1)}%`
                          : '—'
                      }
                      secondaryValue={`${formatSignedNum(dataset.current.imbalanceM3, 0)} м³`}
                      statusLabel={imbScale.label}
                      statusTone={imbScale.tone}
                      referenceValue={
                        hasComparison && dataset.previous ? dataset.previous.imbalancePct : null
                      }
                      referenceLabel={
                        hasComparison && dataset.previous
                          ? `Пред. период: ${formatRuNum(dataset.previous.imbalancePct, 1)}%`
                          : undefined
                      }
                      minLabel="−12%"
                      midLabel="−4%"
                      maxLabel="+4%"
                      size="sm"
                    />
                  </div>

                  <div className="pt-2 border-t border-[#1E293B]/[0.06] dark:border-white/[0.07] flex items-center justify-between text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                    <span>
                      Пред.:{' '}
                      {hasComparison && dataset.previous
                        ? `${formatRuNum(dataset.previous.imbalancePct, 1)}%`
                        : '—'}
                    </span>
                    <span>
                      Коридор: {formatRuNum(imbScale.greenMin, 0)}…{formatRuNum(imbScale.greenMax, 0)}%
                    </span>
                  </div>
                </section>

                {/* Gauge 2: Specific Energy Consumption (УРЭ) */}
                <section className="glass-card rounded-2xl px-4 py-3 flex flex-col justify-between">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#121417] dark:text-[#F3F5F7]">
                      Расход энергии (УРЭ)
                    </span>
                    <DeltaDisplay delta={dataset.deltas.ureKwhPerM3} higherIsBetter={false} />
                  </div>

                  <div className="py-0.5">
                    <SpeedometerGauge
                      value={
                        dataset.current.ureKwhPerM3 > 0 ? dataset.current.ureKwhPerM3 : null
                      }
                      min={ureScale.min}
                      max={ureScale.max}
                      zones={ureScale.zones}
                      formattedValue={
                        dataset.current.ureKwhPerM3 > 0
                          ? formatRuNum(dataset.current.ureKwhPerM3, 3)
                          : '—'
                      }
                      unit="кВт·ч/м³"
                      statusLabel={ureScale.label}
                      statusTone={ureScale.tone}
                      referenceValue={ureScale.prev}
                      referenceLabel={
                        ureScale.prev !== null
                          ? `Пред. период: ${formatRuNum(ureScale.prev, 3)} кВт·ч/м³`
                          : undefined
                      }
                      minLabel={formatRuNum(ureScale.min, 2)}
                      midLabel={formatRuNum((ureScale.min + ureScale.max) / 2, 2)}
                      maxLabel={formatRuNum(ureScale.max, 2)}
                      size="sm"
                    />
                  </div>

                  <div className="pt-2 border-t border-[#1E293B]/[0.06] dark:border-white/[0.07] flex items-center justify-between text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                    <span>Эл.эн.: {formatSpacedInt(dataset.current.elecKwh)} кВт·ч</span>
                    <span>
                      Пред.: {ureScale.prev !== null ? formatRuNum(ureScale.prev, 3) : '—'}
                    </span>
                  </div>
                </section>
              </div>

              {/* ROW 3: 2-Column Bottom Block (Входной газ УЗГ | Плотность газа) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 flex-1">
                {/* Col 1: Input Gas (УЗГ) */}
                <section className="glass-card rounded-2xl px-4 py-3 flex flex-col justify-between gap-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#121417] dark:text-[#F3F5F7]">
                      Входной газ (УЗГ)
                    </span>
                    <DeltaDisplay delta={gasInDelta} higherIsBetter={true} />
                  </div>

                  <div className="flex items-end justify-between gap-3">
                    <div>
                      <div className="text-xl font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] leading-tight">
                        {formatSpacedInt(dataset.current.gasInM3)}{' '}
                        <span className="text-xs font-normal text-[#5B6470] dark:text-[#A7B0BA]">
                          м³
                        </span>
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA] mt-0.5">
                        ср. {formatSpacedInt(avgDailyGasIn)} м³/сут
                      </div>
                    </div>
                    <div className="w-24 shrink-0">
                      <MiniSparkline
                        values={sparkGasIn}
                        stroke={trendStroke}
                        fill={isDark ? 'rgba(96,165,250,0.14)' : 'rgba(29,78,216,0.1)'}
                      />
                    </div>
                  </div>

                  <div className="pt-1.5 border-t border-[#1E293B]/[0.06] dark:border-white/[0.07] flex flex-wrap items-center justify-between gap-1 text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                    <span>
                      Счётчик: {latestUzgMeter !== null ? formatSpacedInt(latestUzgMeter) : '—'}
                    </span>
                    <span
                      className={`font-semibold ${
                        dataset.current.imbalanceSignal === 'green'
                          ? 'text-[#2E8B3C] dark:text-[#46B958]'
                          : 'text-[#DC2626] dark:text-[#F87171]'
                      }`}
                    >
                      Δ {formatSignedNum(dataset.current.imbalanceM3, 0)} м³
                    </span>
                  </div>
                </section>

                {/* Col 2: Density Control */}
                <section className="glass-card rounded-2xl px-4 py-3 flex flex-col justify-between gap-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#121417] dark:text-[#F3F5F7]">
                      Плотность газа
                    </span>
                    {onOpenDensity ? (
                      <button
                        type="button"
                        onClick={onOpenDensity}
                        className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#121417] dark:text-[#E6C800] hover:underline whitespace-nowrap"
                      >
                        Контроль
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    ) : (
                      <span className={`text-[11px] font-semibold ${densityTone}`}>
                        {densityStatusText}
                      </span>
                    )}
                  </div>

                  <div className="flex items-baseline justify-between gap-2">
                    <div>
                      <div className="text-xl font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] leading-tight">
                        {formatRuNum(densitySummary.state.currentDispenserDensity, 3)}{' '}
                        <span className="text-xs font-normal text-[#5B6470] dark:text-[#A7B0BA]">
                          кг/м³
                        </span>
                      </div>
                      <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] mt-0.5">
                        На колонках ·{' '}
                        <span className={`font-semibold ${densityTone}`}>{densityStatusText}</span>
                      </div>
                    </div>

                    <div className="text-right font-mono tabular-nums text-[11px] space-y-0.5">
                      <div className="text-[#5B6470] dark:text-[#A7B0BA]">
                        Факт:{' '}
                        <strong className="text-[#121417] dark:text-[#F3F5F7]">
                          {densitySummary.periodMetrics.realDensity !== null
                            ? formatRuNum(densitySummary.periodMetrics.realDensity, 3)
                            : '—'}
                        </strong>
                      </div>
                      {densitySummary.periodMetrics.recommendedDensity !== null ? (
                        <div className="text-[#5B6470] dark:text-[#A7B0BA]">
                          Рек.:{' '}
                          <strong className="text-[#2E8B3C] dark:text-[#46B958]">
                            {formatRuNum(densitySummary.periodMetrics.recommendedDensity, 3)}
                          </strong>
                        </div>
                      ) : densitySummary.latestMeasurement?.metrics.realDensity !== null &&
                        densitySummary.latestMeasurement?.metrics.realDensity !== undefined ? (
                        <div className="text-[#5B6470] dark:text-[#A7B0BA]">
                          Замер:{' '}
                          <strong className="text-[#121417] dark:text-[#F3F5F7]">
                            {formatRuNum(densitySummary.latestMeasurement.metrics.realDensity, 3)}
                          </strong>
                        </div>
                      ) : null}
                    </div>
                  </div>

                  <div className="pt-1.5 border-t border-[#1E293B]/[0.06] dark:border-white/[0.07] flex items-center justify-between text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                    <span>
                      Коридор: {formatRuNum(densitySummary.settings.greenMinPct, 1)}…
                      {formatRuNum(densitySummary.settings.greenMaxPct, 1)}%
                    </span>
                    <span>
                      {densitySummary.latestMeasurement
                        ? `Замер ${isoToRuDate(densitySummary.latestMeasurement.entry.endIsoDate).slice(0, 5)}`
                        : `Замеров: ${densitySummary.measurementsCount}`}
                    </span>
                  </div>
                </section>
              </div>
            </div>

            {/* RIGHT 5 COLUMNS: Реализация газа (Full-Height Panel) */}
            <section className="xl:col-span-5 glass-card rounded-2xl p-4 flex flex-col justify-between gap-3">
              {/* Top: Title + Chart Toggle */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h2 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                    Реализация газа
                  </h2>
                  <DeltaDisplay delta={dataset.deltas.soldM3} higherIsBetter={true} />
                </div>

                <div className="inline-flex items-center gap-0.5 p-0.5 glass-segmented rounded-lg">
                  {(
                    [
                      { id: 'bar', label: 'Столбцы' },
                      { id: 'line', label: 'Линия' },
                      { id: 'weekday', label: 'Дни нед.' },
                    ] as { id: RealizationChartMode; label: string }[]
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setRealizationChartMode(m.id)}
                      className={`px-2 py-0.5 text-[11px] font-medium rounded-md transition-all duration-150 whitespace-nowrap ${
                        realizationChartMode === m.id
                          ? 'glass-tab-active font-semibold'
                          : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Key Sales Numbers */}
              <div className="grid grid-cols-2 gap-3 pb-2.5 border-b border-[#1E293B]/[0.06] dark:border-white/[0.07]">
                <div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] leading-tight">
                    {formatSpacedInt(dataset.current.soldM3)}{' '}
                    <span className="text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA]">
                      м³
                    </span>
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA] mt-0.5">
                    {formatSpacedInt(dataset.current.avgDailySoldM3)} м³/сут
                    {dataset.highlights.peakDay && (
                      <> · пик {formatSpacedInt(dataset.highlights.peakDay.soldM3)}</>
                    )}
                  </div>
                </div>

                <div className="text-right">
                  <div className="flex items-baseline justify-end gap-1.5">
                    <span className="text-2xl font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] leading-tight">
                      {formatSpacedInt(dataset.current.vehicles)}
                    </span>
                    <span className="text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA]">
                      авто
                    </span>
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA] mt-0.5 flex items-center justify-end gap-1.5">
                    <span>чек {formatRuNum(dataset.current.avgFillM3, 1)} м³</span>
                    <DeltaDisplay delta={dataset.deltas.vehicles} higherIsBetter={true} />
                  </div>
                </div>
              </div>

              {/* Compact Interactive Realization Chart */}
              <div className="h-[196px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  {realizationChartMode === 'weekday' ? (
                    <BarChart
                      data={dataset.weekdays}
                      margin={{ top: 6, right: 4, left: -16, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke={chartGrid} vertical={false} />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 11, fill: chartAxis }}
                        axisLine={{ stroke: chartGrid }}
                        tickLine={false}
                      />
                      <YAxis
                        tick={{ fontSize: 10, fill: chartAxis }}
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={(v) =>
                          v >= 1000 ? `${(v / 1000).toFixed(0)}k` : `${v}`
                        }
                      />
                      <Tooltip
                        cursor={{
                          fill: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(18,20,23,0.04)',
                        }}
                        content={({ active, payload }) => {
                          if (!active || !payload?.length) return null;
                          const row = payload[0].payload as (typeof dataset.weekdays)[number];
                          return (
                            <ChartTooltipCard
                              title={`${row.label} (среднее за сутки)`}
                              subtitle={`Дней в выборке: ${row.daysCount}`}
                              rows={[
                                {
                                  label: 'Реализация',
                                  value: `${formatSpacedInt(row.avgSoldM3)} м³`,
                                  color: lemonFill,
                                },
                                {
                                  label: 'Машин в сутки',
                                  value: `${formatSpacedInt(row.avgVehicles)}`,
                                },
                                ...(row.compAvgSoldM3 !== null
                                  ? [
                                      {
                                        label: 'Пред. период',
                                        value: `${formatSpacedInt(row.compAvgSoldM3)} м³`,
                                        color: compareStroke,
                                        highlight: 'muted' as const,
                                      },
                                    ]
                                  : []),
                              ]}
                            />
                          );
                        }}
                      />
                      {hasComparison && (
                        <Bar
                          dataKey="compAvgSoldM3"
                          name="Пред. период"
                          fill={isDark ? '#3A414B' : '#CBD5E1'}
                          radius={[3, 3, 0, 0]}
                          maxBarSize={18}
                        />
                      )}
                      <Bar
                        dataKey="avgSoldM3"
                        name="Реализация"
                        fill={lemonFill}
                        radius={[5, 5, 0, 0]}
                        maxBarSize={24}
                      />
                    </BarChart>
                  ) : (
                    <ComposedChart
                      data={dataset.points}
                      margin={{ top: 6, right: 4, left: -16, bottom: 0 }}
                    >
                      <defs>
                        <linearGradient id="cockpitSoldGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor={lemonFill} stopOpacity={0.34} />
                          <stop offset="95%" stopColor={lemonFill} stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke={chartGrid} vertical={false} />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 10, fill: chartAxis }}
                        axisLine={{ stroke: chartGrid }}
                        tickLine={false}
                        minTickGap={16}
                      />
                      <YAxis
                        tick={{ fontSize: 10, fill: chartAxis }}
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={(v) =>
                          v >= 1000 ? `${(v / 1000).toFixed(0)}k` : `${v}`
                        }
                      />
                      <Tooltip
                        cursor={{
                          fill: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(18,20,23,0.04)',
                        }}
                        content={({ active, payload }) => {
                          if (!active || !payload?.length) return null;
                          const pt = payload[0].payload as AnalyticsPoint;
                          return (
                            <ChartTooltipCard
                              title={pt.fullLabel}
                              subtitle={pt.compLabel ? `Сравнение: ${pt.compLabel}` : null}
                              rows={[
                                {
                                  label: 'Реализация',
                                  value: `${formatSpacedInt(pt.soldM3)} м³`,
                                  color: lemonFill,
                                },
                                {
                                  label: 'Машины',
                                  value: `${formatSpacedInt(pt.vehicles)} (чек ${formatRuNum(pt.avgFillM3, 1)})`,
                                },
                                {
                                  label: 'Расбаланс',
                                  value: `${formatRuNum(pt.imbalancePct, 1)}% (${formatSignedNum(pt.imbalanceM3, 0)} м³)`,
                                  highlight: pt.imbalanceSignal === 'green' ? 'good' : 'bad',
                                },
                                ...(hasComparison && pt.compSoldM3 !== null
                                  ? [
                                      {
                                        label: 'Пред. период',
                                        value: `${formatSpacedInt(pt.compSoldM3)} м³`,
                                        color: compareStroke,
                                        highlight: 'muted' as const,
                                      },
                                    ]
                                  : []),
                              ]}
                            />
                          );
                        }}
                      />
                      <ReferenceLine
                        y={avgBucketSoldM3}
                        stroke={chartAxis}
                        strokeDasharray="3 3"
                        strokeOpacity={0.5}
                      />
                      {realizationChartMode === 'bar' ? (
                        <Bar
                          dataKey="soldM3"
                          name="Реализация"
                          fill={lemonFill}
                          radius={[5, 5, 0, 0]}
                          maxBarSize={26}
                        />
                      ) : (
                        <Area
                          type="monotone"
                          dataKey="soldM3"
                          name="Реализация"
                          stroke={lemonFill}
                          strokeWidth={2}
                          fill="url(#cockpitSoldGrad)"
                          dot={false}
                        />
                      )}
                      {dataset.points.length >= 4 && realizationChartMode === 'bar' && (
                        <Line
                          type="monotone"
                          dataKey="soldTrendM3"
                          name="Тренд"
                          stroke={trendStroke}
                          strokeWidth={1.75}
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
                          strokeWidth={1.4}
                          strokeDasharray="4 4"
                          dot={false}
                          connectNulls
                        />
                      )}
                    </ComposedChart>
                  )}
                </ResponsiveContainer>
              </div>

              {/* Payment Mix Breakdown */}
              <div className="pt-2.5 border-t border-[#1E293B]/[0.06] dark:border-white/[0.07] space-y-2">
                <div className="h-2.5 w-full rounded-full overflow-hidden flex bg-[#1E293B]/[0.07] dark:bg-white/[0.08]">
                  {dataset.payments.map((p) =>
                    p.sharePct > 0.2 ? (
                      <div
                        key={p.key}
                        style={{
                          width: `${p.sharePct}%`,
                          backgroundColor: isDark ? p.colorDark : p.colorLight,
                        }}
                        title={`${p.label}: ${formatSpacedInt(p.soldM3)} м³ (${formatRuNum(p.sharePct, 1)}%)`}
                      />
                    ) : null
                  )}
                </div>

                <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px]">
                  {dataset.payments.map((p) => (
                    <div key={p.key} className="flex items-center justify-between gap-1.5">
                      <span className="inline-flex items-center gap-1.5 min-w-0">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: isDark ? p.colorDark : p.colorLight }}
                          aria-hidden="true"
                        />
                        <span className="text-[#5B6470] dark:text-[#A7B0BA] truncate">
                          {p.label}
                        </span>
                      </span>
                      <span className="font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7] shrink-0">
                        {formatSpacedInt(p.soldM3)}{' '}
                        <span className="font-normal text-[#5B6470] dark:text-[#A7B0BA]">
                          ({Math.round(p.sharePct)}%)
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Day / Night Split */}
              <div className="pt-2 border-t border-[#1E293B]/[0.06] dark:border-white/[0.07] space-y-1.5">
                <div className="h-2 w-full rounded-full overflow-hidden flex bg-[#1E293B]/[0.07] dark:bg-white/[0.08]">
                  <div
                    style={{ width: `${daySharePct}%`, backgroundColor: lemonFill }}
                    title={`День: ${formatSpacedInt(dataset.current.daySoldM3)} м³`}
                  />
                  <div
                    style={{
                      width: `${nightSharePct}%`,
                      backgroundColor: isDark ? '#525B68' : '#3A414B',
                    }}
                    title={`Ночь: ${formatSpacedInt(dataset.current.nightSoldM3)} м³`}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                  <span>
                    День{' '}
                    <strong className="text-[#121417] dark:text-[#F3F5F7]">
                      {Math.round(daySharePct)}%
                    </strong>{' '}
                    ({formatSpacedInt(dataset.current.daySoldM3)} м³)
                  </span>
                  <span>
                    Ночь{' '}
                    <strong className="text-[#121417] dark:text-[#F3F5F7]">
                      {Math.round(nightSharePct)}%
                    </strong>{' '}
                    ({formatSpacedInt(dataset.current.nightSoldM3)} м³)
                  </span>
                </div>
              </div>
            </section>
          </div>

          {/* COMPACT FOOTER TOGGLE BAR: Keeps Primary View Strictly 1-Screen, Expands Shift Table & Full Signals on Click */}
          <div ref={detailsSectionRef} className="space-y-3.5">
            <div className="glass-card rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-3 text-[#5B6470] dark:text-[#A7B0BA]">
                <span>
                  Смен в периоде:{' '}
                  <strong className="font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                    {periodShifts.length}
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  С отклонениями:{' '}
                  <strong
                    className={`font-mono tabular-nums ${
                      issueShiftsCount > 0
                        ? 'text-[#DC2626] dark:text-[#F87171]'
                        : 'text-[#2E8B3C] dark:text-[#46B958]'
                    }`}
                  >
                    {issueShiftsCount}
                  </strong>
                </span>
                <span aria-hidden="true" className="hidden sm:inline">
                  ·
                </span>
                <span className="hidden sm:inline">
                  Сигналов диагностики:{' '}
                  <strong className="font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                    {diagnostics.issues.length + diagnostics.improvements.length}
                  </strong>
                </span>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                {onOpenJournal && (
                  <button
                    type="button"
                    onClick={onOpenJournal}
                    className="text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] whitespace-nowrap"
                  >
                    Открыть журнал
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDetailsOpen((v) => !v)}
                  aria-expanded={detailsOpen}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#121417] dark:text-[#E6C800] hover:underline whitespace-nowrap"
                >
                  <span>{detailsOpen ? 'Скрыть смены и разбор' : 'Смены и подробный разбор'}</span>
                  {detailsOpen ? (
                    <ChevronUp className="w-4 h-4" />
                  ) : (
                    <ChevronDown className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            {detailsOpen && (
              <div className="space-y-3.5">
                {/* Full Diagnostic Signals (Attention vs Positive) */}
                {(diagnostics.issues.length > 0 || diagnostics.improvements.length > 0) && (
                  <section className="glass-card rounded-2xl p-4 grid grid-cols-1 md:grid-cols-2 gap-5">
                    <div className="space-y-2">
                      <div className="text-[11px] font-semibold text-[#B91C1C] dark:text-[#F87171]">
                        Требует внимания
                      </div>
                      {diagnostics.issues.length === 0 ? (
                        <div className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                          Критических отклонений за выбранный период не обнаружено.
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          {diagnostics.issues.map((item) => (
                            <div key={item.id} className="flex items-start justify-between gap-2 text-xs">
                              <div className="flex items-start gap-2 min-w-0">
                                <AlertTriangle
                                  className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                                    item.severity === 'issue'
                                      ? 'text-[#DC2626] dark:text-[#F87171]'
                                      : 'text-[#B8860B] dark:text-[#E6C800]'
                                  }`}
                                  aria-hidden="true"
                                />
                                <div className="min-w-0">
                                  <div className="font-semibold text-[#121417] dark:text-[#F3F5F7]">
                                    {item.title}
                                  </div>
                                  <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                                    {item.detail}
                                  </div>
                                </div>
                              </div>
                              {item.targetShiftId && (
                                <button
                                  type="button"
                                  onClick={() => openShiftDebrief(item.targetShiftId)}
                                  className="text-[11px] font-semibold text-[#121417] dark:text-[#E6C800] hover:underline whitespace-nowrap shrink-0"
                                >
                                  Смена →
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="space-y-2 md:border-l md:border-[#1E293B]/[0.06] md:dark:border-white/[0.07] md:pl-5">
                      <div className="text-[11px] font-semibold text-[#2E8B3C] dark:text-[#46B958]">
                        Улучшения и стабильные показатели
                      </div>
                      <div className="space-y-1.5">
                        {diagnostics.improvements.map((item) => (
                          <div key={item.id} className="flex items-start gap-2 text-xs">
                            <CheckCircle2
                              className="w-3.5 h-3.5 text-[#2E8B3C] dark:text-[#46B958] shrink-0 mt-0.5"
                              aria-hidden="true"
                            />
                            <div className="min-w-0">
                              <div className="font-semibold text-[#121417] dark:text-[#F3F5F7]">
                                {item.title}
                              </div>
                              <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                                {item.detail}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </section>
                )}

                {/* Clickable Period Shifts Table (Denser Glass for high table legibility) */}
                <section className="glass-card-dense rounded-2xl overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-[#1E293B]/[0.06] dark:border-white/[0.07] flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                      Смены за период (клик по строке — подробный разбор смены)
                    </div>
                    <div className="inline-flex items-center gap-0.5 p-0.5 glass-segmented rounded-lg">
                      <button
                        type="button"
                        onClick={() => setShiftsTableFilter('all')}
                        className={`px-2.5 py-0.5 text-[11px] font-medium rounded-md transition-all duration-150 whitespace-nowrap ${
                          shiftsTableFilter === 'all'
                            ? 'glass-tab-active font-semibold'
                            : 'text-[#5B6470] dark:text-[#A7B0BA]'
                        }`}
                      >
                        Все ({periodShifts.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setShiftsTableFilter('issues')}
                        className={`px-2.5 py-0.5 text-[11px] font-medium rounded-md transition-all duration-150 whitespace-nowrap ${
                          shiftsTableFilter === 'issues'
                            ? 'glass-tab-active font-semibold'
                            : 'text-[#5B6470] dark:text-[#A7B0BA]'
                        }`}
                      >
                        С отклонениями ({issueShiftsCount})
                      </button>
                    </div>
                  </div>

                  {visiblePeriodShifts.length === 0 ? (
                    <div className="px-4 py-6 text-center text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                      Смен с отклонениями за выбранный период нет.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-[#1E293B]/[0.06] dark:border-white/[0.07] text-[11px] text-[#5B6470] dark:text-[#A7B0BA] bg-white/40 dark:bg-white/[0.02]">
                            <th className="text-left font-medium px-3 py-2">Дата / Смена</th>
                            <th className="text-left font-medium px-3 py-2">Машинист</th>
                            <th className="text-right font-medium px-3 py-2">Реал., м³</th>
                            <th className="text-right font-medium px-3 py-2">УЗГ, м³</th>
                            <th className="text-right font-medium px-3 py-2">Расбаланс</th>
                            <th className="text-right font-medium px-3 py-2">УРЭ</th>
                            <th className="text-right font-medium px-3 py-2">КУ 1/2/3, ч</th>
                            <th className="text-right font-medium px-3 py-2">Статус</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#1E293B]/[0.05] dark:divide-white/[0.06]">
                          {visiblePeriodShifts.map((s) => {
                            const hasIssue = s.imbalanceSignal === 'red' || s.warnings.length > 0;
                            return (
                              <tr
                                key={s.id}
                                onClick={() => openShiftDebrief(s.id)}
                                className="cursor-pointer hover:bg-white/75 dark:hover:bg-white/[0.05] transition-colors"
                              >
                                <td className="px-3 py-2 font-mono tabular-nums font-medium text-[#121417] dark:text-[#F3F5F7] whitespace-nowrap">
                                  {s.dateRu} · {s.shiftLabel}
                                </td>
                                <td className="px-3 py-2 text-[#5B6470] dark:text-[#A7B0BA] truncate max-w-[140px]">
                                  {s.entry.machinist.trim() || '—'}
                                </td>
                                <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7]">
                                  {formatSpacedInt(s.soldTotalM3)}
                                </td>
                                <td className="px-3 py-2 text-right font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                                  {formatSpacedInt(s.gasInShiftM3)}
                                </td>
                                <td
                                  className={`px-3 py-2 text-right font-mono tabular-nums font-semibold ${
                                    s.imbalanceSignal === 'green'
                                      ? 'text-[#2E8B3C] dark:text-[#46B958]'
                                      : 'text-[#DC2626] dark:text-[#F87171]'
                                  }`}
                                >
                                  {formatRuNum(s.imbalancePct * 100, 1)}% ({formatSignedNum(s.imbalanceM3, 0)})
                                </td>
                                <td className="px-3 py-2 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                                  {s.ureKwhPerM3 > 0 ? formatRuNum(s.ureKwhPerM3, 3) : '—'}
                                </td>
                                <td className="px-3 py-2 text-right font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA] whitespace-nowrap">
                                  {formatRuNum((s.ku1DeltaMin ?? 0) / 60, 1)} /{' '}
                                  {formatRuNum((s.ku2DeltaMin ?? 0) / 60, 1)} /{' '}
                                  {formatRuNum((s.ku3DeltaMin ?? 0) / 60, 1)}
                                </td>
                                <td className="px-3 py-2 text-right whitespace-nowrap">
                                  <span
                                    className={`text-[11px] font-semibold ${
                                      hasIssue
                                        ? 'text-[#DC2626] dark:text-[#F87171]'
                                        : 'text-[#2E8B3C] dark:text-[#46B958]'
                                    }`}
                                  >
                                    {hasIssue ? 'Отклонение' : 'Норма'}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>

                {/* Shifts & Personnel KPI Leaderboard */}
                {(personnelLeaderboard.machinists.length > 0 || personnelLeaderboard.fillers.length > 0) && (
                  <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                    {/* Machinists KPI */}
                    <section className="glass-card-dense rounded-2xl overflow-hidden">
                      <div className="px-4 py-3 border-b border-[#1E293B]/[0.06] dark:border-white/[0.07] flex items-center justify-between gap-2">
                        <div>
                          <h3 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                            Рейтинг машинистов за период
                          </h3>
                          <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                            Энергоэффективность (УРЭ), равномерность ротации КУ 1–3 и простои
                          </p>
                        </div>
                        <span className="text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                          {personnelLeaderboard.machinists.length} сотр.
                        </span>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="border-b border-[#1E293B]/[0.06] dark:border-white/[0.07] text-[11px] text-[#5B6470] dark:text-[#A7B0BA] bg-white/40 dark:bg-white/[0.02]">
                              <th className="text-left font-medium px-3 py-2">Машинист</th>
                              <th className="text-right font-medium px-2.5 py-2">Смен</th>
                              <th className="text-right font-medium px-2.5 py-2">Ср. УРЭ</th>
                              <th className="text-right font-medium px-2.5 py-2">Разброс КУ</th>
                              <th className="text-right font-medium px-3 py-2">Простои</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#1E293B]/[0.05] dark:divide-white/[0.06]">
                            {personnelLeaderboard.machinists.map((m) => {
                              const isBestUre =
                                personnelLeaderboard.bestUre !== null &&
                                m.avgUre > 0 &&
                                Math.abs(m.avgUre - personnelLeaderboard.bestUre) < 0.001;
                              return (
                                <tr
                                  key={m.name}
                                  className="hover:bg-white/60 dark:hover:bg-white/[0.04] transition-colors"
                                >
                                  <td className="px-3 py-2 font-medium text-[#121417] dark:text-[#F3F5F7] truncate max-w-[160px]">
                                    {m.name}
                                  </td>
                                  <td className="px-2.5 py-2 text-right font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                                    {m.shiftsCount}
                                  </td>
                                  <td
                                    className={`px-2.5 py-2 text-right font-mono tabular-nums font-semibold ${
                                      isBestUre
                                        ? 'text-[#2E8B3C] dark:text-[#46B958]'
                                        : 'text-[#121417] dark:text-[#F3F5F7]'
                                    }`}
                                  >
                                    {m.avgUre > 0 ? formatRuNum(m.avgUre, 3) : '—'}
                                  </td>
                                  <td
                                    className={`px-2.5 py-2 text-right font-mono tabular-nums ${
                                      m.kuSpreadPct > 35
                                        ? 'text-[#B45309] dark:text-[#FBBF24] font-medium'
                                        : 'text-[#5B6470] dark:text-[#A7B0BA]'
                                    }`}
                                  >
                                    {formatRuNum(m.kuSpreadPct, 0)}%
                                  </td>
                                  <td
                                    className={`px-3 py-2 text-right font-mono tabular-nums ${
                                      m.downtimesCount > 0
                                        ? 'text-[#DC2626] dark:text-[#F87171] font-semibold'
                                        : 'text-[#5B6470] dark:text-[#A7B0BA]'
                                    }`}
                                  >
                                    {m.downtimesCount}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </section>

                    {/* Fillers KPI */}
                    <section className="glass-card-dense rounded-2xl overflow-hidden">
                      <div className="px-4 py-3 border-b border-[#1E293B]/[0.06] dark:border-white/[0.07] flex items-center justify-between gap-2">
                        <div>
                          <h3 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                            Рейтинг наполнителей за период
                          </h3>
                          <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                            Отпуск газа (м³), поток автомобилей, средний чек заправки и доля наличных
                          </p>
                        </div>
                        <span className="text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                          {personnelLeaderboard.fillers.length} сотр.
                        </span>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="border-b border-[#1E293B]/[0.06] dark:border-white/[0.07] text-[11px] text-[#5B6470] dark:text-[#A7B0BA] bg-white/40 dark:bg-white/[0.02]">
                              <th className="text-left font-medium px-3 py-2">Наполнитель</th>
                              <th className="text-right font-medium px-2.5 py-2">Смен</th>
                              <th className="text-right font-medium px-2.5 py-2">Отпуск, м³</th>
                              <th className="text-right font-medium px-2.5 py-2">Авто</th>
                              <th className="text-right font-medium px-2.5 py-2">Ср. м³/авто</th>
                              <th className="text-right font-medium px-3 py-2">Нал. %</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#1E293B]/[0.05] dark:divide-white/[0.06]">
                            {personnelLeaderboard.fillers.map((f) => (
                              <tr
                                key={f.name}
                                className="hover:bg-white/60 dark:hover:bg-white/[0.04] transition-colors"
                              >
                                <td className="px-3 py-2 font-medium text-[#121417] dark:text-[#F3F5F7] truncate max-w-[160px]">
                                  {f.name}
                                </td>
                                <td className="px-2.5 py-2 text-right font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                                  {f.shiftsCount}
                                </td>
                                <td className="px-2.5 py-2 text-right font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7]">
                                  {formatSpacedInt(f.totalSoldM3)}
                                </td>
                                <td className="px-2.5 py-2 text-right font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                                  {formatSpacedInt(f.totalVehicles)}
                                </td>
                                <td className="px-2.5 py-2 text-right font-mono tabular-nums text-[#2E8B3C] dark:text-[#46B958] font-medium">
                                  {f.avgFillM3 > 0 ? formatRuNum(f.avgFillM3, 1) : '—'}
                                </td>
                                <td className="px-3 py-2 text-right font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                                  {formatRuNum(f.cashSharePct, 0)}%
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </section>
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
