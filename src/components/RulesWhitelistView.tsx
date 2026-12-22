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
      <section className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#0F172A]">
              Правила и пороги выявления злоупотреблений
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              Все изменения сохраняются локально и мгновенно пересчитывают риски по всему отчёту
            </p>
          </div>
          <button
            type="button"
            onClick={() => onUpdateRules({ ...DEFAULT_AUDIT_RULES })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg hover:bg-[#F1F5F9] transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Сбросить по умолчанию
          </button>
        </div>

        <div className="p-5 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
          {/* Shift Boundaries */}
          <div className="space-y-3">
            <h3 className="text-xs font-semibold text-[#0F172A] pb-1.5 border-b border-[#E2E8F0]">
              Границы смен (АГНКС «Лимон»)
            </h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-[#64748B] mb-1">Начало «день»</label>
                <input
                  type="time"
                  value={rules.dayStartTime}
                  onChange={(e) => setField('dayStartTime', e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#F8FAFC] border border-[#E2E8F0] rounded-md"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#64748B] mb-1">Начало «ночь»</label>
                <input
                  type="time"
                  value={rules.nightStartTime}
                  onChange={(e) => setField('nightStartTime', e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#F8FAFC] border border-[#E2E8F0] rounded-md"
                />
              </div>
            </div>
            <p className="text-[11px] text-[#64748B] leading-relaxed">
              По умолчанию <span className="font-mono text-[#0F172A]">08:00</span> — <span className="font-mono text-[#0F172A]">19:59:59</span> считается дневной сменой, а с <span className="font-mono text-[#0F172A]">20:00</span> до <span className="font-mono text-[#0F172A]">07:59:59</span> следующего дня — ночной. Строки вида «00:00 - 08:00» в XLSM всегда имеют приоритет.
            </p>
          </div>

          {/* Card Repeats */}
          <div className="space-y-3">
            <h3 className="text-xs font-semibold text-[#0F172A] pb-1.5 border-b border-[#E2E8F0]">
              Повторы и короткие интервалы
            </h3>
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <label className="text-xs text-[#475569]">Порог проведений карты за смену (≥)</label>
                <input
                  type="number"
                  min={2}
                  max={30}
                  value={rules.maxSwipesPerShift}
                  onChange={(e) => setField('maxSwipesPerShift', Math.max(2, Number(e.target.value) || 2))}
                  className="w-20 px-2.5 py-1 text-xs font-mono text-right bg-[#F8FAFC] border border-[#E2E8F0] rounded-md"
                />
              </div>
              <div className="flex items-center justify-between gap-3">
                <label className="text-xs text-[#475569]">Порог проведений карты за сутки (≥)</label>
                <input
                  type="number"
                  min={2}
                  max={50}
                  value={rules.maxSwipesPerDay}
                  onChange={(e) => setField('maxSwipesPerDay', Math.max(2, Number(e.target.value) || 2))}
                  className="w-20 px-2.5 py-1 text-xs font-mono text-right bg-[#F8FAFC] border border-[#E2E8F0] rounded-md"
                />
              </div>
              <div className="flex items-center justify-between gap-3">
                <label className="text-xs text-[#475569]">Быстрый повтор одной карты (≤ мин)</label>
                <input
                  type="number"
                  min={1}
                  max={180}
                  value={rules.minIntervalMinutes}
                  onChange={(e) => setField('minIntervalMinutes', Math.max(1, Number(e.target.value) || 1))}
                  className="w-20 px-2.5 py-1 text-xs font-mono text-right bg-[#F8FAFC] border border-[#E2E8F0] rounded-md"
                />
              </div>
            </div>
          </div>

          {/* Cash 5% Change */}
          <div className="space-y-3">
            <h3 className="text-xs font-semibold text-[#0F172A] pb-1.5 border-b border-[#E2E8F0]">
              Наличные чеки со сдачей ~5% (скидка)
            </h3>
            <div className="space-y-2.5">
              <label className="flex items-center justify-between gap-3 text-xs text-[#475569] cursor-pointer">
                <span>Включить проверку сдачи = скидке 5%</span>
                <input
                  type="checkbox"
                  checked={rules.enableCashDiscountRule}
                  onChange={(e) => setField('enableCashDiscountRule', e.target.checked)}
                  className="w-4 h-4 accent-[#0F172A]"
                />
              </label>
              <label className="flex items-center justify-between gap-3 text-xs text-[#475569] cursor-pointer">
                <span>Флагировать только повторяющиеся карты</span>
                <input
                  type="checkbox"
                  checked={rules.cashRuleOnlyRepeatedCards}
                  disabled={!rules.enableCashDiscountRule}
                  onChange={(e) => setField('cashRuleOnlyRepeatedCards', e.target.checked)}
                  className="w-4 h-4 accent-[#0F172A] disabled:opacity-40"
                />
              </label>
              <div className="flex items-center justify-between gap-3">
                <label className="text-xs text-[#475569]">Допуск совпадения сдачи (± ₽)</label>
                <input
                  type="number"
                  step={0.1}
                  min={0.1}
                  max={10}
                  value={rules.cashChangeToleranceRub}
                  onChange={(e) =>
                    setField('cashChangeToleranceRub', Math.max(0.1, Number(e.target.value) || 0.5))
                  }
                  className="w-20 px-2.5 py-1 text-xs font-mono text-right bg-[#F8FAFC] border border-[#E2E8F0] rounded-md"
                />
              </div>
            </div>
          </div>

          {/* Operator Concentration */}
          <div className="space-y-3">
            <h3 className="text-xs font-semibold text-[#0F172A] pb-1.5 border-b border-[#E2E8F0]">
              Привязка карты к наполнителю
            </h3>
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <label className="text-xs text-[#475569]">Мин. чеков карты для анализа (≥)</label>
                <input
                  type="number"
                  min={2}
                  max={30}
                  value={rules.minSwipesForConcentration}
                  onChange={(e) =>
                    setField('minSwipesForConcentration', Math.max(2, Number(e.target.value) || 2))
                  }
                  className="w-20 px-2.5 py-1 text-xs font-mono text-right bg-[#F8FAFC] border border-[#E2E8F0] rounded-md"
                />
              </div>
              <div className="flex items-center justify-between gap-3">
                <label className="text-xs text-[#475569]">Доля у одного наполнителя (≥ %)</label>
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
                  className="w-20 px-2.5 py-1 text-xs font-mono text-right bg-[#F8FAFC] border border-[#E2E8F0] rounded-md"
                />
              </div>
              <div className="flex items-center justify-between gap-3">
                <label className="text-xs text-[#475569]">Отклонение наполнителя от среднего (≥ %)</label>
                <input
                  type="number"
                  min={110}
                  max={300}
                  value={rules.fillerDeviationPct}
                  onChange={(e) =>
                    setField('fillerDeviationPct', Math.max(110, Number(e.target.value) || 140))
                  }
                  className="w-20 px-2.5 py-1 text-xs font-mono text-right bg-[#F8FAFC] border border-[#E2E8F0] rounded-md"
                />
              </div>
            </div>
          </div>

          {/* Deep Night Activity */}
          <div className="space-y-3">
            <h3 className="text-xs font-semibold text-[#0F172A] pb-1.5 border-b border-[#E2E8F0]">
              Ночная активность
            </h3>
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <label className="text-xs text-[#475569]">Глубокая ночь (с часа — до часа)</label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={0}
                    max={23}
                    value={rules.deepNightStartHour}
                    onChange={(e) =>
                      setField('deepNightStartHour', Math.min(23, Math.max(0, Number(e.target.value) || 0)))
                    }
                    className="w-14 px-2 py-1 text-xs font-mono text-right bg-[#F8FAFC] border border-[#E2E8F0] rounded-md"
                  />
                  <span className="text-xs text-[#94A3B8]">—</span>
                  <input
                    type="number"
                    min={0}
                    max={23}
                    value={rules.deepNightEndHour}
                    onChange={(e) =>
                      setField('deepNightEndHour', Math.min(23, Math.max(0, Number(e.target.value) || 6)))
                    }
                    className="w-14 px-2 py-1 text-xs font-mono text-right bg-[#F8FAFC] border border-[#E2E8F0] rounded-md"
                  />
                </div>
              </div>
              <div className="flex items-center justify-between gap-3">
                <label className="text-xs text-[#475569]">Мин. ночных проведений карты (≥)</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={rules.minDeepNightSwipes}
                  onChange={(e) =>
                    setField('minDeepNightSwipes', Math.max(1, Number(e.target.value) || 2))
                  }
                  className="w-20 px-2.5 py-1 text-xs font-mono text-right bg-[#F8FAFC] border border-[#E2E8F0] rounded-md"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Whitelist & Tagged Cards Registry */}
      <section className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0]">
          <h2 className="text-sm font-semibold text-[#0F172A]">
            Белый список и помеченные карты ({taggedCards.length})
          </h2>
          <p className="text-xs text-[#64748B] mt-0.5">
            Добавляйте сюда карты корпоративных парков, такси или маршрутных перевозчиков, чтобы они не создавали ложных тревог
          </p>
        </div>

        <form
          onSubmit={handleAddCard}
          className="px-5 py-3.5 bg-[#F8FAFC] border-b border-[#E2E8F0] grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end"
        >
          <div className="sm:col-span-3">
            <label className="block text-[11px] font-medium text-[#64748B] mb-1">Номер карты</label>
            <input
              type="text"
              value={newCardNumber}
              onChange={(e) => setNewCardNumber(e.target.value)}
              placeholder="2020001000081"
              className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-[#E2E8F0] rounded-md"
            />
          </div>
          <div className="sm:col-span-3">
            <label className="block text-[11px] font-medium text-[#64748B] mb-1">Статус</label>
            <select
              value={newCardStatus}
              onChange={(e) => setNewCardStatus(e.target.value as CardStatus)}
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-md"
            >
              <option value="whitelist">Белый список (исключить из тревог)</option>
              <option value="watch">На контроле</option>
              <option value="abuse">Нарушение (блокировка)</option>
            </select>
          </div>
          <div className="sm:col-span-4">
            <label className="block text-[11px] font-medium text-[#64748B] mb-1">Комментарий</label>
            <input
              type="text"
              value={newCardComment}
              onChange={(e) => setNewCardComment(e.target.value)}
              placeholder="Например: Такси / Маршрутка №14 / Проверить камеры"
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-md"
            />
          </div>
          <div className="sm:col-span-2">
            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B] transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Добавить
            </button>
          </div>
          {formError && <p className="sm:col-span-12 text-xs text-[#DC2626]">{formError}</p>}
        </form>

        {taggedCards.length === 0 ? (
          <div className="px-5 py-8 text-center text-xs text-[#64748B]">
            Пока нет помеченных карт. Вы можете добавить карту выше или пометить её прямо в разделе «Карты и повторы».
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-[#64748B]">
                  <th className="py-2.5 px-5">Номер карты</th>
                  <th className="py-2.5 px-3">Статус</th>
                  <th className="py-2.5 px-3">Комментарий</th>
                  <th className="py-2.5 px-5 text-right">Управление</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] text-xs">
                {taggedCards.map((p) => (
                  <tr key={p.cardNumber} className="hover:bg-[#F8FAFC]">
                    <td className="py-2.5 px-5 font-mono font-semibold text-[#0F172A]">
                      <button
                        type="button"
                        onClick={() => onInspect({ type: 'card', cardNumber: p.cardNumber })}
                        className="hover:text-[#CA8A04] underline underline-offset-2"
                      >
                        {p.cardNumber}
                      </button>
                    </td>
                    <td className="py-2.5 px-3">
                      <CardStatusText status={p.status} />
                    </td>
                    <td className="py-2.5 px-3 text-[#475569]">{p.comment || '—'}</td>
                    <td className="py-2.5 px-5 text-right">
                      <button
                        type="button"
                        onClick={() => onDeleteCardProfile(p.cardNumber)}
                        className="inline-flex items-center gap-1 text-[#64748B] hover:text-[#DC2626]"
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
