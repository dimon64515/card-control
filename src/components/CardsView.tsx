import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { AuditAnalysis, CardStatus, InspectorTarget } from '../types/audit';
import {
  formatDurationSec,
  formatMoney,
  formatPct,
} from '../lib/formatters';
import { CardStatusText, RiskLevelText } from './StatusText';

interface CardsViewProps {
  analysis: AuditAnalysis;
  onInspect: (target: InspectorTarget) => void;
  onQuickSetCardStatus: (cardNumber: string, status: CardStatus) => void;
}

type CardFilter = 'all' | 'high' | 'medium' | 'watch' | 'abuse' | 'whitelist';
type SortKey = 'risk' | 'swipes' | 'minGap' | 'discount' | 'cash5' | 'concentration';

export function CardsView({
  analysis,
  onInspect,
  onQuickSetCardStatus,
}: CardsViewProps) {
  const [filter, setFilter] = useState<CardFilter>('all');
  const [sortBy, setSortBy] = useState<SortKey>('risk');
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = analysis.cards.filter((c) => {
      if (filter === 'high' && c.riskLevel !== 'high') return false;
      if (filter === 'medium' && c.riskLevel !== 'medium') return false;
      if (filter === 'watch' && c.status !== 'watch') return false;
      if (filter === 'abuse' && c.status !== 'abuse') return false;
      if (filter === 'whitelist' && c.status !== 'whitelist') return false;

      if (!q) return true;
      return (
        c.cardNumber.toLowerCase().includes(q) ||
        c.comment.toLowerCase().includes(q) ||
        (c.topFillerName || '').toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      switch (sortBy) {
        case 'swipes':
          return b.totalSwipes - a.totalSwipes;
        case 'minGap': {
          const ga = a.minGapSec ?? Number.MAX_SAFE_INTEGER;
          const gb = b.minGapSec ?? Number.MAX_SAFE_INTEGER;
          return ga - gb;
        }
        case 'discount':
          return b.totalDiscount - a.totalDiscount;
        case 'cash5':
          return b.cashExactDiscountCount - a.cashExactDiscountCount;
        case 'concentration':
          return b.topFillerSharePct - a.topFillerSharePct || b.totalSwipes - a.totalSwipes;
        case 'risk':
        default:
          return b.riskScore - a.riskScore || b.totalSwipes - a.totalSwipes;
      }
    });
  }, [analysis.cards, filter, sortBy, search]);

  const counts = useMemo(() => {
    return {
      all: analysis.cards.length,
      high: analysis.cards.filter((c) => c.riskLevel === 'high').length,
      medium: analysis.cards.filter((c) => c.riskLevel === 'medium').length,
      whitelist: analysis.cards.filter((c) => c.status === 'whitelist').length,
      watch: analysis.cards.filter((c) => c.status === 'watch').length,
      abuse: analysis.cards.filter((c) => c.status === 'abuse').length,
    };
  }, [analysis.cards]);

  return (
    <div className="space-y-5">
      {/* Filter & Sort Toolbar */}
      <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg">
          {(
            [
              ['all', `Все (${counts.all})`],
              ['high', `Высокий риск (${counts.high})`],
              ['medium', `Внимание (${counts.medium})`],
              ['watch', `На контроле (${counts.watch})`],
              ['abuse', `Нарушения (${counts.abuse})`],
              ['whitelist', `Белый список (${counts.whitelist})`],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setFilter(val)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                filter === val
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="relative flex-1 sm:w-60">
            <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Номер карты, комментарий, ФИО..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#0F172A]"
            />
          </div>

          <select
            aria-label="Сортировка карт"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortKey)}
            className="px-3 py-1.5 text-xs bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#0F172A]"
          >
            <option value="risk">Сортировка: по уровню риска</option>
            <option value="swipes">По числу проведений</option>
            <option value="minGap">По мин. интервалу</option>
            <option value="cash5">По наличным со сдачей 5%</option>
            <option value="concentration">По привязке к наполнителю</option>
            <option value="discount">По сумме скидки</option>
          </select>
        </div>
      </div>

      {/* Cards Table */}
      <section className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-[#64748B]">
                <th className="py-2.5 px-5">Номер карты и заметка</th>
                <th className="py-2.5 px-3 text-right">Чеков</th>
                <th className="py-2.5 px-3 text-right">Макс/смена</th>
                <th className="py-2.5 px-3 text-right">Мин. интервал</th>
                <th className="py-2.5 px-3 text-right">Наличные / 5%</th>
                <th className="py-2.5 px-3">Осн. наполнитель</th>
                <th className="py-2.5 px-3 text-right">Скидка</th>
                <th className="py-2.5 px-3">Статус / Причины</th>
                <th className="py-2.5 px-5 text-right">Действие</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] text-xs">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-[#64748B]">
                    Карты по выбранному фильтру не найдены.
                  </td>
                </tr>
              ) : (
                filtered.map((c) => (
                  <tr
                    key={c.cardNumber}
                    onClick={() => onInspect({ type: 'card', cardNumber: c.cardNumber })}
                    className="hover:bg-[#F8FAFC] transition-colors cursor-pointer"
                  >
                    <td className="py-2.5 px-5">
                      <div className="font-mono font-semibold text-[#0F172A] tabular-nums">
                        {c.cardNumber}
                      </div>
                      {c.comment ? (
                        <div className="text-[11px] text-[#64748B] truncate max-w-[200px]">
                          {c.comment}
                        </div>
                      ) : (
                        <div className="text-[11px] text-[#94A3B8]">
                          Смен: {c.uniqueShiftsCount} · Дней: {c.uniqueDaysCount}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-[#0F172A]">
                      {c.totalSwipes}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#0F172A]">
                      {c.maxSwipesInShift}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      <span
                        className={
                          c.rapidRepeatCount > 0 && c.status !== 'whitelist'
                            ? 'text-[#DC2626] font-semibold'
                            : 'text-[#64748B]'
                        }
                      >
                        {formatDurationSec(c.minGapSec)}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap text-[#0F172A]">
                      {formatPct(c.cashSharePct, 0)}{' '}
                      <span className="text-[#64748B]">({c.cashExactDiscountCount})</span>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      {c.topFillerName ? (
                        <div>
                          <span className="text-[#0F172A] font-medium">{c.topFillerName}</span>
                          <span className="ml-1.5 font-mono tabular-nums text-[#64748B]">
                            {formatPct(c.topFillerSharePct, 0)}
                          </span>
                        </div>
                      ) : (
                        <span className="text-[#94A3B8]">Нет табеля</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#0F172A] whitespace-nowrap">
                      {formatMoney(c.totalDiscount)}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="flex items-center gap-2">
                        {c.status !== 'normal' ? (
                          <CardStatusText status={c.status} />
                        ) : (
                          <RiskLevelText level={c.riskLevel} />
                        )}
                      </div>
                      {c.flags.length > 0 && (
                        <div className="text-[11px] text-[#64748B] truncate max-w-[210px] mt-0.5">
                          {c.flags.map((f) => f.label).join(' · ')}
                        </div>
                      )}
                    </td>
                    <td
                      className="py-2.5 px-5 text-right whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {c.status === 'whitelist' ? (
                        <button
                          type="button"
                          onClick={() => onQuickSetCardStatus(c.cardNumber, 'normal')}
                          className="text-xs font-medium text-[#64748B] hover:text-[#0F172A] underline underline-offset-2"
                        >
                          Убрать из белого
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onQuickSetCardStatus(c.cardNumber, 'whitelist')}
                          className="text-xs font-medium text-[#16A34A] hover:text-[#15803D] underline underline-offset-2"
                        >
                          В белый список
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
