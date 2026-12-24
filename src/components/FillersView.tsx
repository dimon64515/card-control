import { useMemo, useState } from 'react';
import { Search, Upload } from 'lucide-react';
import { AuditAnalysis, InspectorTarget, ShiftType, TimesheetState } from '../types/audit';
import {
  formatDecimal,
  formatInt,
  formatMoney,
  formatPct,
} from '../lib/formatters';
import { RiskLevelText, shiftTypeRuLabel } from './StatusText';
import { HeaderPortal } from '../lib/headerPortal';

interface FillersViewProps {
  analysis: AuditAnalysis;
  timesheet: TimesheetState | null;
  onInspect: (target: InspectorTarget) => void;
  onQuickUploadXlsm: () => void;
}

export function FillersView({
  analysis,
  timesheet,
  onInspect,
  onQuickUploadXlsm,
}: FillersViewProps) {
  const [mode, setMode] = useState<'fillers' | 'shifts'>('fillers');
  const [shiftFilter, setShiftFilter] = useState<'all' | ShiftType>('all');
  const [search, setSearch] = useState('');

  const query = search.trim().toLowerCase();

  const filteredFillers = useMemo(() => {
    return analysis.fillers.filter((f) => {
      if (!query) return true;
      return (
        f.fillerName.toLowerCase().includes(query) ||
        f.topCards.some((c) => c.cardNumber.includes(query))
      );
    });
  }, [analysis.fillers, query]);

  const filteredShifts = useMemo(() => {
    return analysis.shifts.filter((s) => {
      if (shiftFilter !== 'all' && s.shiftType !== shiftFilter) return false;
      if (!query) return true;
      return (
        s.dateStr.toLowerCase().includes(query) ||
        (s.fillerName || '').toLowerCase().includes(query) ||
        (s.machinistName || '').toLowerCase().includes(query) ||
        (s.topCardNumber || '').includes(query)
      );
    });
  }, [analysis.shifts, shiftFilter, query]);

  return (
    <div className="space-y-3">
      {!timesheet && (
        <div className="bg-[#FDF8D6] dark:bg-[#2E2B14] border border-[#E6C800]/60 dark:border-[#E6C800]/40 rounded-lg px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
              Табель XLSM не загружен — смены сгруппированы автоматически по времени
            </h2>
            <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA] mt-0.5">
              Загрузите «Журнал показателей» (.xlsm), чтобы вместо отметки «Не привязано» отобразились фамилии наполнителей и машинистов.
            </p>
          </div>
          <button
            type="button"
            onClick={onQuickUploadXlsm}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-[#E6C800] hover:bg-[#F2D829] text-[#121417] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            Загрузить XLSM
          </button>
        </div>
      )}

      {/* Controls Bar mounted in top header */}
      <HeaderPortal>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1 p-1 bg-[#ECEFF2] dark:bg-[#121417] rounded-lg">
            <button
              type="button"
              onClick={() => setMode('fillers')}
              className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                mode === 'fillers'
                  ? 'bg-[#E6C800] text-[#121417] shadow-xs'
                  : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
              }`}
            >
              По наполнителям ({analysis.fillers.length})
            </button>
            <button
              type="button"
              onClick={() => setMode('shifts')}
              className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                mode === 'shifts'
                  ? 'bg-[#E6C800] text-[#121417] shadow-xs'
                  : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
              }`}
            >
              По сменам ({analysis.shifts.length})
            </button>
          </div>

          {mode === 'shifts' && (
            <div className="inline-flex items-center gap-1 p-1 bg-[#ECEFF2] dark:bg-[#121417] rounded-lg">
              {(
                [
                  ['all', 'Все'],
                  ['day', 'День'],
                  ['night', 'Ночь'],
                  ['custom', '00:00–08:00'],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setShiftFilter(val)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    shiftFilter === val
                      ? 'bg-white dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] shadow-xs'
                      : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="relative w-52 sm:w-64">
          <Search className="w-3.5 h-3.5 text-[#5B6470] dark:text-[#A7B0BA] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              mode === 'fillers'
                ? 'Поиск по фамилии или карте...'
                : 'Поиск по дате, наполнителю, машинисту...'
            }
            className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg text-[#121417] dark:text-[#F3F5F7] placeholder:text-[#7A8491] dark:placeholder:text-[#7B8591] focus:outline-none focus:border-[#E6C800]"
          />
        </div>
      </HeaderPortal>

      {/* Main Data Table */}
      <section className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg overflow-hidden">
        {mode === 'fillers' ? (
          <div className="overflow-auto max-h-[calc(100vh-108px)]">
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 z-20 shadow-[0_1px_0_0_#D4DAE1] dark:shadow-[0_1px_0_0_#3A414B]">
                <tr className="border-b border-[#D4DAE1] dark:border-[#3A414B] bg-[#ECEFF2] dark:bg-[#23282F] text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA]">
                  <th className="py-2.5 px-5">Наполнитель</th>
                  <th className="py-2.5 px-3 text-right">Смен (д/н)</th>
                  <th className="py-2.5 px-3 text-right">Чеков всего</th>
                  <th className="py-2.5 px-3 text-right">В смену / от ср.</th>
                  <th className="py-2.5 px-3 text-right">Уник. карт</th>
                  <th className="py-2.5 px-3 text-right">Повторн. коэф.</th>
                  <th className="py-2.5 px-3 text-right">Быстр. повторов</th>
                  <th className="py-2.5 px-3 text-right">Нал. 5% (доля)</th>
                  <th className="py-2.5 px-3 text-right">Скидок всего</th>
                  <th className="py-2.5 px-3">Частая карта</th>
                  <th className="py-2.5 px-5 text-right">Риск</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D4DAE1] dark:divide-[#2B313A] text-xs">
                {filteredFillers.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="py-10 text-center text-[#5B6470] dark:text-[#A7B0BA]">
                      Совпадений по фильтру не найдено.
                    </td>
                  </tr>
                ) : (
                  filteredFillers.map((f) => {
                    const topCard = f.topCards[0];
                    return (
                      <tr
                        key={f.fillerName}
                        onClick={() => onInspect({ type: 'filler', fillerName: f.fillerName })}
                        className="hover:bg-[#F4F5F7] dark:hover:bg-[#23282F] transition-colors cursor-pointer"
                      >
                        <td className="py-3 px-5 font-semibold text-[#121417] dark:text-[#F3F5F7] whitespace-nowrap">
                          {f.fillerName}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA] whitespace-nowrap">
                          {f.shiftsCount} ({f.dayShiftsCount}/{f.nightShiftsCount + f.customShiftsCount})
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7]">
                          {formatInt(f.receiptCount)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <span className="text-[#121417] dark:text-[#F3F5F7]">
                            {formatDecimal(f.avgReceiptsPerShift, 1)}
                          </span>
                          {f.deviationFromAvgPct !== null && (
                            <span
                              className={`ml-1.5 ${
                                f.isElevated
                                  ? 'text-[#DC2626] dark:text-[#F87171] font-semibold'
                                  : 'text-[#5B6470] dark:text-[#A7B0BA]'
                              }`}
                            >
                              ({formatPct(f.deviationFromAvgPct, 0)})
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                          {formatInt(f.uniqueCardsCount)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                          {formatDecimal(f.repeatRatio, 2)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-[#DC2626] dark:text-[#F87171] font-medium">
                          {f.rapidRepeatCount}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] whitespace-nowrap">
                          {f.cashExactDiscountCount} ({formatPct(f.cashExactDiscountSharePct, 0)})
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] whitespace-nowrap">
                          {formatMoney(f.totalDiscount)}
                        </td>
                        <td className="py-3 px-3 font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA] whitespace-nowrap">
                          {topCard ? `${topCard.cardNumber} (${topCard.count}×)` : '—'}
                        </td>
                        <td className="py-3 px-5 text-right">
                          <RiskLevelText level={f.riskLevel} />
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-auto max-h-[calc(100vh-108px)]">
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 z-20 shadow-[0_1px_0_0_#D4DAE1] dark:shadow-[0_1px_0_0_#3A414B]">
                <tr className="border-b border-[#D4DAE1] dark:border-[#3A414B] bg-[#ECEFF2] dark:bg-[#23282F] text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA]">
                  <th className="py-2.5 px-5">Дата и смена</th>
                  <th className="py-2.5 px-3">Наполнитель</th>
                  <th className="py-2.5 px-3">Машинист</th>
                  <th className="py-2.5 px-3 text-right">Чеков</th>
                  <th className="py-2.5 px-3 text-right">Уник. карт</th>
                  <th className="py-2.5 px-3 text-right">Повторов</th>
                  <th className="py-2.5 px-3 text-right">Быстрых</th>
                  <th className="py-2.5 px-3 text-right">Нал. 5%</th>
                  <th className="py-2.5 px-3">Топ-карта</th>
                  <th className="py-2.5 px-3 text-right">Скидка</th>
                  <th className="py-2.5 px-5 text-right">Риск</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D4DAE1] dark:divide-[#2B313A] text-xs">
                {filteredShifts.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="py-10 text-center text-[#5B6470] dark:text-[#A7B0BA]">
                      Смены по заданному фильтру не найдены.
                    </td>
                  </tr>
                ) : (
                  filteredShifts.map((s) => (
                    <tr
                      key={s.shiftKey}
                      onClick={() => onInspect({ type: 'shift', shiftKey: s.shiftKey })}
                      className="hover:bg-[#F4F5F7] dark:hover:bg-[#23282F] transition-colors cursor-pointer"
                    >
                      <td className="py-2.5 px-5 whitespace-nowrap">
                        <span className="font-mono tabular-nums font-medium text-[#121417] dark:text-[#F3F5F7]">
                          {s.dateStr}
                        </span>
                        <span className="mx-1.5 text-[#BFC7D1] dark:text-[#3A414B]">·</span>
                        <span
                          className={
                            s.shiftType === 'day'
                              ? 'text-[#9A7B00] dark:text-[#E6C800] font-medium'
                              : 'text-[#5B6470] dark:text-[#A7B0BA] font-medium'
                          }
                        >
                          {shiftTypeRuLabel(s.shiftType, s.shiftLabel)}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-medium text-[#121417] dark:text-[#F3F5F7] whitespace-nowrap">
                        {s.fillerName || (
                          <span className="text-[#7A8491] dark:text-[#7B8591]">Не назначен</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-[#5B6470] dark:text-[#A7B0BA] whitespace-nowrap">
                        {s.machinistName || '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7]">
                        {s.receiptCount}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                        {s.uniqueCardsCount}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                        {s.repeatSwipesCount}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#DC2626] dark:text-[#F87171] font-medium">
                        {s.rapidRepeatCount}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                        {s.cashExactDiscountCount}
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA] whitespace-nowrap">
                        {s.topCardNumber ? `${s.topCardNumber} (${s.topCardCount}×)` : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] whitespace-nowrap">
                        {formatMoney(s.totalDiscount)}
                      </td>
                      <td className="py-2.5 px-5 text-right">
                        <RiskLevelText level={s.riskLevel} />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
