import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { AuditAnalysis, InspectorTarget } from '../types/audit';
import {
  formatDurationSec,
  formatInt,
  formatMoney,
  formatShortDateTimeFromUtcMs,
} from '../lib/formatters';
import { RiskLevelText, shiftTypeRuLabel } from './StatusText';

interface ReceiptsViewProps {
  analysis: AuditAnalysis;
  onInspect: (target: InspectorTarget) => void;
}

const PAGE_SIZE = 50;

export function ReceiptsView({ analysis, onInspect }: ReceiptsViewProps) {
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
    <div className="space-y-5">
      {/* Filters */}
      <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-3">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="inline-flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg">
              {(
                [
                  ['all', 'Все чеки'],
                  ['flagged', 'С рисками'],
                  ['rapid', 'Быстрые повторы'],
                  ['cash5', 'Наличные 5%'],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => updateFilter(() => setRiskFilter(val))}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    riskFilter === val
                      ? 'bg-white text-[#0F172A] shadow-xs'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="inline-flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg">
              {(
                [
                  ['all', 'Любая оплата'],
                  ['cash', 'Наличные'],
                  ['card', 'Б/н карта'],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => updateFilter(() => setPaymentFilter(val))}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    paymentFilter === val
                      ? 'bg-white text-[#0F172A] shadow-xs'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="inline-flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg">
              {(
                [
                  ['all', 'Все смены'],
                  ['day', 'День'],
                  ['night', 'Ночь'],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => updateFilter(() => setShiftFilter(val))}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    shiftFilter === val
                      ? 'bg-white text-[#0F172A] shadow-xs'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <select
              aria-label="Фильтр по наполнителю"
              value={fillerFilter}
              onChange={(e) => updateFilter(() => setFillerFilter(e.target.value))}
              className="px-3 py-1.5 text-xs bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#0F172A]"
            >
              <option value="all">Все наполнители</option>
              {fillerOptions.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
              <option value="__unassigned__">Без привязки к табелю</option>
            </select>

            <div className="relative sm:w-64">
              <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => updateFilter(() => setSearch(e.target.value))}
                placeholder="№ чека, карта, ФИО..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#0F172A]"
              />
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between text-xs text-[#64748B] pt-1 border-t border-[#F1F5F9]">
          <span className="tabular-nums">
            Найдено чеков: <strong className="text-[#0F172A]">{formatInt(filtered.length)}</strong> из{' '}
            {formatInt(analysis.receipts.length)}
          </span>
          <span className="tabular-nums">
            Страница {safePage} из {totalPages}
          </span>
        </div>
      </div>

      {/* High-density Ledger Table */}
      <section className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-[#64748B]">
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
            <tbody className="divide-y divide-[#E2E8F0] text-xs">
              {pageSlice.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-[#64748B]">
                    По выбранным фильтрам чеков нет.
                  </td>
                </tr>
              ) : (
                pageSlice.map((r) => (
                  <tr
                    key={r.id}
                    onClick={() => onInspect({ type: 'card', cardNumber: r.cardNumber })}
                    className="hover:bg-[#F8FAFC] transition-colors cursor-pointer"
                  >
                    <td className="py-2.5 px-4 font-mono tabular-nums text-[#0F172A] whitespace-nowrap">
                      {formatShortDateTimeFromUtcMs(r.timestampMs)}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-[#64748B] whitespace-nowrap">
                      {r.docNumber}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums font-semibold text-[#0F172A] whitespace-nowrap">
                      {r.cardNumber}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <div className="text-[#0F172A] font-medium">
                        {r.fillerName || <span className="text-[#94A3B8] font-normal">Нет в табеле</span>}
                        <span className="mx-1.5 text-[#CBD5E1]">·</span>
                        <span className="text-[#64748B] font-normal">
                          {shiftTypeRuLabel(r.shiftType, r.shiftLabel)}
                        </span>
                      </div>
                      {r.machinistName && (
                        <div className="text-[11px] text-[#94A3B8]">Маш.: {r.machinistName}</div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-[#64748B] whitespace-nowrap">
                      {r.paymentTypeRaw}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium text-[#0F172A] whitespace-nowrap">
                      {formatMoney(r.amount)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      <span className={r.isCashExactDiscount ? 'text-[#D97706] font-semibold' : 'text-[#64748B]'}>
                        {formatMoney(r.change)}
                      </span>
                      <span className="text-[#CBD5E1] mx-1">/</span>
                      <span className="text-[#64748B]">{formatMoney(r.estimatedDiscount)}</span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {r.prevCardGapSec !== null ? (
                        <span
                          className={
                            r.isRapidRepeat && r.cardStatus !== 'whitelist'
                              ? 'text-[#DC2626] font-semibold'
                              : 'text-[#64748B]'
                          }
                        >
                          +{formatDurationSec(r.prevCardGapSec)}
                        </span>
                      ) : (
                        <span className="text-[#CBD5E1]">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="flex items-center gap-2">
                        <RiskLevelText level={r.riskLevel} />
                        {r.flags.length > 0 && (
                          <span className="text-[11px] text-[#64748B] truncate max-w-[200px]">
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
          <div className="px-4 py-3 border-t border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between text-xs">
            <span className="text-[#64748B] tabular-nums">
              Показаны {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filtered.length)} из{' '}
              {formatInt(filtered.length)}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-3 py-1.5 bg-white border border-[#E2E8F0] rounded-md text-[#0F172A] disabled:opacity-40 hover:bg-[#F1F5F9] transition-colors"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Назад
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 px-3 py-1.5 bg-white border border-[#E2E8F0] rounded-md text-[#0F172A] disabled:opacity-40 hover:bg-[#F1F5F9] transition-colors"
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
