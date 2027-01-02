import { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import {
  AuditAnalysis,
  CardProfile,
  CardStatus,
  InspectorTarget,
  RiskFlag,
} from '../types/audit';
import {
  formatDecimal,
  formatDurationSec,
  formatInt,
  formatMoney,
  formatPct,
  formatShortDateTimeFromUtcMs,
  isoToRuDate,
  toIsoDateFromUtcMs,
} from '../lib/formatters';
import { CardStatusText, RiskLevelText, shiftTypeRuLabel } from './StatusText';
import { isBehaviorFlagCode } from '../lib/cardBehaviorAnalyzer';
import { CardDossierCharts } from './CardDossierCharts';

const CASH_DISCOUNT_HINT =
  'Клиент внёс полную сумму наличными без скидки, а кассир провёл карту 5% — поэтому сдача по кассе совпала со скидкой';

function formatDeviationHashtag(code: string, label: string): string {
  switch (code) {
    case 'behavior_time':
      return '#нетипичное время';
    case 'behavior_frequency':
      return '#сбой частоты';
    case 'behavior_payment':
      return '#нетипичные наличные';
    case 'behavior_cashier': {
      const low = label.toLowerCase();
      if (low.includes('частота')) return '#частота у кассира';
      if (low.includes('перекос')) return '#перекос по кассиру';
      if (low.includes('сквозная')) return '#сквозная карта';
      return '#нетипичный кассир';
    }
    case 'rapid_repeat':
      return '#быстрый повтор';
    default:
      return `#${label.toLowerCase()}`;
  }
}

interface InspectorDrawerProps {
  target: InspectorTarget;
  analysis: AuditAnalysis;
  cardProfiles: Record<string, CardProfile>;
  onClose: () => void;
  onInspect: (next: InspectorTarget) => void;
  onUpdateCardProfile: (cardNumber: string, status: CardStatus, comment: string) => void;
}

export function InspectorDrawer({
  target,
  analysis,
  cardProfiles,
  onClose,
  onInspect,
  onUpdateCardProfile,
}: InspectorDrawerProps) {
  const [commentDraft, setCommentDraft] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);
  const [selectedIsoDate, setSelectedIsoDate] = useState<string | null>(null);

  const cardNumber = target?.type === 'card' ? target.cardNumber : null;

  useEffect(() => {
    if (cardNumber) {
      setCommentDraft(cardProfiles[cardNumber]?.comment ?? '');
      setSavedNotice(false);
      setSelectedIsoDate(null);
    }
  }, [cardNumber, cardProfiles]);

  useEffect(() => {
    if (!target) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [target, onClose]);

  const cardSummary = useMemo(() => {
    if (target?.type !== 'card') return null;
    return analysis.cards.find((c) => c.cardNumber === target.cardNumber) ?? null;
  }, [target, analysis.cards]);

  const cardReceipts = useMemo(() => {
    if (target?.type !== 'card') return [];
    return analysis.receipts.filter((r) => r.cardNumber === target.cardNumber);
  }, [target, analysis.receipts]);

  const visibleCardReceipts = useMemo(() => {
    if (!selectedIsoDate) return cardReceipts;
    return cardReceipts.filter((r) => toIsoDateFromUtcMs(r.timestampMs) === selectedIsoDate);
  }, [cardReceipts, selectedIsoDate]);

  const fillerSummary = useMemo(() => {
    if (target?.type !== 'filler') return null;
    return analysis.fillers.find((f) => f.fillerName === target.fillerName) ?? null;
  }, [target, analysis.fillers]);

  const shiftSummary = useMemo(() => {
    if (target?.type !== 'shift') return null;
    return analysis.shifts.find((s) => s.shiftKey === target.shiftKey) ?? null;
  }, [target, analysis.shifts]);

  const shiftReceipts = useMemo(() => {
    if (target?.type !== 'shift') return [];
    return analysis.receipts.filter((r) => r.shiftKey === target.shiftKey);
  }, [target, analysis.receipts]);

  if (!target) return null;

  const currentStatus: CardStatus = cardNumber
    ? cardProfiles[cardNumber]?.status ?? 'normal'
    : 'normal';

  const handleSaveComment = () => {
    if (!cardNumber) return;
    onUpdateCardProfile(cardNumber, currentStatus, commentDraft.trim());
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-[#121417]/35 dark:bg-black/70 backdrop-blur-[1px]">
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <aside className="relative z-10 w-full max-w-3xl bg-white dark:bg-[#1B1F24] border-l border-[#D4DAE1] dark:border-[#3A414B] h-full flex flex-col">
        {/* Drawer Header */}
        <div className="px-6 py-4 bg-white dark:bg-[#23282F] border-b border-[#D4DAE1] dark:border-[#3A414B] flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0">
            {target.type === 'card' && (
              <>
                <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">Разбор дисконтной карты</p>
                <div className="flex items-center gap-3 mt-0.5">
                  <h2 className="text-lg font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                    {target.cardNumber}
                  </h2>
                  {cardSummary && <RiskLevelText level={cardSummary.riskLevel} />}
                </div>
              </>
            )}

            {target.type === 'filler' && (
              <>
                <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">Карточка наполнителя</p>
                <div className="flex items-center gap-3 mt-0.5">
                  <h2 className="text-lg font-bold text-[#121417] dark:text-[#F3F5F7] truncate">
                    {target.fillerName}
                  </h2>
                  {fillerSummary && <RiskLevelText level={fillerSummary.riskLevel} />}
                </div>
              </>
            )}

            {target.type === 'shift' && shiftSummary && (
              <>
                <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">Разбор смены</p>
                <div className="flex items-center gap-2.5 mt-0.5 flex-wrap">
                  <h2 className="text-lg font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                    {shiftSummary.dateStr}
                  </h2>
                  <span className="text-sm font-semibold text-[#5B6470] dark:text-[#A7B0BA]">
                    · {shiftTypeRuLabel(shiftSummary.shiftType, shiftSummary.shiftLabel)}
                  </span>
                  <RiskLevelText level={shiftSummary.riskLevel} />
                </div>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть панель разбора"
            className="p-1.5 text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] hover:bg-[#ECEFF2] dark:hover:bg-[#2C333C] rounded-md transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* CARD INSPECTOR */}
          {target.type === 'card' && (
            <>
              {/* Status & Comment Control */}
              <div className="space-y-3 pb-5 border-b border-[#D4DAE1] dark:border-[#3A414B]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">Статус карты</span>
                  <div className="inline-flex items-center gap-1 p-1 bg-[#ECEFF2] dark:bg-[#121417] rounded-lg">
                    {(
                      [
                        ['normal', 'Обычная'],
                        ['whitelist', 'Белый список'],
                        ['watch', 'На контроле'],
                        ['abuse', 'Нарушение'],
                      ] as const
                    ).map(([st, label]) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => onUpdateCardProfile(target.cardNumber, st, commentDraft.trim())}
                        className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                          currentStatus === st
                            ? 'bg-[#E6C800] text-[#121417] shadow-xs'
                            : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={commentDraft}
                    onChange={(e) => setCommentDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSaveComment();
                    }}
                    placeholder="Комментарий (например: Такси / Карманная карта — проверить камеры)..."
                    className="flex-1 px-3 py-1.5 text-xs text-[#121417] dark:text-[#F3F5F7] placeholder:text-[#7A8491] dark:placeholder:text-[#7B8591] bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md focus:outline-none focus:border-[#E6C800]"
                  />
                  <button
                    type="button"
                    onClick={handleSaveComment}
                    className="px-3 py-1.5 text-xs font-semibold bg-[#E6C800] hover:bg-[#F2D829] text-[#121417] rounded-md transition-colors whitespace-nowrap"
                  >
                    {savedNotice ? 'Сохранено' : 'Сохранить'}
                  </button>
                </div>
              </div>

              {cardSummary ? (
                <>
                  {/* Card Metrics */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pb-5 border-b border-[#D4DAE1] dark:border-[#3A414B]">
                    <div>
                      <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">Всего проведений</p>
                      <p className="text-lg font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                        {cardSummary.totalSwipes}
                      </p>
                      <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] tabular-nums">
                        Макс/смена: {cardSummary.maxSwipesInShift}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">Мин. интервал</p>
                      <p className="text-lg font-bold font-mono tabular-nums text-[#DC2626] dark:text-[#F87171]">
                        {formatDurationSec(cardSummary.minGapSec)}
                      </p>
                      <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] tabular-nums">
                        Быстрых: {cardSummary.rapidRepeatCount}
                      </p>
                    </div>
                    <div title={CASH_DISCOUNT_HINT}>
                      <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">Нал. / сдача = скидке</p>
                      <p className="text-lg font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                        {cardSummary.cashSwipes} / {cardSummary.cashExactDiscountCount}
                      </p>
                      <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] tabular-nums">
                        Доля нал.: {formatPct(cardSummary.cashSharePct, 0)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">Сумма скидок</p>
                      <p className="text-lg font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                        {formatMoney(cardSummary.totalDiscount)}
                      </p>
                      <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] tabular-nums">
                        Смен: {cardSummary.uniqueShiftsCount} · Дней: {cardSummary.uniqueDaysCount}
                      </p>
                    </div>
                  </div>

                  {/* Automatic Normal Behavior Profile & Deviations */}
                  {cardSummary.behavior && (
                    <div className="rounded-lg border border-[#D4DAE1] dark:border-[#3A414B] bg-[#F8F9FB] dark:bg-[#23282F]/60 p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between gap-3">
                        <h3 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                          Обычное поведение карты
                        </h3>
                        {cardSummary.status === 'whitelist' ? (
                          <span className="text-[11px] font-medium text-[#2E8B3C] dark:text-[#46B958]">
                            Белый список
                          </span>
                        ) : cardSummary.behavior.anomalies.length > 0 ? (
                          <span
                            className={`text-[11px] font-semibold ${
                              cardSummary.behavior.anomalies.some((a) => a.severity === 'high')
                                ? 'text-[#DC2626] dark:text-[#F87171]'
                                : 'text-[#9A7B00] dark:text-[#E6C800]'
                            }`}
                          >
                            Отклонений: {cardSummary.behavior.anomalies.length}
                          </span>
                        ) : cardSummary.totalSwipes >= 4 ? (
                          <span className="text-[11px] font-medium text-[#2E8B3C] dark:text-[#46B958]">
                            Без отклонений
                          </span>
                        ) : null}
                      </div>

                      <p className="text-xs leading-relaxed text-[#121417] dark:text-[#F3F5F7]">
                        {cardSummary.behavior.habitSummary}
                      </p>

                      {cardSummary.behavior.anomalies.length > 0 && (
                        <div className="space-y-2 pt-2.5 border-t border-[#D4DAE1]/80 dark:border-[#3A414B]/80">
                          {cardSummary.behavior.anomalies.map((a) => (
                            <div
                              key={a.code}
                              className="flex flex-wrap sm:flex-nowrap items-baseline justify-between gap-2 text-xs"
                            >
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium whitespace-nowrap shrink-0 border ${
                                  a.severity === 'high'
                                    ? 'bg-[#FEE2E2] dark:bg-[#F87171]/15 text-[#B91C1C] dark:text-[#FCA5A5] border-[#FECACA] dark:border-[#F87171]/30'
                                    : 'bg-[#FEF3C7] dark:bg-[#E6C800]/15 text-[#92400E] dark:text-[#FDE047] border-[#FDE68A] dark:border-[#E6C800]/30'
                                }`}
                              >
                                {formatDeviationHashtag(a.code, a.label)}
                              </span>
                              <span className="text-[#5B6470] dark:text-[#A7B0BA] sm:text-right leading-snug">
                                {a.detail}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Triggered Threshold Rules (excluding behavioral flags already shown above) */}
                  {(() => {
                    const ruleFlags = cardSummary.flags.filter(
                      (f) => !isBehaviorFlagCode(f.code)
                    );
                    if (ruleFlags.length === 0) return null;
                    return (
                      <div className="space-y-2 pb-5 border-b border-[#D4DAE1] dark:border-[#3A414B]">
                        <h3 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                          Сработавшие правила
                        </h3>
                        <div className="space-y-1.5">
                          {ruleFlags.map((f) => (
                            <div
                              key={f.code}
                              className="flex items-baseline justify-between gap-3 text-xs py-1"
                            >
                              <span
                                className={
                                  f.severity === 'high'
                                    ? 'font-semibold text-[#DC2626] dark:text-[#F87171]'
                                    : 'font-semibold text-[#9A7B00] dark:text-[#E6C800]'
                                }
                              >
                                {f.label}
                              </span>
                              <span className="text-[#5B6470] dark:text-[#A7B0BA] text-right">
                                {f.detail}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })()}

                  {/* Visual Dossier: Activity Calendar, Payments, Time of Day, Cashiers */}
                  {cardReceipts.length > 0 && (
                    <CardDossierCharts
                      cardSummary={cardSummary}
                      cardReceipts={cardReceipts}
                      selectedIsoDate={selectedIsoDate}
                      onSelectIsoDate={setSelectedIsoDate}
                      onSelectFiller={(fillerName) =>
                        onInspect({ type: 'filler', fillerName })
                      }
                    />
                  )}

                  {/* Chronological Receipt Chain */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                        {selectedIsoDate
                          ? `Хронология за ${isoToRuDate(selectedIsoDate)} (${visibleCardReceipts.length} из ${cardReceipts.length})`
                          : `Хронология проведений (${cardReceipts.length})`}
                      </h3>
                      {selectedIsoDate && (
                        <button
                          type="button"
                          onClick={() => setSelectedIsoDate(null)}
                          className="text-xs font-medium text-[#9A7B00] dark:text-[#E6C800] hover:underline whitespace-nowrap"
                        >
                          Показать все дни
                        </button>
                      )}
                    </div>
                    <div className="border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-[#D4DAE1] dark:border-[#3A414B] bg-[#ECEFF2] dark:bg-[#23282F] text-[#5B6470] dark:text-[#A7B0BA] font-medium">
                            <th className="py-2 px-3">Время</th>
                            <th className="py-2 px-2 text-right">Интервал</th>
                            <th className="py-2 px-2">Наполнитель</th>
                            <th className="py-2 px-2 text-right">Сумма</th>
                            <th className="py-2 px-2 text-right">Оплата / Сдача</th>
                            <th className="py-2 px-3">Отклонения</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#D4DAE1] dark:divide-[#2B313A]">
                          {visibleCardReceipts.map((r) => {
                            const rowTags: RiskFlag[] =
                              r.cardStatus === 'whitelist'
                                ? []
                                : r.flags.filter(
                                    (f) => isBehaviorFlagCode(f.code) || f.code === 'rapid_repeat'
                                  );
                            const hasHighTag = rowTags.some((f) => f.severity === 'high');
                            const rowBg =
                              rowTags.length > 0
                                ? hasHighTag
                                  ? 'bg-[#FEE2E2]/40 dark:bg-[#F87171]/[0.08] hover:bg-[#FEE2E2]/65 dark:hover:bg-[#F87171]/[0.13]'
                                  : 'bg-[#FEF3C7]/40 dark:bg-[#E6C800]/[0.07] hover:bg-[#FEF3C7]/65 dark:hover:bg-[#E6C800]/[0.12]'
                                : 'hover:bg-[#F4F5F7] dark:hover:bg-[#23282F]';
                            return (
                              <tr key={r.id} className={rowBg}>
                                <td className="py-2 px-3 font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] whitespace-nowrap align-top">
                                  {formatShortDateTimeFromUtcMs(r.timestampMs)}
                                  <div className="text-[10px] text-[#7A8491] dark:text-[#7B8591]">
                                    № {r.docNumber}
                                  </div>
                                </td>
                                <td className="py-2 px-2 text-right font-mono tabular-nums whitespace-nowrap align-top">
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
                                <td className="py-2 px-2 whitespace-nowrap align-top">
                                  <div className="text-[#121417] dark:text-[#F3F5F7]">
                                    {r.fillerName || (
                                      <span className="text-[#7A8491] dark:text-[#7B8591]">
                                        Нет в табеле
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[10px] text-[#7A8491] dark:text-[#7B8591]">
                                    {shiftTypeRuLabel(r.shiftType, r.shiftLabel)}
                                    {r.machinistName ? ` · ${r.machinistName}` : ''}
                                  </div>
                                </td>
                                <td className="py-2 px-2 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] whitespace-nowrap align-top">
                                  {formatMoney(r.amount)}
                                </td>
                                <td
                                  className="py-2 px-2 text-right font-mono tabular-nums whitespace-nowrap align-top"
                                  title={r.isCashExactDiscount ? CASH_DISCOUNT_HINT : undefined}
                                >
                                  <div
                                    className={
                                      r.isCashExactDiscount
                                        ? 'text-[#9A7B00] dark:text-[#E6C800] font-semibold'
                                        : 'text-[#5B6470] dark:text-[#A7B0BA]'
                                    }
                                  >
                                    {formatMoney(r.change)}
                                  </div>
                                  <div className="text-[10px] text-[#7A8491] dark:text-[#7B8591] font-sans">
                                    {r.paymentTypeRaw}
                                    {r.isCashExactDiscount ? ' · сдача = скидке' : ''}
                                  </div>
                                </td>
                                <td className="py-2 px-3 align-top">
                                  {rowTags.length > 0 ? (
                                    <div className="flex flex-wrap gap-1">
                                      {rowTags.map((f) => (
                                        <span
                                          key={f.code}
                                          title={f.detail}
                                          className={`inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-medium whitespace-nowrap border ${
                                            f.severity === 'high'
                                              ? 'bg-[#FEE2E2] dark:bg-[#F87171]/15 text-[#B91C1C] dark:text-[#FCA5A5] border-[#FECACA] dark:border-[#F87171]/30'
                                              : 'bg-[#FEF3C7] dark:bg-[#E6C800]/15 text-[#92400E] dark:text-[#FDE047] border-[#FDE68A] dark:border-[#E6C800]/30'
                                          }`}
                                        >
                                          {formatDeviationHashtag(f.code, f.label)}
                                        </span>
                                      ))}
                                    </div>
                                  ) : (
                                    <span className="text-[#BFC7D1] dark:text-[#3A414B]">—</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              ) : (
                <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                  В текущем открытом отчёте операций по карте {target.cardNumber} нет. Статус и комментарий сохранены в справочнике.
                </p>
              )}
            </>
          )}

          {/* FILLER INSPECTOR */}
          {target.type === 'filler' && fillerSummary && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pb-5 border-b border-[#D4DAE1] dark:border-[#3A414B]">
                <div>
                  <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">Смен (д/н)</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                    {fillerSummary.shiftsCount}
                  </p>
                  <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                    Дн: {fillerSummary.dayShiftsCount} · Нч:{' '}
                    {fillerSummary.nightShiftsCount + fillerSummary.customShiftsCount}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">Проведений</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                    {formatInt(fillerSummary.receiptCount)}
                  </p>
                  <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] tabular-nums">
                    Ср./смену: {formatDecimal(fillerSummary.avgReceiptsPerShift, 1)}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">Быстрых повторов</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-[#DC2626] dark:text-[#F87171]">
                    {fillerSummary.rapidRepeatCount}
                  </p>
                  <p
                    className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] tabular-nums"
                    title={CASH_DISCOUNT_HINT}
                  >
                    Сдача = скидке: {fillerSummary.cashExactDiscountCount} (
                    {formatPct(fillerSummary.cashExactDiscountSharePct, 0)})
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">Сумма скидок</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                    {formatMoney(fillerSummary.totalDiscount)}
                  </p>
                  <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] tabular-nums">
                    Уник. карт: {fillerSummary.uniqueCardsCount}
                  </p>
                </div>
              </div>

              {/* Top cards in this filler's shifts */}
              <div className="space-y-2.5 pb-5 border-b border-[#D4DAE1] dark:border-[#3A414B]">
                <h3 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                  Самые частые карты в сменах наполнителя
                </h3>
                <div className="border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg overflow-hidden">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#D4DAE1] dark:border-[#3A414B] bg-[#ECEFF2] dark:bg-[#23282F] text-[#5B6470] dark:text-[#A7B0BA] font-medium">
                        <th className="py-2 px-3">Карта</th>
                        <th className="py-2 px-3 text-right">Проведений</th>
                        <th className="py-2 px-3 text-right">Скидка</th>
                        <th className="py-2 px-3 text-right">Статус</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#D4DAE1] dark:divide-[#2B313A]">
                      {fillerSummary.topCards.map((tc) => (
                        <tr
                          key={tc.cardNumber}
                          onClick={() => onInspect({ type: 'card', cardNumber: tc.cardNumber })}
                          className="hover:bg-[#F4F5F7] dark:hover:bg-[#23282F] cursor-pointer"
                        >
                          <td className="py-2 px-3 font-mono font-semibold text-[#121417] dark:text-[#F3F5F7]">
                            {tc.cardNumber}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7]">
                            {tc.count}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                            {formatMoney(tc.discount)}
                          </td>
                          <td className="py-2 px-3 text-right">
                            <CardStatusText status={tc.status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Filler's Shifts */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                  Смены наполнителя ({fillerSummary.shifts.length})
                </h3>
                <div className="border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg overflow-hidden">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#D4DAE1] dark:border-[#3A414B] bg-[#ECEFF2] dark:bg-[#23282F] text-[#5B6470] dark:text-[#A7B0BA] font-medium">
                        <th className="py-2 px-3">Дата · Смена</th>
                        <th className="py-2 px-3">Машинист</th>
                        <th className="py-2 px-2 text-right">Чеков</th>
                        <th className="py-2 px-2 text-right">Повторы</th>
                        <th className="py-2 px-3 text-right">Скидка</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#D4DAE1] dark:divide-[#2B313A]">
                      {fillerSummary.shifts.map((s) => (
                        <tr
                          key={s.shiftKey}
                          onClick={() => onInspect({ type: 'shift', shiftKey: s.shiftKey })}
                          className="hover:bg-[#F4F5F7] dark:hover:bg-[#23282F] cursor-pointer"
                        >
                          <td className="py-2 px-3 whitespace-nowrap">
                            <span className="font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">{s.dateStr}</span>
                            <span className="mx-1.5 text-[#BFC7D1] dark:text-[#3A414B]">·</span>
                            <span className="text-[#5B6470] dark:text-[#A7B0BA]">
                              {shiftTypeRuLabel(s.shiftType, s.shiftLabel)}
                            </span>
                          </td>
                          <td className="py-2 px-3 text-[#5B6470] dark:text-[#A7B0BA] whitespace-nowrap">
                            {s.machinistName || '—'}
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7]">
                            {s.receiptCount}
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums text-[#DC2626] dark:text-[#F87171]">
                            {s.rapidRepeatCount}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                            {formatMoney(s.totalDiscount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {/* SHIFT INSPECTOR */}
          {target.type === 'shift' && shiftSummary && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pb-5 border-b border-[#D4DAE1] dark:border-[#3A414B]">
                <div>
                  <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">Наполнитель</p>
                  <p className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7] mt-0.5">
                    {shiftSummary.fillerName || 'Не назначен'}
                  </p>
                  <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                    Маш.: {shiftSummary.machinistName || '—'}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">Чеков / Уник. карт</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                    {shiftSummary.receiptCount} / {shiftSummary.uniqueCardsCount}
                  </p>
                  <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] tabular-nums">
                    Повторов: {shiftSummary.repeatSwipesCount}
                  </p>
                </div>
                <div title={CASH_DISCOUNT_HINT}>
                  <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">Быстрых / Сдача = скидке</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-[#DC2626] dark:text-[#F87171]">
                    {shiftSummary.rapidRepeatCount} / {shiftSummary.cashExactDiscountCount}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">Сумма скидок</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                    {formatMoney(shiftSummary.totalDiscount)}
                  </p>
                </div>
              </div>

              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                  Чеки смены ({shiftReceipts.length})
                </h3>
                <div className="border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg overflow-hidden">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#D4DAE1] dark:border-[#3A414B] bg-[#ECEFF2] dark:bg-[#23282F] text-[#5B6470] dark:text-[#A7B0BA] font-medium">
                        <th className="py-2 px-3">Время</th>
                        <th className="py-2 px-3">Карта</th>
                        <th className="py-2 px-2 text-right">Сумма</th>
                        <th className="py-2 px-2 text-right">Интервал</th>
                        <th className="py-2 px-3 text-right">Риск</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#D4DAE1] dark:divide-[#2B313A]">
                      {shiftReceipts.map((r) => (
                        <tr
                          key={r.id}
                          onClick={() => onInspect({ type: 'card', cardNumber: r.cardNumber })}
                          className="hover:bg-[#F4F5F7] dark:hover:bg-[#23282F] cursor-pointer"
                        >
                          <td className="py-2 px-3 font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] whitespace-nowrap">
                            {formatShortDateTimeFromUtcMs(r.timestampMs)}
                          </td>
                          <td className="py-2 px-3 font-mono font-semibold text-[#121417] dark:text-[#F3F5F7]">
                            {r.cardNumber}
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                            {formatMoney(r.amount)}
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums whitespace-nowrap">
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
                          <td className="py-2 px-3 text-right">
                            <RiskLevelText level={r.riskLevel} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
