import React, { useMemo, useState } from 'react';
import { Plus, RotateCcw, Trash2 } from 'lucide-react';
import { AuditRules, CardProfile, CardStatus, InspectorTarget } from '../types/audit';
import { DEFAULT_AUDIT_RULES } from '../lib/storage';
import { CardStatusText } from './StatusText';

interface RulesWhitelistViewProps {
  rules: AuditRules;
  cardProfiles: Record<string, CardProfile>;
  onUpdateRules: (next: AuditRules) => void;
  onUpdateCardProfile: (cardNumber: string, status: CardStatus, comment: string) => void;
  onDeleteCardProfile: (cardNumber: string) => void;
  onInspect: (target: InspectorTarget) => void;
}

export function RulesWhitelistView({
  rules,
  cardProfiles,
  onUpdateRules,
  onUpdateCardProfile,
  onDeleteCardProfile,
  onInspect,
}: RulesWhitelistViewProps) {
  const [newCardNumber, setNewCardNumber] = useState('');
  const [newCardStatus, setNewCardStatus] = useState<CardStatus>('whitelist');
  const [newCardComment, setNewCardComment] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const taggedCards = useMemo(() => {
    return Object.values(cardProfiles)
      .filter((p) => p.status !== 'normal' || p.comment.trim().length > 0)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [cardProfiles]);

  const setField = <K extends keyof AuditRules>(key: K, value: AuditRules[K]) => {
    onUpdateRules({ ...rules, [key]: value });
  };

  const handleAddCard = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const cleaned = newCardNumber.replace(/\s+/g, '');
    if (!cleaned) {
      setFormError('Введите номер дисконтной карты.');
      return;
    }
    onUpdateCardProfile(cleaned, newCardStatus, newCardComment.trim());
    setNewCardNumber('');
    setNewCardComment('');
  };

  return (
    <div className="space-y-6">
      {/* Rules Configuration */}
      <section className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[#D4DAE1] dark:border-[#3A414B] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
              Правила и пороги выявления злоупотреблений
            </h2>
            <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA] mt-0.5">
              Все изменения сохраняются локально и мгновенно пересчитывают риски по всему отчёту
            </p>
          </div>
          <button
            type="button"
            onClick={() => onUpdateRules({ ...DEFAULT_AUDIT_RULES })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#121417] dark:text-[#F3F5F7] bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg hover:bg-[#ECEFF2] dark:hover:bg-[#2C333C] transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Сбросить по умолчанию
          </button>
        </div>

        <div className="p-5 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
          {/* Shift Boundaries */}
          <div className="space-y-3">
            <h3 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7] pb-1.5 border-b border-[#D4DAE1] dark:border-[#3A414B]">
              Границы смен (АГНКС «Лимон»)
            </h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                  Начало «день»
                </label>
                <input
                  type="time"
                  value={rules.dayStartTime}
                  onChange={(e) => setField('dayStartTime', e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                  Начало «ночь»
                </label>
                <input
                  type="time"
                  value={rules.nightStartTime}
                  onChange={(e) => setField('nightStartTime', e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                />
              </div>
            </div>
            <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] leading-relaxed">
              По умолчанию{' '}
              <span className="font-mono text-[#121417] dark:text-[#F3F5F7]">08:00</span> —{' '}
              <span className="font-mono text-[#121417] dark:text-[#F3F5F7]">19:59:59</span> считается дневной сменой, а с{' '}
              <span className="font-mono text-[#121417] dark:text-[#F3F5F7]">20:00</span> до{' '}
              <span className="font-mono text-[#121417] dark:text-[#F3F5F7]">07:59:59</span> следующего дня — ночной. Строки вида «00:00 - 08:00» в «Журнале показателей» всегда имеют приоритет.
            </p>
          </div>

          {/* Card Repeats */}
          <div className="space-y-3">
            <h3 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7] pb-1.5 border-b border-[#D4DAE1] dark:border-[#3A414B]">
              Повторы и короткие интервалы
            </h3>
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <label className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                  Порог проведений карты за смену (≥)
                </label>
                <input
                  type="number"
                  min={2}
                  max={30}
                  value={rules.maxSwipesPerShift}
                  onChange={(e) => setField('maxSwipesPerShift', Math.max(2, Number(e.target.value) || 2))}
                  className="w-20 px-2.5 py-1 text-xs font-mono tabular-nums text-right bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                />
              </div>
              <div className="flex items-center justify-between gap-3">
                <label className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                  Порог проведений карты за сутки (≥)
                </label>
                <input
                  type="number"
                  min={2}
                  max={50}
                  value={rules.maxSwipesPerDay}
                  onChange={(e) => setField('maxSwipesPerDay', Math.max(2, Number(e.target.value) || 2))}
                  className="w-20 px-2.5 py-1 text-xs font-mono tabular-nums text-right bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                />
              </div>
              <div className="flex items-center justify-between gap-3">
                <label className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                  Быстрый повтор одной карты (≤ мин)
                </label>
                <input
                  type="number"
                  min={1}
                  max={180}
                  value={rules.minIntervalMinutes}
                  onChange={(e) => setField('minIntervalMinutes', Math.max(1, Number(e.target.value) || 1))}
                  className="w-20 px-2.5 py-1 text-xs font-mono tabular-nums text-right bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                />
              </div>
            </div>
          </div>

          {/* Cash 5% Change */}
          <div className="space-y-3">
            <h3 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7] pb-1.5 border-b border-[#D4DAE1] dark:border-[#3A414B]">
              Наличные чеки со сдачей ~5% (скидка)
            </h3>
            <div className="space-y-2.5">
              <label className="flex items-center justify-between gap-3 text-xs text-[#5B6470] dark:text-[#A7B0BA] cursor-pointer">
                <span>Включить проверку сдачи = скидке 5%</span>
                <input
                  type="checkbox"
                  checked={rules.enableCashDiscountRule}
                  onChange={(e) => setField('enableCashDiscountRule', e.target.checked)}
                  className="w-4 h-4 accent-[#E6C800]"
                />
              </label>
              <label className="flex items-center justify-between gap-3 text-xs text-[#5B6470] dark:text-[#A7B0BA] cursor-pointer">
                <span>Флагировать только повторяющиеся карты</span>
                <input
                  type="checkbox"
                  checked={rules.cashRuleOnlyRepeatedCards}
                  disabled={!rules.enableCashDiscountRule}
                  onChange={(e) => setField('cashRuleOnlyRepeatedCards', e.target.checked)}
                  className="w-4 h-4 accent-[#E6C800] disabled:opacity-40"
                />
              </label>
              <div className="flex items-center justify-between gap-3">
                <label className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                  Допуск совпадения сдачи (± ₽)
                </label>
                <input
                  type="number"
                  step={0.1}
                  min={0.1}
                  max={10}
                  value={rules.cashChangeToleranceRub}
                  onChange={(e) =>
                    setField('cashChangeToleranceRub', Math.max(0.1, Number(e.target.value) || 0.5))
                  }
                  className="w-20 px-2.5 py-1 text-xs font-mono tabular-nums text-right bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                />
              </div>
            </div>
          </div>

          {/* Operator Concentration */}
          <div className="space-y-3">
            <h3 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7] pb-1.5 border-b border-[#D4DAE1] dark:border-[#3A414B]">
              Привязка карты к наполнителю
            </h3>
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <label className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                  Мин. чеков карты для анализа (≥)
                </label>
                <input
                  type="number"
                  min={2}
                  max={30}
                  value={rules.minSwipesForConcentration}
                  onChange={(e) =>
                    setField('minSwipesForConcentration', Math.max(2, Number(e.target.value) || 2))
                  }
                  className="w-20 px-2.5 py-1 text-xs font-mono tabular-nums text-right bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                />
              </div>
              <div className="flex items-center justify-between gap-3">
                <label className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                  Доля у одного наполнителя (≥ %)
                </label>
                <input
                  type="number"
                  min={50}
                  max={100}
                  value={rules.operatorConcentrationPct}
                  onChange={(e) =>
                    setField(
                      'operatorConcentrationPct',
                      Math.min(100, Math.max(50, Number(e.target.value) || 75))
                    )
                  }
                  className="w-20 px-2.5 py-1 text-xs font-mono tabular-nums text-right bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                />
              </div>
              <div className="flex items-center justify-between gap-3">
                <label className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                  Отклонение наполнителя от среднего (≥ %)
                </label>
                <input
                  type="number"
                  min={110}
                  max={300}
                  value={rules.fillerDeviationPct}
                  onChange={(e) =>
                    setField('fillerDeviationPct', Math.max(110, Number(e.target.value) || 140))
                  }
                  className="w-20 px-2.5 py-1 text-xs font-mono tabular-nums text-right bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                />
              </div>
            </div>
          </div>

          {/* Deep Night Activity */}
          <div className="space-y-3">
            <h3 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7] pb-1.5 border-b border-[#D4DAE1] dark:border-[#3A414B]">
              Ночная активность
            </h3>
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <label className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                  Глубокая ночь (с часа — до часа)
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={0}
                    max={23}
                    value={rules.deepNightStartHour}
                    onChange={(e) =>
                      setField('deepNightStartHour', Math.min(23, Math.max(0, Number(e.target.value) || 0)))
                    }
                    className="w-14 px-2 py-1 text-xs font-mono tabular-nums text-right bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                  />
                  <span className="text-xs text-[#7A8491] dark:text-[#7B8591]">—</span>
                  <input
                    type="number"
                    min={0}
                    max={23}
                    value={rules.deepNightEndHour}
                    onChange={(e) =>
                      setField('deepNightEndHour', Math.min(23, Math.max(0, Number(e.target.value) || 6)))
                    }
                    className="w-14 px-2 py-1 text-xs font-mono tabular-nums text-right bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                  />
                </div>
              </div>
              <div className="flex items-center justify-between gap-3">
                <label className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                  Мин. ночных проведений карты (≥)
                </label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={rules.minDeepNightSwipes}
                  onChange={(e) =>
                    setField('minDeepNightSwipes', Math.max(1, Number(e.target.value) || 2))
                  }
                  className="w-20 px-2.5 py-1 text-xs font-mono tabular-nums text-right bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Whitelist & Tagged Cards Registry */}
      <section className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[#D4DAE1] dark:border-[#3A414B]">
          <h2 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
            Белый список и помеченные карты ({taggedCards.length})
          </h2>
          <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA] mt-0.5">
            Добавляйте сюда карты корпоративных парков, такси или маршрутных перевозчиков, чтобы они не создавали ложных тревог
          </p>
        </div>

        <form
          onSubmit={handleAddCard}
          className="px-5 py-3.5 bg-[#F4F5F7] dark:bg-[#23282F] border-b border-[#D4DAE1] dark:border-[#3A414B] grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end"
        >
          <div className="sm:col-span-3">
            <label className="block text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-1">
              Номер карты
            </label>
            <input
              type="text"
              value={newCardNumber}
              onChange={(e) => setNewCardNumber(e.target.value)}
              placeholder="2020001000081"
              className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7] placeholder:text-[#7A8491] dark:placeholder:text-[#7B8591]"
            />
          </div>
          <div className="sm:col-span-3">
            <label className="block text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-1">
              Статус
            </label>
            <select
              value={newCardStatus}
              onChange={(e) => setNewCardStatus(e.target.value as CardStatus)}
              className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
            >
              <option value="whitelist">Белый список (исключить из тревог)</option>
              <option value="watch">На контроле</option>
              <option value="abuse">Нарушение (блокировка)</option>
            </select>
          </div>
          <div className="sm:col-span-4">
            <label className="block text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-1">
              Комментарий
            </label>
            <input
              type="text"
              value={newCardComment}
              onChange={(e) => setNewCardComment(e.target.value)}
              placeholder="Например: Такси / Маршрутка №14 / Проверить камеры"
              className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7] placeholder:text-[#7A8491] dark:placeholder:text-[#7B8591]"
            />
          </div>
          <div className="sm:col-span-2">
            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#E6C800] hover:bg-[#F2D829] text-[#121417] rounded-md transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Добавить
            </button>
          </div>
          {formError && (
            <p className="sm:col-span-12 text-xs text-[#DC2626] dark:text-[#F87171]">{formError}</p>
          )}
        </form>

        {taggedCards.length === 0 ? (
          <div className="px-5 py-8 text-center text-xs text-[#5B6470] dark:text-[#A7B0BA]">
            Пока нет помеченных карт. Вы можете добавить карту выше или пометить её прямо в разделе «Карты и повторы».
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#D4DAE1] dark:border-[#3A414B] bg-[#ECEFF2] dark:bg-[#23282F] text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA]">
                  <th className="py-2.5 px-5">Номер карты</th>
                  <th className="py-2.5 px-3">Статус</th>
                  <th className="py-2.5 px-3">Комментарий</th>
                  <th className="py-2.5 px-5 text-right">Управление</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D4DAE1] dark:divide-[#2B313A] text-xs">
                {taggedCards.map((p) => (
                  <tr key={p.cardNumber} className="hover:bg-[#F4F5F7] dark:hover:bg-[#23282F]">
                    <td className="py-2.5 px-5 font-mono font-semibold text-[#121417] dark:text-[#F3F5F7]">
                      <button
                        type="button"
                        onClick={() => onInspect({ type: 'card', cardNumber: p.cardNumber })}
                        className="hover:text-[#9A7B00] dark:hover:text-[#E6C800] underline underline-offset-2"
                      >
                        {p.cardNumber}
                      </button>
                    </td>
                    <td className="py-2.5 px-3">
                      <CardStatusText status={p.status} />
                    </td>
                    <td className="py-2.5 px-3 text-[#5B6470] dark:text-[#A7B0BA]">
                      {p.comment || '—'}
                    </td>
                    <td className="py-2.5 px-5 text-right">
                      <button
                        type="button"
                        onClick={() => onDeleteCardProfile(p.cardNumber)}
                        className="inline-flex items-center gap-1 text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#DC2626] dark:hover:text-[#F87171]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Снять пометку
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
