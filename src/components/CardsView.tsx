import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { AuditAnalysis, CardStatus, InspectorTarget } from '../types/audit';
import {
  formatDurationSec,
  formatMoney,
  formatPct,
} from '../lib/formatters';
import { CardStatusText, RiskLevelText } from './StatusText';
import { HeaderPortal } from '../lib/headerPortal';

interface CardsViewProps {
  analysis: AuditAnalysis;
  onInspect: (target: InspectorTarget) => void;
  onQuickSetCardStatus: (cardNumber: string, status: CardStatus) => void;
}

type CardFilter = 'all' | 'high' | 'medium' | 'behavior' | 'watch' | 'abuse' | 'whitelist';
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
      if (filter === 'behavior' && !c.behavior?.hasAnomaly) return false;
      if (filter === 'watch' && c.status !== 'watch') return false;
      if (filter === 'abuse' && c.status !== 'abuse') return false;
      if (filter === 'whitelist' && c.status !== 'whitelist') return false;

      if (!q) return true;
      return (
        c.cardNumber.toLowerCase().includes(q) ||
        c.comment.toLowerCase().includes(q) ||
        (c.topFillerName || '').toLowerCase().includes(q) ||
        c.flags.some(
          (f) => f.label.toLowerCase().includes(q) || f.detail.toLowerCase().includes(q)
        )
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
      behavior: analysis.cards.filter((c) => c.behavior?.hasAnomaly).length,
      whitelist: analysis.cards.filter((c) => c.status === 'whitelist').length,
      watch: analysis.cards.filter((c) => c.status === 'watch').length,
      abuse: analysis.cards.filter((c) => c.status === 'abuse').length,
    };
  }, [analysis.cards]);

  return (
    <div className="space-y-3">
      {/* Filter & Sort Toolbar mounted in top header */}
      <HeaderPortal>
        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#ECEFF2] dark:bg-[#121417] rounded-lg">
          {(
            [
              ['all', `Все (${counts.all})`],
              ['high', `Высокий риск (${counts.high})`],
              ['medium', `Внимание (${counts.medium})`],
              ['behavior', `Нетипичные (${counts.behavior})`],
              ['watch', `На контроле (${counts.watch})`],
              ['abuse', `Нарушения (${counts.abuse})`],
              ['whitelist', `Белый список (${counts.whitelist})`],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setFilter(val)}
              className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                filter === val
                  ? 'bg-[#E6C800] text-[#121417] shadow-xs'
                  : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-52">
            <Search className="w-3.5 h-3.5 text-[#5B6470] dark:text-[#A7B0BA] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Карта, заметка, ФИО..."
              className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg text-[#121417] dark:text-[#F3F5F7] placeholder:text-[#7A8491] dark:placeholder:text-[#7B8591] focus:outline-none focus:border-[#E6C800]"
            />
          </div>

          <select
            aria-label="Сортировка карт"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortKey)}
            className="px-2.5 py-1.5 text-xs bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg text-[#121417] dark:text-[#F3F5F7] focus:outline-none focus:border-[#E6C800]"
          >
            <option value="risk">Сортировка: по риску</option>
            <option value="swipes">По числу проведений</option>
            <option value="minGap">По мин. интервалу</option>
            <option value="cash5">По наличным 5%</option>
            <option value="concentration">По наполнителю</option>
            <option value="discount">По сумме скидки</option>
          </select>
        </div>
      </HeaderPortal>

      {/* Cards Table */}
      <section className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg overflow-hidden">
        <div className="overflow-auto max-h-[calc(100vh-108px)]">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 z-20 shadow-[0_1px_0_0_#D4DAE1] dark:shadow-[0_1px_0_0_#3A414B]">
              <tr className="border-b border-[#D4DAE1] dark:border-[#3A414B] bg-[#ECEFF2] dark:bg-[#23282F] text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA]">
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
            <tbody className="divide-y divide-[#D4DAE1] dark:divide-[#2B313A] text-xs">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-[#5B6470] dark:text-[#A7B0BA]">
                    Карты по выбранному фильтру не найдены.
                  </td>
                </tr>
              ) : (
                filtered.map((c) => (
                  <tr
                    key={c.cardNumber}
                    onClick={() => onInspect({ type: 'card', cardNumber: c.cardNumber })}
                    className="hover:bg-[#F4F5F7] dark:hover:bg-[#23282F] transition-colors cursor-pointer"
                  >
                    <td className="py-2.5 px-5">
                      <div className="font-mono font-semibold text-[#121417] dark:text-[#F3F5F7] tabular-nums">
                        {c.cardNumber}
                      </div>
                      {c.comment ? (
                        <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] truncate max-w-[200px]">
                          {c.comment}
                        </div>
                      ) : (
                        <div className="text-[11px] text-[#7A8491] dark:text-[#7B8591]">
                          Смен: {c.uniqueShiftsCount} · Дней: {c.uniqueDaysCount}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7]">
                      {c.totalSwipes}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                      {c.maxSwipesInShift}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      <span
                        className={
                          c.rapidRepeatCount > 0 && c.status !== 'whitelist'
                            ? 'text-[#DC2626] dark:text-[#F87171] font-semibold'
                            : 'text-[#5B6470] dark:text-[#A7B0BA]'
                        }
                      >
                        {formatDurationSec(c.minGapSec)}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap text-[#121417] dark:text-[#F3F5F7]">
                      {formatPct(c.cashSharePct, 0)}{' '}
                      <span className="text-[#5B6470] dark:text-[#A7B0BA]">
                        ({c.cashExactDiscountCount})
                      </span>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      {c.topFillerName ? (
                        <div>
                          <span className="text-[#121417] dark:text-[#F3F5F7] font-medium">
                            {c.topFillerName}
                          </span>
                          <span className="ml-1.5 font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                            {formatPct(c.topFillerSharePct, 0)}
                          </span>
                        </div>
                      ) : (
                        <span className="text-[#7A8491] dark:text-[#7B8591]">Нет табеля</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] whitespace-nowrap">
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
                        <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] truncate max-w-[210px] mt-0.5">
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
                          className="text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] underline underline-offset-2"
                        >
                          Убрать из белого
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onQuickSetCardStatus(c.cardNumber, 'whitelist')}
                          className="text-xs font-medium text-[#2E8B3C] dark:text-[#46B958] hover:text-[#236E2E] dark:hover:text-[#66CF76] underline underline-offset-2"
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
