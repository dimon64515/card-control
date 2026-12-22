import { useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, Upload } from 'lucide-react';
import { ActiveView, AuditAnalysis, InspectorTarget, TimesheetState } from '../types/audit';
import {
  formatDecimal,
  formatDurationSec,
  formatInt,
  formatMoney,
  formatMoneyCompact,
  formatPct,
  formatShortDateTimeFromUtcMs,
} from '../lib/formatters';
import { RiskLevelText } from './StatusText';

interface OverviewViewProps {
  analysis: AuditAnalysis;
  timesheet: TimesheetState | null;
  onNavigate: (view: ActiveView) => void;
  onInspect: (target: InspectorTarget) => void;
  onQuickUploadXlsm: () => void;
}

export function OverviewView({
  analysis,
  timesheet,
  onNavigate,
  onInspect,
  onQuickUploadXlsm,
}: OverviewViewProps) {
  const [chartMode, setChartMode] = useState<'daily' | 'hourly'>('daily');
  const { kpis, cards, fillers, rapidRepeatPairs, dailySeries, hourlySeries } = analysis;

  const topRiskCards = cards
    .filter((c) => c.status !== 'whitelist' && (c.riskLevel === 'high' || c.riskLevel === 'medium'))
    .slice(0, 8);

  const topRapidPairs = rapidRepeatPairs.slice(0, 8);
  const effectiveDiscount = kpis.reportedTotalDiscount ?? kpis.totalDiscount;

  return (
    <div className="space-y-6">
      {/* Contextual prompt when XLSM timesheet is not loaded yet or has 0% match */}
      {(!timesheet || kpis.matchedReceiptsPct === 0) && (
        <div className="bg-white border border-[#E2E8F0] rounded-lg px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-[#0F172A]">
              {!timesheet
                ? 'Загрузите файл табеля XLSM («Журнал показателей») для привязки чеков к наполнителям'
                : 'Даты загруженного табеля XLSM не пересекаются с периодом текущего отчёта Shelf'}
            </h2>
            <p className="text-xs text-[#64748B]">
              Анализ повторов карт, интервалов и наличных чеков уже работает по всем {formatInt(kpis.totalReceipts)} чекам.
              {!timesheet
                ? ' После загрузки .xlsm система автоматически распределит смены (день 08:00–19:59, ночь 20:00–07:59, 00:00–08:00) по фамилиям наполнителей и машинистов.'
                : ` В табеле: ${timesheet.dateRangeStart ?? '—'} — ${timesheet.dateRangeEnd ?? '—'}. Загрузите актуальный .xlsm или отредактируйте смены.`}
            </p>
          </div>
          <button
            type="button"
            onClick={onQuickUploadXlsm}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0F172A] rounded-lg hover:bg-[#1E293B] transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            Загрузить табель XLSM
          </button>
        </div>
      )}

      {/* Primary KPI Strip (single elevation surface, hairline dividers, zero nested cards) */}
      <section className="bg-white border border-[#E2E8F0] rounded-lg grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-[#E2E8F0]">
        <div className="p-5">
          <p className="text-xs text-[#64748B]">Дисконтных чеков</p>
          <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-[#0F172A]">
            {formatInt(kpis.totalReceipts)}
          </p>
          <p className="mt-1.5 text-xs text-[#64748B] tabular-nums">
            Уник. карт: {formatInt(kpis.uniqueCardsCount)}
            {kpis.whitelistedCardsCount > 0 && ` · Белый список: ${kpis.whitelistedCardsCount}`}
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs text-[#64748B]">Предоставлено скидок</p>
          <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-[#0F172A]">
            {formatMoneyCompact(effectiveDiscount)}
          </p>
          <p className="mt-1.5 text-xs text-[#64748B] tabular-nums">
            Оборот: {formatMoneyCompact(kpis.totalAmount)}
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs text-[#64748B]">Карт в зоне риска</p>
          <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-[#DC2626]">
            {formatInt(kpis.flaggedCardsCount)}
          </p>
          <p className="mt-1.5 text-xs text-[#64748B] tabular-nums">
            Высокий риск: {formatInt(kpis.highRiskCardsCount)} · Чеков: {formatInt(kpis.flaggedReceiptsCount)}
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs text-[#64748B]">Быстрых повторов</p>
          <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-[#D97706]">
            {formatInt(kpis.rapidRepeatEventsCount)}
          </p>
          <p className="mt-1.5 text-xs text-[#64748B] tabular-nums">
            Скидка в зоне риска: {formatMoneyCompact(kpis.riskDiscountSum)}
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs text-[#64748B]">Наличные со сдачей ~5%</p>
          <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-[#0F172A]">
            {formatInt(kpis.cashExactDiscountCount)}
          </p>
          <p className="mt-1.5 text-xs text-[#64748B] tabular-nums">
            Привязка к табелю: {formatPct(kpis.matchedReceiptsPct, 0)}
          </p>
        </div>
      </section>

      {/* Activity Chart: Day/Night by Date OR Hourly Distribution */}
      <section className="bg-white border border-[#E2E8F0] rounded-lg p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
          <div>
            <h2 className="text-base font-semibold text-[#0F172A]">
              Динамика проведений дисконтных карт
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              {chartMode === 'daily'
                ? 'Распределение чеков по дням с разбивкой на дневную (08:00–19:59) и ночную (20:00–07:59) смены'
                : 'Почасовая активность (00:00–23:59) и доля операций с признаками риска'}
            </p>
          </div>
          <div className="inline-flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setChartMode('daily')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                chartMode === 'daily'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              По дням и сменам
            </button>
            <button
              type="button"
              onClick={() => setChartMode('hourly')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                chartMode === 'hourly'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              По часам суток
            </button>
          </div>
        </div>

        <div className="flex items-center gap-5 text-xs text-[#64748B] mb-3">
          {chartMode === 'daily' ? (
            <>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#0F172A]" />
                Дневная смена
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#94A3B8]" />
                Ночная смена
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#DC2626]" />
                С признаками риска
              </span>
            </>
          ) : (
            <>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#0F172A]" />
                Всего чеков
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#CA8A04]" />
                Наличные со сдачей 5%
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#DC2626]" />
                С признаками риска
              </span>
            </>
          )}
        </div>

        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            {chartMode === 'daily' ? (
              <BarChart data={dailySeries} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                <XAxis
                  dataKey="dateLabel"
                  tick={{ fontSize: 12, fill: '#64748B', fontFamily: 'JetBrains Mono' }}
                  axisLine={{ stroke: '#E2E8F0' }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 12, fill: '#64748B', fontFamily: 'JetBrains Mono' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    border: '1px solid #E2E8F0',
                    borderRadius: '8px',
                    fontSize: '12px',
                    fontFamily: 'Manrope',
                  }}
                />
                <Bar dataKey="dayCount" name="Дневная смена" fill="#0F172A" radius={[3, 3, 0, 0]} maxBarSize={28} />
                <Bar dataKey="nightCount" name="Ночная смена" fill="#94A3B8" radius={[3, 3, 0, 0]} maxBarSize={28} />
                <Bar dataKey="flaggedCount" name="С признаками риска" fill="#DC2626" radius={[3, 3, 0, 0]} maxBarSize={28} />
              </BarChart>
            ) : (
              <BarChart data={hourlySeries} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                <XAxis
                  dataKey="hourLabel"
                  tick={{ fontSize: 11, fill: '#64748B', fontFamily: 'JetBrains Mono' }}
                  axisLine={{ stroke: '#E2E8F0' }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 12, fill: '#64748B', fontFamily: 'JetBrains Mono' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    border: '1px solid #E2E8F0',
                    borderRadius: '8px',
                    fontSize: '12px',
                    fontFamily: 'Manrope',
                  }}
                />
                <Bar dataKey="totalCount" name="Всего чеков" fill="#0F172A" radius={[3, 3, 0, 0]} maxBarSize={16} />
                <Bar dataKey="cashExactCount" name="Наличные 5%" fill="#CA8A04" radius={[3, 3, 0, 0]} maxBarSize={16} />
                <Bar dataKey="flaggedCount" name="С признаками риска" fill="#DC2626" radius={[3, 3, 0, 0]} maxBarSize={16} />
              </BarChart>
            )}
          </ResponsiveContainer>
        </div>
      </section>

      {/* Two-Column Operational Split: Top Risk Cards + Fastest Rapid Repeats */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <section className="xl:col-span-7 bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">Карты с наивысшим риском</h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Кликните по карте для просмотра цепочки чеков и перевода в белый список
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('cards')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F172A] hover:text-[#CA8A04] transition-colors whitespace-nowrap shrink-0"
            >
              Все карты
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {topRiskCards.length === 0 ? (
            <div className="px-5 py-10 text-center text-sm text-[#64748B]">
              По текущим порогам подозрительных карт не обнаружено.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-[#64748B]">
                    <th className="py-2.5 px-4">Дисконтная карта</th>
                    <th className="py-2.5 px-3 text-right">Чеков</th>
                    <th className="py-2.5 px-3 text-right">Макс/смена</th>
                    <th className="py-2.5 px-3 text-right">Мин. инт.</th>
                    <th className="py-2.5 px-3 text-right">Нал. 5%</th>
                    <th className="py-2.5 px-4 text-right">Статус</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] text-xs">
                  {topRiskCards.map((card) => (
                    <tr
                      key={card.cardNumber}
                      onClick={() => onInspect({ type: 'card', cardNumber: card.cardNumber })}
                      className="hover:bg-[#F8FAFC] transition-colors cursor-pointer"
                    >
                      <td className="py-2.5 px-4">
                        <div className="font-mono font-semibold text-[#0F172A] tabular-nums">
                          {card.cardNumber}
                        </div>
                        <div className="text-[11px] text-[#64748B] truncate max-w-[230px]">
                          {card.flags.slice(0, 2).map((f) => f.label).join(' · ')}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-[#0F172A]">
                        {card.totalSwipes}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#0F172A]">
                        {card.maxSwipesInShift}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#DC2626] whitespace-nowrap">
                        {formatDurationSec(card.minGapSec)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#0F172A]">
                        {card.cashExactDiscountCount}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <RiskLevelText level={card.riskLevel} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="xl:col-span-5 bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">Самые быстрые повторы</h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Последовательные сканирования одной и той же карты
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('receipts')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F172A] hover:text-[#CA8A04] transition-colors whitespace-nowrap shrink-0"
            >
              Журнал
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {topRapidPairs.length === 0 ? (
            <div className="px-5 py-10 text-center text-sm text-[#64748B]">
              Быстрых повторов в пределах заданного интервала не найдено.
            </div>
          ) : (
            <div className="divide-y divide-[#E2E8F0]">
              {topRapidPairs.map((pair) => (
                <button
                  key={pair.id}
                  type="button"
                  onClick={() => onInspect({ type: 'card', cardNumber: pair.cardNumber })}
                  className="w-full text-left px-5 py-3 hover:bg-[#F8FAFC] transition-colors flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-mono font-semibold text-[#0F172A] tabular-nums">
                        {pair.cardNumber}
                      </span>
                      <span className="text-[#CBD5E1]">·</span>
                      <span className="font-mono font-semibold text-[#DC2626] tabular-nums whitespace-nowrap">
                        +{formatDurationSec(pair.gapSec)}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#64748B] mt-0.5 truncate tabular-nums">
                      {formatShortDateTimeFromUtcMs(pair.prevReceipt.timestampMs)} →{' '}
                      {formatShortDateTimeFromUtcMs(pair.currReceipt.timestampMs)}
                      {pair.currReceipt.fillerName ? ` · ${pair.currReceipt.fillerName}` : ''}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-xs font-mono tabular-nums text-[#0F172A]">
                      {formatMoney(pair.currReceipt.amount)}
                    </div>
                    <div className="text-[11px] text-[#64748B]">
                      {pair.currReceipt.paymentTypeRaw}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Fillers Summary Preview */}
      <section className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-[#0F172A]">
              Сводка по наполнителям
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              Среднее по станции: {formatDecimal(kpis.avgReceiptsPerShift, 1)} дисконтных чеков за смену
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('fillers')}
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F172A] hover:text-[#CA8A04] transition-colors whitespace-nowrap shrink-0"
          >
            Все наполнители и смены
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-[#64748B]">
                <th className="py-2.5 px-5">Наполнитель</th>
                <th className="py-2.5 px-3 text-right">Смен (д/н)</th>
                <th className="py-2.5 px-3 text-right">Проведений</th>
                <th className="py-2.5 px-3 text-right">Уник. карт</th>
                <th className="py-2.5 px-3 text-right">Чеков/карта</th>
                <th className="py-2.5 px-3 text-right">Быстр. повторы</th>
                <th className="py-2.5 px-3 text-right">Наличные 5%</th>
                <th className="py-2.5 px-3 text-right">Сумма скидок</th>
                <th className="py-2.5 px-5 text-right">Оценка</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] text-xs">
              {fillers.map((f) => (
                <tr
                  key={f.fillerName}
                  onClick={() => onInspect({ type: 'filler', fillerName: f.fillerName })}
                  className="hover:bg-[#F8FAFC] transition-colors cursor-pointer"
                >
                  <td className="py-2.5 px-5 font-medium text-[#0F172A]">
                    <span>{f.fillerName}</span>
                    {f.deviationFromAvgPct !== null && (
                      <span className="ml-2 text-[11px] font-mono tabular-nums text-[#64748B]">
                        {formatPct(f.deviationFromAvgPct, 0)} от ср.
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#64748B]">
                    {f.shiftsCount} ({f.dayShiftsCount}/{f.nightShiftsCount + f.customShiftsCount})
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-[#0F172A]">
                    {formatInt(f.receiptCount)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#0F172A]">
                    {formatInt(f.uniqueCardsCount)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#0F172A]">
                    {formatDecimal(f.repeatRatio, 2)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#DC2626]">
                    {f.rapidRepeatCount}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#0F172A]">
                    {f.cashExactDiscountCount} ({formatPct(f.cashExactDiscountSharePct, 0)})
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#0F172A]">
                    {formatMoney(f.totalDiscount)}
                  </td>
                  <td className="py-2.5 px-5 text-right">
                    <RiskLevelText level={f.riskLevel} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
