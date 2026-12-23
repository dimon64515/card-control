import React, { useMemo } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ComputedDailyRow, ComputedEquipmentRow } from '../types';
import {
  formatDurationHMS,
  formatMonthLabelRu,
  formatRuNum,
  formatRuPercent,
} from '../formulaEngine';
import { useTheme } from '../../../lib/theme';

interface EquipmentAnalyticsViewProps {
  computedRows: ComputedEquipmentRow[];
  selectedMonth: string;
  availableMonths: string[];
  onSelectMonth: (month: string) => void;
}

export const EquipmentAnalyticsView: React.FC<EquipmentAnalyticsViewProps> = ({
  computedRows,
  selectedMonth,
  availableMonths,
  onSelectMonth,
}) => {
  const { isDark } = useTheme();
  const chartGrid = isDark ? '#2B313A' : '#E2E6EB';
  const chartAxis = isDark ? '#A7B0BA' : '#5B6470';
  const tooltipStyle = {
    fontSize: '12px',
    borderRadius: '8px',
    borderColor: isDark ? '#3A414B' : '#D4DAE1',
    backgroundColor: isDark ? '#23282F' : '#FFFFFF',
    color: isDark ? '#F3F5F7' : '#121417',
  };
  const legendStyle = { fontSize: '11px', color: isDark ? '#A7B0BA' : '#5B6470' };

  const effectiveMonth =
    selectedMonth === 'ALL' && availableMonths.length > 0
      ? availableMonths[availableMonths.length - 1]
      : selectedMonth;

  const dailyRows = useMemo(() => {
    return computedRows.filter(
      (r): r is ComputedDailyRow =>
        r.rowType === 'daily' &&
        (effectiveMonth === 'ALL' || r.monthKey === effectiveMonth)
    );
  }, [computedRows, effectiveMonth]);

  const activeDailyRows = useMemo(
    () =>
      dailyRows.filter(
        (d) => d.soldDailyM3 > 0 || d.gasInDailyM3 > 0 || d.elecDailyKwh > 0 || d.dailyKuSumMin > 0
      ),
    [dailyRows]
  );

  // Latest populated сутки row represents monthly cumulative totals
  const latestDay = activeDailyRows[activeDailyRows.length - 1] || dailyRows[dailyRows.length - 1];

  const chartData = useMemo(
    () =>
      activeDailyRows.map((d) => ({
        date: d.dateRu.slice(0, 5),
        fullDate: d.dateRu,
        soldDaily: Math.round(d.soldDailyM3),
        gasInDaily: Math.round(d.gasInDailyM3),
        elecDaily: Math.round(d.elecDailyKwh),
        ure: d.soldDailyM3 > 0 ? Number((d.elecDailyKwh / d.soldDailyM3).toFixed(3)) : 0,
        imbalancePct:
          d.soldDailyM3 > 0
            ? Number((((d.gasInDailyM3 - d.soldDailyM3) / d.soldDailyM3) * 100).toFixed(1))
            : 0,
        ku1H: Number((d.ku1DailyMin / 60).toFixed(2)),
        ku2H: Number((d.ku2DailyMin / 60).toFixed(2)),
        ku3H: Number((d.ku3DailyMin / 60).toFixed(2)),
        vehicles: d.vehiclesDaily,
      })),
    [activeDailyRows]
  );

  const kuTotals = useMemo(() => {
    let ku1 = 0;
    let ku2 = 0;
    let ku3 = 0;
    for (const d of activeDailyRows) {
      ku1 += d.ku1DailyMin;
      ku2 += d.ku2DailyMin;
      ku3 += d.ku3DailyMin;
    }
    return { ku1, ku2, ku3, total: ku1 + ku2 + ku3 };
  }, [activeDailyRows]);

  return (
    <div className="space-y-4">
      {/* Month selector bar */}
      <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
            Производственная сводка за {effectiveMonth === 'ALL' ? 'весь период' : formatMonthLabelRu(effectiveMonth)}
          </h2>
          <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
            Накопительные показатели АГНКС и суточная динамика работы компрессорных установок
          </p>
        </div>

        <select
          aria-label="Выбор месяца аналитики"
          value={effectiveMonth}
          onChange={(e) => onSelectMonth(e.target.value)}
          className="px-3 py-1.5 text-xs font-semibold text-[#121417] dark:text-[#F3F5F7] bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md"
        >
          {availableMonths.map((m) => (
            <option key={m} value={m}>
              {formatMonthLabelRu(m)}
            </option>
          ))}
        </select>
      </div>

      {!latestDay || activeDailyRows.length === 0 ? (
        <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-10 text-center space-y-1.5">
          <p className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
            За выбранный месяц пока нет заполненных показаний
          </p>
          <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
            Введите показания смен в журнале или выберите другой месяц (например, Октябрь 2026).
          </p>
        </div>
      ) : (
        <>
          {/* 4-column KPI strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4 space-y-1">
              <div className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">Реализовано с начала месяца</div>
              <div className="text-xl font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                {formatRuNum(latestDay.soldTotalMonthM3, 1)} м³
              </div>
              <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] font-mono tabular-nums">
                Поступило УЗГ: {Math.round(latestDay.gasInMonthM3).toLocaleString('ru-RU')} м³ · Авто: {latestDay.vehiclesMonth.toLocaleString('ru-RU')}
              </div>
            </div>

            <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4 space-y-1">
              <div className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">Расход электроэнергии (мес.)</div>
              <div className="text-xl font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                {formatRuNum(latestDay.elecMonthKwh, 1)} кВт·ч
              </div>
              <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] font-mono tabular-nums">
                Наработка СКУ 1–3: {formatDurationHMS(latestDay.kuMonthCumMin)}
              </div>
            </div>

            <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4 space-y-1">
              <div className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">Средний УРЭ и производительность</div>
              <div className="text-xl font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                {formatRuNum(latestDay.ureKwhPerM3, 3)} кВт·ч/м³
              </div>
              <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] font-mono tabular-nums">
                Производительность станции: {latestDay.productivityM3PerH} м³/ч
              </div>
            </div>

            <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4 space-y-1">
              <div className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">Итоговый расбаланс (мес.)</div>
              <div className="flex items-baseline gap-2">
                <span className="text-xl font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                  {Math.round(latestDay.imbalanceM3).toLocaleString('ru-RU')} м³
                </span>
                <span
                  className={`text-sm font-mono font-semibold tabular-nums ${
                    latestDay.imbalanceSignal === 'green'
                      ? 'text-[#2E8B3C] dark:text-[#46B958]'
                      : 'text-[#DC2626] dark:text-[#F87171]'
                  }`}
                >
                  {formatRuPercent(latestDay.imbalancePct)}
                </span>
              </div>
              <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                На дату {latestDay.dateRu} ({activeDailyRows.length} сут. в выборке)
              </div>
            </div>
          </div>

          {/* Charts Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Gas Sold vs Gas Received per day */}
            <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4 space-y-3">
              <div>
                <h3 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                  Суточная реализация и поступление газа по УЗГ, м³
                </h3>
                <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                  Сравнение отпущенного газа по кассе и входного расхода за каждые сутки
                </p>
              </div>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={chartGrid} />
                    <XAxis dataKey="date" tick={{ fontSize: 11, fill: chartAxis }} />
                    <YAxis tick={{ fontSize: 11, fill: chartAxis }} />
                    <Tooltip contentStyle={tooltipStyle} />
                    <Legend wrapperStyle={legendStyle} />
                    <Bar
                      dataKey="soldDaily"
                      name="Реализовано, м³"
                      fill="#E6C800"
                      radius={[3, 3, 0, 0]}
                    />
                    <Bar
                      dataKey="gasInDaily"
                      name="Поступило УЗГ, м³"
                      fill={isDark ? '#46B958' : '#2E8B3C'}
                      radius={[3, 3, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* URE & Imbalance % trend */}
            <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4 space-y-3">
              <div>
                <h3 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                  Удельный расход электроэнергии (УРЭ) и расбаланс (%) по суткам
                </h3>
                <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                  Контроль энергоэффективности (кВт·ч/м³) и стабильности расбаланса
                </p>
              </div>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={chartData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={chartGrid} />
                    <XAxis dataKey="date" tick={{ fontSize: 11, fill: chartAxis }} />
                    <YAxis yAxisId="left" tick={{ fontSize: 11, fill: chartAxis }} domain={['auto', 'auto']} />
                    <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11, fill: chartAxis }} />
                    <Tooltip contentStyle={tooltipStyle} />
                    <Legend wrapperStyle={legendStyle} />
                    <Line
                      yAxisId="left"
                      type="monotone"
                      dataKey="ure"
                      name="УРЭ, кВт·ч/м³"
                      stroke={isDark ? '#E6C800' : '#9A7B00'}
                      strokeWidth={2}
                      dot={{ r: 3 }}
                    />
                    <Line
                      yAxisId="right"
                      type="monotone"
                      dataKey="imbalancePct"
                      name="Расбаланс, %"
                      stroke={isDark ? '#F87171' : '#DC2626'}
                      strokeWidth={2}
                      dot={{ r: 3 }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Compressor KU-1 / KU-2 / KU-3 Load */}
            <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4 space-y-3 lg:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                    Распределение наработки компрессоров КУ-1, КУ-2, КУ-3 по суткам (часы)
                  </h3>
                  <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                    Суммарная загрузка за показанные сутки: КУ-1 {formatDurationHMS(kuTotals.ku1)} · КУ-2{' '}
                    {formatDurationHMS(kuTotals.ku2)} · КУ-3 {formatDurationHMS(kuTotals.ku3)}
                  </p>
                </div>
              </div>
              <div className="h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={chartGrid} />
                    <XAxis dataKey="date" tick={{ fontSize: 11, fill: chartAxis }} />
                    <YAxis tick={{ fontSize: 11, fill: chartAxis }} />
                    <Tooltip contentStyle={tooltipStyle} />
                    <Legend wrapperStyle={legendStyle} />
                    <Bar dataKey="ku1H" stackId="ku" name="СКУ 1, ч" fill={isDark ? '#7B8591' : '#3A414B'} />
                    <Bar dataKey="ku2H" stackId="ku" name="СКУ 2, ч" fill={isDark ? '#46B958' : '#2E8B3C'} />
                    <Bar
                      dataKey="ku3H"
                      stackId="ku"
                      name="СКУ 3, ч"
                      fill="#E6C800"
                      radius={[3, 3, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
