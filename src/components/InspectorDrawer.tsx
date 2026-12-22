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
    <div className="fixed inset-0 z-50 flex justify-end bg-[#0F172A]/25">
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <aside className="relative z-10 w-full max-w-2xl bg-white border-l border-[#E2E8F0] h-full flex flex-col">
        {/* Drawer Header */}
        <div className="px-6 py-4 border-b border-[#E2E8F0] flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0">
            {target.type === 'card' && (
              <>
                <p className="text-xs text-[#64748B]">Разбор дисконтной карты</p>
                <div className="flex items-center gap-3 mt-0.5">
                  <h2 className="text-lg font-bold font-mono tabular-nums text-[#0F172A]">
                    {target.cardNumber}
                  </h2>
                  {cardSummary && <RiskLevelText level={cardSummary.riskLevel} />}
                </div>
              </>
            )}

            {target.type === 'filler' && (
              <>
                <p className="text-xs text-[#64748B]">Карточка наполнителя</p>
                <div className="flex items-center gap-3 mt-0.5">
                  <h2 className="text-lg font-bold text-[#0F172A] truncate">
                    {target.fillerName}
                  </h2>
                  {fillerSummary && <RiskLevelText level={fillerSummary.riskLevel} />}
                </div>
              </>
            )}

            {target.type === 'shift' && shiftSummary && (
              <>
                <p className="text-xs text-[#64748B]">Разбор смены</p>
                <div className="flex items-center gap-2.5 mt-0.5 flex-wrap">
                  <h2 className="text-lg font-bold font-mono tabular-nums text-[#0F172A]">
                    {shiftSummary.dateStr}
                  </h2>
                  <span className="text-sm font-semibold text-[#475569]">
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
            className="p-1.5 text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] rounded-md transition-colors"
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
              <div className="space-y-3 pb-5 border-b border-[#E2E8F0]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#0F172A]">Статус карты</span>
                  <div className="inline-flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg">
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
                        className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                          currentStatus === st
                            ? 'bg-white text-[#0F172A] shadow-xs'
                            : 'text-[#64748B] hover:text-[#0F172A]'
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
                    className="flex-1 px-3 py-1.5 text-xs bg-[#F8FAFC] border border-[#E2E8F0] rounded-md focus:outline-none focus:border-[#0F172A]"
                  />
                  <button
                    type="button"
                    onClick={handleSaveComment}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B] transition-colors whitespace-nowrap"
                  >
                    {savedNotice ? 'Сохранено' : 'Сохранить'}
                  </button>
                </div>
              </div>

              {cardSummary ? (
                <>
                  {/* Card Metrics */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pb-5 border-b border-[#E2E8F0]">
                    <div>
                      <p className="text-[11px] text-[#64748B]">Всего проведений</p>
                      <p className="text-lg font-bold font-mono tabular-nums text-[#0F172A]">
                        {cardSummary.totalSwipes}
                      </p>
                      <p className="text-[11px] text-[#64748B] tabular-nums">
                        Макс/смена: {cardSummary.maxSwipesInShift}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#64748B]">Мин. интервал</p>
                      <p className="text-lg font-bold font-mono tabular-nums text-[#DC2626]">
                        {formatDurationSec(cardSummary.minGapSec)}
                      </p>
                      <p className="text-[11px] text-[#64748B] tabular-nums">
                        Быстрых: {cardSummary.rapidRepeatCount}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#64748B]">Наличные / сдача 5%</p>
                      <p className="text-lg font-bold font-mono tabular-nums text-[#0F172A]">
                        {cardSummary.cashSwipes} / {cardSummary.cashExactDiscountCount}
                      </p>
                      <p className="text-[11px] text-[#64748B] tabular-nums">
                        Доля нал.: {formatPct(cardSummary.cashSharePct, 0)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#64748B]">Сумма скидок</p>
                      <p className="text-lg font-bold font-mono tabular-nums text-[#0F172A]">
                        {formatMoney(cardSummary.totalDiscount)}
                      </p>
                      <p className="text-[11px] text-[#64748B] tabular-nums">
                        Ночных: {cardSummary.deepNightSwipes}
                      </p>
                    </div>
                  </div>

                  {/* Triggered Flags */}
                  {cardSummary.flags.length > 0 && (
                    <div className="space-y-2 pb-5 border-b border-[#E2E8F0]">
                      <h3 className="text-xs font-semibold text-[#0F172A]">Сработавшие правила</h3>
                      <div className="space-y-1.5">
                        {cardSummary.flags.map((f) => (
                          <div
                            key={f.code}
                            className="flex items-baseline justify-between gap-3 text-xs py-1"
                          >
                            <span
                              className={
                                f.severity === 'high'
                                  ? 'font-semibold text-[#DC2626]'
                                  : 'font-semibold text-[#D97706]'
                              }
                            >
                              {f.label}
                            </span>
                            <span className="text-[#475569] text-right">{f.detail}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Operator Concentration Breakdown */}
                  {cardSummary.fillerBreakdown.length > 0 && (
                    <div className="space-y-2.5 pb-5 border-b border-[#E2E8F0]">
                      <h3 className="text-xs font-semibold text-[#0F172A]">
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
                                className="font-medium text-[#0F172A] hover:text-[#CA8A04]"
                              >
                                {fb.fillerName}
                              </button>
                              <span className="font-mono tabular-nums text-[#475569]">
                                {fb.count} чек. ({formatPct(fb.sharePct, 0)})
                              </span>
                            </div>
                            <div className="h-1.5 w-full bg-[#F1F5F9] rounded-full overflow-hidden">
                              <div
                                className="h-full bg-[#0F172A] rounded-full"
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
                    <h3 className="text-xs font-semibold text-[#0F172A]">
                      Хронология проведений ({cardReceipts.length})
                    </h3>
                    <div className="border border-[#E2E8F0] rounded-lg overflow-hidden">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B] font-medium">
                            <th className="py-2 px-3">Время</th>
                            <th className="py-2 px-2 text-right">Интервал</th>
                            <th className="py-2 px-2">Наполнитель</th>
                            <th className="py-2 px-2 text-right">Сумма</th>
                            <th className="py-2 px-3 text-right">Сдача / Оплата</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E2E8F0]">
                          {cardReceipts.map((r) => (
                            <tr key={r.id} className="hover:bg-[#F8FAFC]">
                              <td className="py-2 px-3 font-mono tabular-nums text-[#0F172A] whitespace-nowrap">
                                {formatShortDateTimeFromUtcMs(r.timestampMs)}
                                <div className="text-[10px] text-[#94A3B8]">№ {r.docNumber}</div>
                              </td>
                              <td className="py-2 px-2 text-right font-mono tabular-nums whitespace-nowrap">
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
                              <td className="py-2 px-2 whitespace-nowrap">
                                <div className="text-[#0F172A]">
                                  {r.fillerName || <span className="text-[#94A3B8]">Нет в табеле</span>}
                                </div>
                                <div className="text-[10px] text-[#94A3B8]">
                                  {shiftTypeRuLabel(r.shiftType, r.shiftLabel)}
                                  {r.machinistName ? ` · ${r.machinistName}` : ''}
                                </div>
                              </td>
                              <td className="py-2 px-2 text-right font-mono tabular-nums text-[#0F172A] whitespace-nowrap">
                                {formatMoney(r.amount)}
                              </td>
                              <td className="py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                                <div
                                  className={
                                    r.isCashExactDiscount
                                      ? 'text-[#D97706] font-semibold'
                                      : 'text-[#64748B]'
                                  }
                                >
                                  {formatMoney(r.change)}
                                  {r.isCashExactDiscount ? ' (5%)' : ''}
                                </div>
                                <div className="text-[10px] text-[#94A3B8] font-sans">
                                  {r.paymentTypeRaw}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              ) : (
                <p className="text-xs text-[#64748B]">
                  В текущем открытом отчёте операций по карте {target.cardNumber} нет. Статус и комментарий сохранены в справочнике.
                </p>
              )}
            </>
          )}

          {/* FILLER INSPECTOR */}
          {target.type === 'filler' && fillerSummary && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pb-5 border-b border-[#E2E8F0]">
                <div>
                  <p className="text-[11px] text-[#64748B]">Смен (д/н)</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-[#0F172A]">
                    {fillerSummary.shiftsCount}
                  </p>
                  <p className="text-[11px] text-[#64748B]">
                    Дн: {fillerSummary.dayShiftsCount} · Нч:{' '}
                    {fillerSummary.nightShiftsCount + fillerSummary.customShiftsCount}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#64748B]">Проведений</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-[#0F172A]">
                    {formatInt(fillerSummary.receiptCount)}
                  </p>
                  <p className="text-[11px] text-[#64748B] tabular-nums">
                    Ср./смену: {formatDecimal(fillerSummary.avgReceiptsPerShift, 1)}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#64748B]">Быстрых повторов</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-[#DC2626]">
                    {fillerSummary.rapidRepeatCount}
                  </p>
                  <p className="text-[11px] text-[#64748B] tabular-nums">
                    Нал. 5%: {fillerSummary.cashExactDiscountCount} (
                    {formatPct(fillerSummary.cashExactDiscountSharePct, 0)})
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#64748B]">Сумма скидок</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-[#0F172A]">
                    {formatMoney(fillerSummary.totalDiscount)}
                  </p>
                  <p className="text-[11px] text-[#64748B] tabular-nums">
                    Уник. карт: {fillerSummary.uniqueCardsCount}
                  </p>
                </div>
              </div>

              {/* Top cards in this filler's shifts */}
              <div className="space-y-2.5 pb-5 border-b border-[#E2E8F0]">
                <h3 className="text-xs font-semibold text-[#0F172A]">
                  Самые частые карты в сменах наполнителя
                </h3>
                <div className="border border-[#E2E8F0] rounded-lg overflow-hidden">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B] font-medium">
                        <th className="py-2 px-3">Карта</th>
                        <th className="py-2 px-3 text-right">Проведений</th>
                        <th className="py-2 px-3 text-right">Скидка</th>
                        <th className="py-2 px-3 text-right">Статус</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0]">
                      {fillerSummary.topCards.map((tc) => (
                        <tr
                          key={tc.cardNumber}
                          onClick={() => onInspect({ type: 'card', cardNumber: tc.cardNumber })}
                          className="hover:bg-[#F8FAFC] cursor-pointer"
                        >
                          <td className="py-2 px-3 font-mono font-semibold text-[#0F172A]">
                            {tc.cardNumber}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold">
                            {tc.count}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">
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
                <h3 className="text-xs font-semibold text-[#0F172A]">
                  Смены наполнителя ({fillerSummary.shifts.length})
                </h3>
                <div className="border border-[#E2E8F0] rounded-lg overflow-hidden">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B] font-medium">
                        <th className="py-2 px-3">Дата · Смена</th>
                        <th className="py-2 px-3">Машинист</th>
                        <th className="py-2 px-2 text-right">Чеков</th>
                        <th className="py-2 px-2 text-right">Повторы</th>
                        <th className="py-2 px-3 text-right">Скидка</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0]">
                      {fillerSummary.shifts.map((s) => (
                        <tr
                          key={s.shiftKey}
                          onClick={() => onInspect({ type: 'shift', shiftKey: s.shiftKey })}
                          className="hover:bg-[#F8FAFC] cursor-pointer"
                        >
                          <td className="py-2 px-3 whitespace-nowrap">
                            <span className="font-mono tabular-nums text-[#0F172A]">{s.dateStr}</span>
                            <span className="mx-1.5 text-[#CBD5E1]">·</span>
                            <span className="text-[#64748B]">
                              {shiftTypeRuLabel(s.shiftType, s.shiftLabel)}
                            </span>
                          </td>
                          <td className="py-2 px-3 text-[#64748B] whitespace-nowrap">
                            {s.machinistName || '—'}
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums font-semibold">
                            {s.receiptCount}
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums text-[#DC2626]">
                            {s.rapidRepeatCount}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">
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
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pb-5 border-b border-[#E2E8F0]">
                <div>
                  <p className="text-[11px] text-[#64748B]">Наполнитель</p>
                  <p className="text-sm font-semibold text-[#0F172A] mt-0.5">
                    {shiftSummary.fillerName || 'Не назначен'}
                  </p>
                  <p className="text-[11px] text-[#64748B]">
                    Маш.: {shiftSummary.machinistName || '—'}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#64748B]">Чеков / Уник. карт</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-[#0F172A]">
                    {shiftSummary.receiptCount} / {shiftSummary.uniqueCardsCount}
                  </p>
                  <p className="text-[11px] text-[#64748B] tabular-nums">
                    Повторов: {shiftSummary.repeatSwipesCount}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#64748B]">Быстрых / Нал. 5%</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-[#DC2626]">
                    {shiftSummary.rapidRepeatCount} / {shiftSummary.cashExactDiscountCount}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#64748B]">Сумма скидок</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-[#0F172A]">
                    {formatMoney(shiftSummary.totalDiscount)}
                  </p>
                </div>
              </div>

              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold text-[#0F172A]">
                  Чеки смены ({shiftReceipts.length})
                </h3>
                <div className="border border-[#E2E8F0] rounded-lg overflow-hidden">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B] font-medium">
                        <th className="py-2 px-3">Время</th>
                        <th className="py-2 px-3">Карта</th>
                        <th className="py-2 px-2 text-right">Сумма</th>
                        <th className="py-2 px-2 text-right">Интервал</th>
                        <th className="py-2 px-3 text-right">Риск</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0]">
                      {shiftReceipts.map((r) => (
                        <tr
                          key={r.id}
                          onClick={() => onInspect({ type: 'card', cardNumber: r.cardNumber })}
                          className="hover:bg-[#F8FAFC] cursor-pointer"
                        >
                          <td className="py-2 px-3 font-mono tabular-nums text-[#0F172A] whitespace-nowrap">
                            {formatShortDateTimeFromUtcMs(r.timestampMs)}
                          </td>
                          <td className="py-2 px-3 font-mono font-semibold text-[#0F172A]">
                            {r.cardNumber}
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums">
                            {formatMoney(r.amount)}
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums whitespace-nowrap">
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
                              '—'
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
