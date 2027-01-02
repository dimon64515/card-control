import { ReactNode, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { AuditAnalysis, InspectorTarget } from '../types/audit';
import {
  formatDurationSec,
  formatInt,
  formatMoney,
  formatShortDateTimeFromUtcMs,
} from '../lib/formatters';
import { RiskLevelText, shiftTypeRuLabel } from './StatusText';
import { HeaderPortal } from '../lib/headerPortal';

interface ReceiptsViewProps {
  analysis: AuditAnalysis;
  onInspect: (target: InspectorTarget) => void;
  leadingControls?: ReactNode;
}

const PAGE_SIZE = 50;

export function ReceiptsView({ analysis, onInspect, leadingControls }: ReceiptsViewProps) {
  const [search, setSearch] = useState('');
  const [riskFilter, setRiskFilter] = useState<'all' | 'flagged' | 'rapid' | 'cash5'>('all');
  const [paymentFilter, setPaymentFilter] = useState<'all' | 'cash' | 'card'>('all');
  const [shiftFilter, setShiftFilter] = useState<'all' | 'day' | 'night'>('all');
  const [fillerFilter, setFillerFilter] = useState<string>('all');
  const [page, setPage] = useState(1);

  const fillerOptions = useMemo(() => {
    const names = new Set<string>();
    for (const r of analysis.receipts) {
      if (r.fillerName) names.add(r.fillerName);
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b, 'ru'));
  }, [analysis.receipts]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return analysis.receipts.filter((r) => {
      if (riskFilter === 'flagged' && r.riskLevel !== 'high' && r.riskLevel !== 'medium') return false;
      if (riskFilter === 'rapid' && (!r.isRapidRepeat || r.cardStatus === 'whitelist')) return false;
      if (riskFilter === 'cash5' && !r.isCashExactDiscount) return false;

      if (paymentFilter === 'cash' && r.paymentType !== 'cash') return false;
      if (paymentFilter === 'card' && r.paymentType !== 'card') return false;

      if (shiftFilter === 'day' && r.shiftType !== 'day') return false;
      if (shiftFilter === 'night' && r.shiftType === 'day') return false;

      if (fillerFilter === '__unassigned__' && r.fillerName !== null) return false;
      if (fillerFilter !== 'all' && fillerFilter !== '__unassigned__' && r.fillerName !== fillerFilter) {
        return false;
      }

      if (!q) return true;
      return (
        r.cardNumber.toLowerCase().includes(q) ||
        r.docNumber.toLowerCase().includes(q) ||
        (r.fillerName || '').toLowerCase().includes(q) ||
        (r.machinistName || '').toLowerCase().includes(q) ||
        r.movementDateStr.toLowerCase().includes(q)
      );
    });
  }, [analysis.receipts, search, riskFilter, paymentFilter, shiftFilter, fillerFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageSlice = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const updateFilter = (fn: () => void) => {
    fn();
    setPage(1);
  };

  return (
    <div className="space-y-3">
      {/* Filters mounted in top header */}
      <HeaderPortal>
        <div className="flex flex-wrap items-center gap-2">
          {leadingControls}
          <div className="inline-flex items-center gap-0.5 p-1 bg-[#ECEFF2] dark:bg-[#121417] rounded-lg">
            {(
              [
                ['all', 'Все чеки', undefined],
                ['flagged', 'С рисками', undefined],
                ['rapid', 'Быстрые повторы', undefined],
                [
                  'cash5',
                  'Сдача = скидке',
                  'Наличные чеки, где сдача по кассе совпала со скидкой 5% (клиент дал полную сумму без скидки)',
                ],
              ] as const
            ).map(([val, label, hint]) => (
              <button
                key={val}
                type="button"
                title={hint}
                onClick={() => updateFilter(() => setRiskFilter(val))}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  riskFilter === val
                    ? 'bg-[#E6C800] text-[#121417] shadow-xs'
                    : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center gap-0.5 p-1 bg-[#ECEFF2] dark:bg-[#121417] rounded-lg">
            {(
              [
                ['all', 'Оплата'],
                ['cash', 'Нал.'],
                ['card', 'Б/н'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => updateFilter(() => setPaymentFilter(val))}
                className={`px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  paymentFilter === val
                    ? 'bg-white dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] shadow-xs'
                    : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center gap-0.5 p-1 bg-[#ECEFF2] dark:bg-[#121417] rounded-lg">
            {(
              [
                ['all', 'Смены'],
                ['day', 'День'],
                ['night', 'Ночь'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => updateFilter(() => setShiftFilter(val))}
                className={`px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  shiftFilter === val
                    ? 'bg-white dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] shadow-xs'
                    : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Фильтр по наполнителю"
            value={fillerFilter}
            onChange={(e) => updateFilter(() => setFillerFilter(e.target.value))}
            className="px-2.5 py-1.5 text-xs bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg text-[#121417] dark:text-[#F3F5F7] focus:outline-none focus:border-[#E6C800] max-w-[190px]"
          >
            <option value="all">Все наполнители</option>
            {fillerOptions.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
            <option value="__unassigned__">Без привязки к табелю</option>
          </select>

          <div className="relative w-48 sm:w-56">
            <Search className="w-3.5 h-3.5 text-[#5B6470] dark:text-[#A7B0BA] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => updateFilter(() => setSearch(e.target.value))}
              placeholder="№ чека, карта, ФИО..."
              className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg text-[#121417] dark:text-[#F3F5F7] placeholder:text-[#7A8491] dark:placeholder:text-[#7B8591] focus:outline-none focus:border-[#E6C800]"
            />
          </div>
        </div>
      </HeaderPortal>

      {/* High-density Ledger Table */}
      <section className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg overflow-hidden">
        <div className="px-4 py-2 border-b border-[#D4DAE1] dark:border-[#3A414B] bg-[#FAFBFD] dark:bg-[#1E232A] flex items-center justify-between text-xs text-[#5B6470] dark:text-[#A7B0BA]">
          <span className="tabular-nums">
            Найдено чеков:{' '}
            <strong className="text-[#121417] dark:text-[#F3F5F7]">
              {formatInt(filtered.length)}
            </strong>{' '}
            из {formatInt(analysis.receipts.length)}
          </span>
          <span className="tabular-nums">
            Страница {safePage} из {totalPages}
          </span>
        </div>

        <div className="overflow-auto max-h-[calc(100vh-152px)]">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 z-20 shadow-[0_1px_0_0_#D4DAE1] dark:shadow-[0_1px_0_0_#3A414B]">
              <tr className="border-b border-[#D4DAE1] dark:border-[#3A414B] bg-[#ECEFF2] dark:bg-[#23282F] text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA]">
                <th className="py-2.5 px-4">Дата и время</th>
                <th className="py-2.5 px-3">№ чека</th>
                <th className="py-2.5 px-3">Дисконтная карта</th>
                <th className="py-2.5 px-3">Наполнитель · Смена</th>
                <th className="py-2.5 px-3">Оплата</th>
                <th className="py-2.5 px-3 text-right">Сумма</th>
                <th className="py-2.5 px-3 text-right">Сдача / Скидка</th>
                <th className="py-2.5 px-3 text-right">Интервал</th>
                <th className="py-2.5 px-4">Сигналы риска</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#D4DAE1] dark:divide-[#2B313A] text-xs">
              {pageSlice.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-[#5B6470] dark:text-[#A7B0BA]">
                    По выбранным фильтрам чеков нет.
                  </td>
                </tr>
              ) : (
                pageSlice.map((r) => (
                  <tr
                    key={r.id}
                    onClick={() => onInspect({ type: 'card', cardNumber: r.cardNumber })}
                    className="hover:bg-[#F4F5F7] dark:hover:bg-[#23282F] transition-colors cursor-pointer"
                  >
                    <td className="py-2.5 px-4 font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] whitespace-nowrap">
                      {formatShortDateTimeFromUtcMs(r.timestampMs)}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA] whitespace-nowrap">
                      {r.docNumber}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7] whitespace-nowrap">
                      {r.cardNumber}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <div className="text-[#121417] dark:text-[#F3F5F7] font-medium">
                        {r.fillerName || (
                          <span className="text-[#7A8491] dark:text-[#7B8591] font-normal">
                            Нет в табеле
                          </span>
                        )}
                        <span className="mx-1.5 text-[#BFC7D1] dark:text-[#3A414B]">·</span>
                        <span className="text-[#5B6470] dark:text-[#A7B0BA] font-normal">
                          {shiftTypeRuLabel(r.shiftType, r.shiftLabel)}
                        </span>
                      </div>
                      {r.machinistName && (
                        <div className="text-[11px] text-[#7A8491] dark:text-[#7B8591]">
                          Маш.: {r.machinistName}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-[#5B6470] dark:text-[#A7B0BA] whitespace-nowrap">
                      {r.paymentTypeRaw}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium text-[#121417] dark:text-[#F3F5F7] whitespace-nowrap">
                      {formatMoney(r.amount)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      <span
                        className={
                          r.isCashExactDiscount
                            ? 'text-[#9A7B00] dark:text-[#E6C800] font-semibold'
                            : 'text-[#5B6470] dark:text-[#A7B0BA]'
                        }
                      >
                        {formatMoney(r.change)}
                      </span>
                      <span className="text-[#BFC7D1] dark:text-[#3A414B] mx-1">/</span>
                      <span className="text-[#5B6470] dark:text-[#A7B0BA]">
                        {formatMoney(r.estimatedDiscount)}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {r.prevCardGapSec !== null ? (
                        <span
                          className={
                            r.isRapidRepeat && r.cardStatus !== 'whitelist'
                              ? 'text-[#DC2626] dark:text-[#F87171] font-semibold'
                              : 'text-[#5B6470] dark:text-[#A7B0BA]'
                          }
                        >
                          +{formatDurationSec(r.prevCardGapSec)}
                        </span>
                      ) : (
                        <span className="text-[#BFC7D1] dark:text-[#3A414B]">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="flex items-center gap-2">
                        <RiskLevelText level={r.riskLevel} />
                        {r.flags.length > 0 && (
                          <span className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] truncate max-w-[200px]">
                            · {r.flags.map((f) => f.label).join(', ')}
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        {totalPages > 1 && (
          <div className="px-4 py-3 border-t border-[#D4DAE1] dark:border-[#3A414B] bg-[#ECEFF2] dark:bg-[#23282F] flex items-center justify-between text-xs">
            <span className="text-[#5B6470] dark:text-[#A7B0BA] tabular-nums">
              Показаны {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filtered.length)} из{' '}
              {formatInt(filtered.length)}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-3 py-1.5 bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7] disabled:opacity-40 hover:bg-[#F4F5F7] dark:hover:bg-[#2C333C] transition-colors"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Назад
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 px-3 py-1.5 bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7] disabled:opacity-40 hover:bg-[#F4F5F7] dark:hover:bg-[#2C333C] transition-colors"
              >
                Вперёд
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
