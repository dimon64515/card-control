import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { AuditAnalysis, InspectorTarget, TimesheetState } from '../types/audit';
import {
  formatDecimal,
  formatInt,
  formatMoney,
  formatPct,
} from '../lib/formatters';
import { RiskLevelText } from './StatusText';
import { HeaderPortal } from '../lib/headerPortal';
import { ReceiptsView } from './ReceiptsView';

interface FillersViewProps {
  analysis: AuditAnalysis;
  timesheet: TimesheetState | null;
  onInspect: (target: InspectorTarget) => void;
}

const CASH_DISCOUNT_HINT =
  'Наличные чеки, где сдача по кассе совпала со скидкой 5% (клиент дал полную сумму без скидки, а кассир провёл скидочную карту)';

export function FillersView({
  analysis,
  timesheet,
  onInspect,
}: FillersViewProps) {
  const [mode, setMode] = useState<'fillers' | 'receipts'>('fillers');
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

  const modeSwitcher = (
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
        Наполнители ({formatInt(analysis.fillers.length)})
      </button>
      <button
        type="button"
        onClick={() => setMode('receipts')}
        className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
          mode === 'receipts'
            ? 'bg-[#E6C800] text-[#121417] shadow-xs'
            : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
        }`}
      >
        Журнал чеков ({formatInt(analysis.receipts.length)})
      </button>
    </div>
  );

  if (mode === 'receipts') {
    return (
      <ReceiptsView
        analysis={analysis}
        onInspect={onInspect}
        leadingControls={modeSwitcher}
      />
    );
  }

  return (
    <div className="space-y-3">
      {!timesheet && (
        <div className="bg-[#FDF8D6] dark:bg-[#2E2B14] border border-[#E6C800]/60 dark:border-[#E6C800]/40 rounded-lg px-4 py-3 text-xs text-[#5B6470] dark:text-[#A7B0BA]">
          <strong className="text-[#121417] dark:text-[#F3F5F7]">
            Фамилии наполнителей подтягиваются автоматически.
          </strong>{' '}
          Заполните смену в «Журнале показателей» — сотрудники сразу отобразятся в рейтинге.
        </div>
      )}

      {/* Controls Bar mounted in top header */}
      <HeaderPortal>
        <div className="flex flex-wrap items-center gap-2">{modeSwitcher}</div>

        <div className="relative w-52 sm:w-64">
          <Search className="w-3.5 h-3.5 text-[#5B6470] dark:text-[#A7B0BA] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Поиск по фамилии или карте..."
            className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg text-[#121417] dark:text-[#F3F5F7] placeholder:text-[#7A8491] dark:placeholder:text-[#7B8591] focus:outline-none focus:border-[#E6C800]"
          />
        </div>
      </HeaderPortal>

      {/* Fillers Table */}
      <section className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg overflow-hidden">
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
                <th className="py-2.5 px-3 text-right" title={CASH_DISCOUNT_HINT}>
                  Сдача = скидке
                </th>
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
      </section>
    </div>
  );
}
