import { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import {
  AuditAnalysis,
  CardProfile,
  CardStatus,
  InspectorTarget,
} from '../types/audit';
import {
  formatDecimal,
  formatDurationSec,
  formatInt,
  formatMoney,
  formatPct,
  formatShortDateTimeFromUtcMs,
} from '../lib/formatters';
import { CardStatusText, RiskLevelText, shiftTypeRuLabel } from './StatusText';
import { isBehaviorFlagCode } from '../lib/cardBehaviorAnalyzer';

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

  const cardNumber = target?.type === 'card' ? target.cardNumber : null;

  useEffect(() => {
    if (cardNumber) {
      setCommentDraft(cardProfiles[cardNumber]?.comment ?? '');
      setSavedNotice(false);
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
      <aside className="relative z-10 w-full max-w-2xl bg-white dark:bg-[#1B1F24] border-l border-[#D4DAE1] dark:border-[#3A414B] h-full flex flex-col">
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
                    <div>
                      <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">Наличные / сдача 5%</p>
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
                        Ночных: {cardSummary.deepNightSwipes}
                      </p>
                    </div>
                  </div>

                  {/* Automatic Behavioral Profile & Anomalies */}
                  {cardSummary.behavior && (
                    <div className="space-y-2 pb-5 border-b border-[#D4DAE1] dark:border-[#3A414B]">
                      <div className="flex items-baseline justify-between gap-3">
                        <h3 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                          Поведение карты
                        </h3>
                        <span className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] text-right">
                          {cardSummary.behavior.habitSummary}
                        </span>
                      </div>
                      {cardSummary.behavior.anomalies.length > 0 && (
                        <div className="space-y-1.5 pt-0.5">
                          {cardSummary.behavior.anomalies.map((a) => (
                            <div
                              key={a.code}
                              className="flex items-baseline justify-between gap-3 text-xs py-1"
                            >
                              <span
                                className={
                                  a.severity === 'high'
                                    ? 'font-semibold text-[#DC2626] dark:text-[#F87171] whitespace-nowrap'
                                    : 'font-semibold text-[#9A7B00] dark:text-[#E6C800] whitespace-nowrap'
                                }
                              >
                                {a.label}
                              </span>
                              <span className="text-[#5B6470] dark:text-[#A7B0BA] text-right">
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

                  {/* Operator Concentration Breakdown */}
                  {cardSummary.fillerBreakdown.length > 0 && (
                    <div className="space-y-2.5 pb-5 border-b border-[#D4DAE1] dark:border-[#3A414B]">
                      <h3 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                        Распределение по наполнителям
                      </h3>
                      <div className="space-y-2">
                        {cardSummary.fillerBreakdown.map((fb) => (
                          <div key={fb.fillerName} className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <button
                                type="button"
                                onClick={() =>
                                  onInspect({ type: 'filler', fillerName: fb.fillerName })
                                }
                                className="font-medium text-[#121417] dark:text-[#F3F5F7] hover:text-[#9A7B00] dark:hover:text-[#E6C800]"
                              >
                                {fb.fillerName}
                              </button>
                              <span className="font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                                {fb.count} чек. ({formatPct(fb.sharePct, 0)})
                              </span>
                            </div>
                            <div className="h-1.5 w-full bg-[#ECEFF2] dark:bg-[#23282F] rounded-full overflow-hidden">
                              <div
                                className="h-full bg-[#E6C800] rounded-full"
                                style={{ width: `${Math.min(100, fb.sharePct)}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Chronological Receipt Chain */}
                  <div className="space-y-2.5">
                    <h3 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                      Хронология проведений ({cardReceipts.length})
                    </h3>
                    <div className="border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg overflow-hidden">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-[#D4DAE1] dark:border-[#3A414B] bg-[#ECEFF2] dark:bg-[#23282F] text-[#5B6470] dark:text-[#A7B0BA] font-medium">
                            <th className="py-2 px-3">Время</th>
                            <th className="py-2 px-2 text-right">Интервал</th>
                            <th className="py-2 px-2">Наполнитель</th>
                            <th className="py-2 px-2 text-right">Сумма</th>
                            <th className="py-2 px-3 text-right">Сдача / Оплата</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#D4DAE1] dark:divide-[#2B313A]">
                          {cardReceipts.map((r) => {
                            const behaviorFlags = r.flags.filter((f) => isBehaviorFlagCode(f.code));
                            const hasHighBehavior = behaviorFlags.some((f) => f.severity === 'high');
                            const rowBg = r.isBehaviorAnomaly
                              ? hasHighBehavior
                                ? 'bg-[#FEE2E2]/45 dark:bg-[#F87171]/[0.09] hover:bg-[#FEE2E2]/70 dark:hover:bg-[#F87171]/[0.14]'
                                : 'bg-[#FEF3C7]/45 dark:bg-[#E6C800]/[0.08] hover:bg-[#FEF3C7]/70 dark:hover:bg-[#E6C800]/[0.13]'
                              : 'hover:bg-[#F4F5F7] dark:hover:bg-[#23282F]';
                            return (
                            <tr key={r.id} className={rowBg}>
                              <td className="py-2 px-3 font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] whitespace-nowrap">
                                {formatShortDateTimeFromUtcMs(r.timestampMs)}
                                <div className="text-[10px] text-[#7A8491] dark:text-[#7B8591]">№ {r.docNumber}</div>
                                {behaviorFlags.length > 0 && (
                                  <div
                                    className={`text-[10px] font-sans font-medium mt-0.5 ${
                                      hasHighBehavior
                                        ? 'text-[#DC2626] dark:text-[#F87171]'
                                        : 'text-[#9A7B00] dark:text-[#E6C800]'
                                    }`}
                                  >
                                    {behaviorFlags.map((f) => f.label).join(' · ')}
                                  </div>
                                )}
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
                              <td className="py-2 px-2 whitespace-nowrap">
                                <div className="text-[#121417] dark:text-[#F3F5F7]">
                                  {r.fillerName || <span className="text-[#7A8491] dark:text-[#7B8591]">Нет в табеле</span>}
                                </div>
                                <div className="text-[10px] text-[#7A8491] dark:text-[#7B8591]">
                                  {shiftTypeRuLabel(r.shiftType, r.shiftLabel)}
                                  {r.machinistName ? ` · ${r.machinistName}` : ''}
                                </div>
                              </td>
                              <td className="py-2 px-2 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] whitespace-nowrap">
                                {formatMoney(r.amount)}
                              </td>
                              <td className="py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                                <div
                                  className={
                                    r.isCashExactDiscount
                                      ? 'text-[#9A7B00] dark:text-[#E6C800] font-semibold'
                                      : 'text-[#5B6470] dark:text-[#A7B0BA]'
                                  }
                                >
                                  {formatMoney(r.change)}
                                  {r.isCashExactDiscount ? ' (5%)' : ''}
                                </div>
                                <div className="text-[10px] text-[#7A8491] dark:text-[#7B8591] font-sans">
                                  {r.paymentTypeRaw}
                                </div>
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
                  <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] tabular-nums">
                    Нал. 5%: {fillerSummary.cashExactDiscountCount} (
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
                <div>
                  <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">Быстрых / Нал. 5%</p>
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
