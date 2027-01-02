import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  CheckCircle2,
  Clock,
  CreditCard,
  Droplets,
  Gauge,
  RefreshCw,
  Send,
  Wrench,
} from 'lucide-react';
import {
  StationShiftDigest,
  fetchStationDigest,
  sendTelegramDigestTest,
} from '../lib/cardsApi';
import { formatInt, formatMoney, isoToRuDate } from '../lib/formatters';
import { formatRuNum } from '../modules/equipment/formulaEngine';
import { HeaderPortal } from '../lib/headerPortal';

interface ShiftDigestViewProps {
  shelfConfigured: boolean;
  isSyncingShelf: boolean;
  liveRefreshTick?: number;
  onSyncShelfNow: () => Promise<void>;
  onToggleTelegramDigest: (enabled: boolean) => Promise<void>;
  onOpenEquipmentJournal: () => void;
  onOpenDowntimes?: () => void;
  onOpenDensity?: () => void;
  onOpenCashier?: () => void;
  onOpenCardsOverview: () => void;
  onInspectCard: (cardNumber: string) => void;
}

function formatIsoTimeRu(iso: string | null): string {
  if (!iso) return '—';
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return '—';
    return dt.toLocaleString('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

function scheduleLabelRu(schedule: string): string {
  if (schedule === '15m') return 'Каждые 15 мин';
  if (schedule === '60m') return 'Каждый час';
  if (schedule === 'shift') return 'По сменам (08:05 и 20:05)';
  return 'Отключена';
}

export function ShiftDigestView({
  shelfConfigured,
  isSyncingShelf,
  liveRefreshTick,
  onSyncShelfNow,
  onToggleTelegramDigest,
  onOpenEquipmentJournal,
  onOpenDowntimes,
  onOpenDensity,
  onOpenCashier,
  onOpenCardsOverview,
  onInspectCard,
}: ShiftDigestViewProps) {
  const [digest, setDigest] = useState<StationShiftDigest | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sendingTelegram, setSendingTelegram] = useState(false);
  const [togglingTelegram, setTogglingTelegram] = useState(false);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadDigest = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const data = await fetchStationDigest();
      setDigest(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить сводку.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDigest(false);
  }, [loadDigest]);

  useEffect(() => {
    if (!liveRefreshTick) return;
    void loadDigest(true);
  }, [liveRefreshTick, loadDigest]);

  const handleSyncAndRefresh = async () => {
    setNotice(null);
    try {
      await onSyncShelfNow();
      await loadDigest(true);
      setNotice({ type: 'ok', text: 'Отчёт Shelf обновлён на сервере, сводка пересчитана.' });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Не удалось обновить данные из Shelf.',
      });
    }
  };

  const handleSendTelegram = async () => {
    setSendingTelegram(true);
    setNotice(null);
    try {
      await sendTelegramDigestTest();
      await loadDigest(true);
      setNotice({ type: 'ok', text: 'Сводка за смену отправлена в Telegram.' });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Ошибка отправки в Telegram.',
      });
    } finally {
      setSendingTelegram(false);
    }
  };

  const handleToggleTelegram = async () => {
    if (!digest) return;
    setTogglingTelegram(true);
    setNotice(null);
    try {
      const next = !digest.telegram.enabled;
      await onToggleTelegramDigest(next);
      await loadDigest(true);
      setNotice({
        type: 'ok',
        text: next
          ? 'Автоотправка сводки в Telegram включена (08:15 и 20:15).'
          : 'Автоотправка сводки в Telegram отключена.',
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Не удалось изменить настройку Telegram.',
      });
    } finally {
      setTogglingTelegram(false);
    }
  };

  if (loading && !digest) {
    return (
      <div className="glass-card rounded-2xl p-10 text-center text-xs text-[#5B6470] dark:text-[#A7B0BA]">
        Формирование сводки по оборудованию и дисконтным картам...
      </div>
    );
  }

  if (error && !digest) {
    return (
      <div className="glass-banner-danger rounded-2xl p-6 flex items-center justify-between gap-4">
        <div className="text-xs text-[#DC2626] dark:text-[#FCA5A5] font-medium">{error}</div>
        <button
          type="button"
          onClick={() => void loadDigest(false)}
          className="px-3.5 py-1.5 text-xs font-semibold bg-[#181B22] text-white rounded-xl shadow-[0_6px_16px_-6px_rgba(15,23,42,0.4)] whitespace-nowrap shrink-0"
        >
          Повторить
        </button>
      </div>
    );
  }

  if (!digest) return null;

  const eq = digest.equipment;
  const cards = digest.cards;
  const monthImbalanceBad = eq.monthImbalanceSignal === 'red';

  return (
    <div className="space-y-4">
      {/* Header Control Bar mounted in top header */}
      <HeaderPortal>
        <div className="min-w-0">
          <div className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7] truncate">
            Сводка на {isoToRuDate(digest.serverTodayIso)}
          </div>
          <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] truncate">
            Обновлено: <span className="font-mono tabular-nums">{formatIsoTimeRu(digest.generatedAt)}</span>
            {' · '}Shelf:{' '}
            <span className="text-[#121417] dark:text-[#F3F5F7] font-medium">
              {scheduleLabelRu(digest.scheduler.schedule)}
            </span>
            {digest.scheduler.lastServerSyncAt && (
              <>
                {' · '}Посл.:{' '}
                <span className="font-mono tabular-nums">
                  {formatIsoTimeRu(digest.scheduler.lastServerSyncAt)}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadDigest(false)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#121417] dark:text-[#F3F5F7] glass-control rounded-xl hover:bg-white/90 dark:hover:bg-white/[0.1] transition-all duration-150 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Обновить
          </button>

          {shelfConfigured && (
            <button
              type="button"
              disabled={isSyncingShelf}
              onClick={() => void handleSyncAndRefresh()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#E6C800] hover:bg-[#F2D829] text-[#121417] rounded-xl shadow-[0_4px_12px_-3px_rgba(230,200,0,0.45)] disabled:opacity-60 transition-all duration-150 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncingShelf ? 'animate-spin' : ''}`} />
              {isSyncingShelf ? 'Выгрузка Shelf...' : 'Выгрузить Shelf сейчас'}
            </button>
          )}

          {digest.telegram.configured && (
            <>
              <button
                type="button"
                disabled={togglingTelegram}
                onClick={() => void handleToggleTelegram()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#121417] dark:text-[#F3F5F7] glass-control rounded-xl hover:bg-white/90 dark:hover:bg-white/[0.1] disabled:opacity-60 transition-all duration-150 whitespace-nowrap shrink-0"
              >
                Telegram 08:15/20:15:{' '}
                <span
                  className={
                    digest.telegram.enabled
                      ? 'text-[#2E8B3C] dark:text-[#46B958] font-semibold'
                      : 'text-[#5B6470] dark:text-[#A7B0BA]'
                  }
                >
                  {digest.telegram.enabled ? 'Вкл' : 'Выкл'}
                </span>
              </button>
              <button
                type="button"
                disabled={sendingTelegram}
                onClick={() => void handleSendTelegram()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#F3F5F7] bg-[#181B22] dark:bg-white/[0.12] border border-[#181B22] dark:border-white/[0.14] rounded-xl shadow-[0_6px_16px_-6px_rgba(15,23,42,0.4)] hover:bg-[#23282F] dark:hover:bg-white/[0.18] disabled:opacity-60 transition-all duration-150 whitespace-nowrap shrink-0"
              >
                <Send className="w-3.5 h-3.5 text-[#E6C800]" />
                {sendingTelegram ? 'Отправка...' : 'Отправить в Telegram'}
              </button>
            </>
          )}
        </div>
      </HeaderPortal>

      {/* Inline Notice / Error */}
      {notice && (
        <div
          className={`rounded-2xl px-4 py-2.5 text-xs font-medium flex items-center gap-2 ${
            notice.type === 'ok'
              ? 'glass-banner-ok text-[#256D30] dark:text-[#46B958]'
              : 'glass-banner-danger text-[#B91C1C] dark:text-[#FCA5A5]'
          }`}
        >
          {notice.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>{notice.text}</span>
        </div>
      )}

      {/* Missing Shifts Warning */}
      {eq.missingRecentShifts.length > 0 && (
        <div className="glass-banner-warn rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-[#92400E] dark:text-[#FCD34D]">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold">Требуют внимания — не заполнены смены: </span>
              <span>{eq.missingRecentShifts.join(', ')}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenEquipmentJournal}
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#92400E] dark:text-[#FCD34D] hover:underline whitespace-nowrap shrink-0"
          >
            Открыть журнал
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 4-Column Glass KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <div className="glass-card rounded-2xl p-4">
          <div className="text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA]">
            Реализовано (посл. 2 смены)
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
            {formatRuNum(eq.last24hSoldM3, 0)}{' '}
            <span className="text-xs font-normal text-[#5B6470] dark:text-[#A7B0BA]">м³</span>
          </div>
          <div className="mt-1 text-[11px] text-[#5B6470] dark:text-[#A7B0BA] font-mono tabular-nums">
            Авто: {formatInt(eq.last24hVehicles)} · За мес.: {formatRuNum(eq.monthSoldM3, 0)} м³
          </div>
        </div>

        <div className="glass-card rounded-2xl p-4">
          <div className="text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA]">
            Расбаланс газа (накоп. месяц)
          </div>
          <div
            className={`mt-1.5 text-2xl font-bold font-mono tabular-nums ${
              monthImbalanceBad
                ? 'text-[#DC2626] dark:text-[#F87171]'
                : 'text-[#2E8B3C] dark:text-[#46B958]'
            }`}
          >
            {eq.monthImbalanceM3 > 0 ? '+' : ''}
            {formatRuNum(eq.monthImbalanceM3, 0)}{' '}
            <span className="text-xs font-normal">м³</span>
          </div>
          <div className="mt-1 text-[11px] text-[#5B6470] dark:text-[#A7B0BA] font-mono tabular-nums">
            За 2 смены: {eq.last24hImbalanceM3 > 0 ? '+' : ''}
            {formatRuNum(eq.last24hImbalanceM3, 0)} м³ · {monthImbalanceBad ? 'Превышение' : 'В норме'}
          </div>
        </div>

        <div className="glass-card rounded-2xl p-4">
          <div className="text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA]">
            Средний УРЭ (посл. 2 смены)
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
            {formatRuNum(eq.last24hAvgUre, 3)}{' '}
            <span className="text-xs font-normal text-[#5B6470] dark:text-[#A7B0BA]">кВт·ч/м³</span>
          </div>
          <div className="mt-1 text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
            {eq.hasJournal ? 'Расчёт по журналу показателей' : 'Журнал пока не заполнен'}
          </div>
        </div>

        <div className="glass-card rounded-2xl p-4">
          <div className="text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA]">
            Карты риска (активный отчёт)
          </div>
          <div
            className={`mt-1.5 text-2xl font-bold font-mono tabular-nums ${
              cards.highRiskCardsCount > 0
                ? 'text-[#DC2626] dark:text-[#F87171]'
                : cards.flaggedCardsCount > 0
                  ? 'text-[#D97706] dark:text-[#FBBF24]'
                  : 'text-[#2E8B3C] dark:text-[#46B958]'
            }`}
          >
            {formatInt(cards.flaggedCardsCount)}{' '}
            <span className="text-xs font-normal text-[#5B6470] dark:text-[#A7B0BA]">
              ({formatInt(cards.highRiskCardsCount)} выс.)
            </span>
          </div>
          <div className="mt-1 text-[11px] text-[#5B6470] dark:text-[#A7B0BA] font-mono tabular-nums">
            Быстр. повт.: {formatInt(cards.rapidRepeatEventsCount)} · Нал. ~5%:{' '}
            {formatInt(cards.cashExactDiscountCount)} · {formatMoney(cards.riskDiscountSum)}
          </div>
        </div>
      </div>

      {/* Main 2-Column Operational Split */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* Left: Recent Equipment Shifts (Denser glass for table readability) */}
        <section className="glass-card-dense rounded-2xl overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-[#1E293B]/[0.06] dark:border-white/[0.07] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Gauge className="w-4 h-4 text-[#E6C800] shrink-0" />
              <h2 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7] truncate">
                Последние смены оборудования
              </h2>
            </div>
            <button
              type="button"
              onClick={onOpenEquipmentJournal}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#121417] dark:text-[#E6C800] hover:underline whitespace-nowrap shrink-0"
            >
              Журнал показателей
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>

          {eq.recentShifts.length === 0 ? (
            <div className="p-6 text-xs text-[#5B6470] dark:text-[#A7B0BA]">
              В журнале показателей пока нет заполненных смен.
            </div>
          ) : (
            <div className="overflow-auto max-h-[420px]">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 z-20 bg-white/90 dark:bg-[#181D26]/90 backdrop-blur-md shadow-[0_1px_0_0_rgba(30,41,59,0.07)] dark:shadow-[0_1px_0_0_rgba(255,255,255,0.08)]">
                  <tr className="border-b border-[#1E293B]/[0.06] dark:border-white/[0.07] text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                    <th className="py-2 px-3 font-medium">Дата / смена</th>
                    <th className="py-2 px-2 font-medium">Персонал</th>
                    <th className="py-2 px-2 font-medium text-right">Реал., м³</th>
                    <th className="py-2 px-2 font-medium text-right">УРЭ</th>
                    <th className="py-2 px-3 font-medium text-right">Расбал.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E293B]/[0.05] dark:divide-white/[0.06]">
                  {eq.recentShifts.map((s) => (
                    <tr
                      key={s.id}
                      className="hover:bg-white/75 dark:hover:bg-white/[0.05] transition-colors"
                    >
                      <td className="py-2 px-3 whitespace-nowrap">
                        <div className="font-mono tabular-nums font-medium text-[#121417] dark:text-[#F3F5F7]">
                          {s.dateRu} · {s.shiftLabel}
                        </div>
                        <div
                          className={`text-[10px] font-medium ${
                            s.status === 'filled'
                              ? 'text-[#2E8B3C] dark:text-[#46B958]'
                              : s.status === 'partial'
                                ? 'text-[#D97706] dark:text-[#FBBF24]'
                                : 'text-[#DC2626] dark:text-[#F87171]'
                          }`}
                        >
                          {s.status === 'filled'
                            ? 'Заполнена'
                            : s.status === 'partial'
                              ? 'Частично'
                              : 'Пустая'}
                          {s.warningsCount > 0 ? ` · ${s.warningsCount} предупр.` : ''}
                        </div>
                      </td>
                      <td className="py-2 px-2 text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                        <div className="truncate max-w-[140px]">
                          {s.machinist || '—'} / {s.filler || '—'}
                        </div>
                      </td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] whitespace-nowrap">
                        {formatRuNum(s.soldTotalM3, 0)}
                        {s.vehiclesCount > 0 && (
                          <div className="text-[10px] text-[#7A8491]">{s.vehiclesCount} авто</div>
                        )}
                      </td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] whitespace-nowrap">
                        {s.ureKwhPerM3 > 0 ? formatRuNum(s.ureKwhPerM3, 3) : '—'}
                      </td>
                      <td
                        className={`py-2 px-3 text-right font-mono tabular-nums font-medium whitespace-nowrap ${
                          s.imbalanceSignal === 'red'
                            ? 'text-[#DC2626] dark:text-[#F87171]'
                            : 'text-[#2E8B3C] dark:text-[#46B958]'
                        }`}
                      >
                        {s.imbalanceM3 > 0 ? '+' : ''}
                        {formatRuNum(s.imbalanceM3, 0)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Right: Discount Cards Risk Summary (Denser glass for table readability) */}
        <section className="glass-card-dense rounded-2xl overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-[#1E293B]/[0.06] dark:border-white/[0.07] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <CreditCard className="w-4 h-4 text-[#E6C800] shrink-0" />
              <div className="min-w-0">
                <h2 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7] truncate">
                  Контроль дисконтных карт
                </h2>
                {cards.hasReport && (
                  <div className="text-[10px] text-[#5B6470] dark:text-[#A7B0BA] truncate">
                    {cards.reportPeriodRaw || cards.reportFileName} · {formatInt(cards.totalReceipts)}{' '}
                    чеков · сопоставлено {cards.matchedReceiptsPct.toFixed(0)}%
                  </div>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenCardsOverview}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#121417] dark:text-[#E6C800] hover:underline whitespace-nowrap shrink-0"
            >
              Все карты
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>

          {!cards.hasReport ? (
            <div className="p-6 text-xs text-[#5B6470] dark:text-[#A7B0BA]">
              Отчёт по дисконтным картам ещё не загружен на сервер. Нажмите «Выгрузить Shelf сейчас» или загрузите CSV в разделе «Карты».
            </div>
          ) : cards.topFlaggedCards.length === 0 ? (
            <div className="p-6 text-xs text-[#2E8B3C] dark:text-[#46B958] font-medium flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              Подозрительных карт за выбранный период не обнаружено.
            </div>
          ) : (
            <div className="overflow-auto max-h-[420px]">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 z-20 bg-white/90 dark:bg-[#181D26]/90 backdrop-blur-md shadow-[0_1px_0_0_rgba(30,41,59,0.07)] dark:shadow-[0_1px_0_0_rgba(255,255,255,0.08)]">
                  <tr className="border-b border-[#1E293B]/[0.06] dark:border-white/[0.07] text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                    <th className="py-2 px-3 font-medium">Карта</th>
                    <th className="py-2 px-2 font-medium text-right">Повт.</th>
                    <th className="py-2 px-2 font-medium">Наполнитель</th>
                    <th className="py-2 px-3 font-medium">Сигналы риска</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E293B]/[0.05] dark:divide-white/[0.06]">
                  {cards.topFlaggedCards.map((c) => (
                    <tr
                      key={c.cardNumber}
                      onClick={() => onInspectCard(c.cardNumber)}
                      className="cursor-pointer hover:bg-white/75 dark:hover:bg-white/[0.05] transition-colors"
                    >
                      <td className="py-2 px-3 whitespace-nowrap">
                        <div className="font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7]">
                          {c.cardNumber}
                        </div>
                        <div
                          className={`text-[10px] font-medium ${
                            c.riskLevel === 'high'
                              ? 'text-[#DC2626] dark:text-[#F87171]'
                              : 'text-[#D97706] dark:text-[#FBBF24]'
                          }`}
                        >
                          {c.riskLevel === 'high' ? 'Высокий риск' : 'Внимание'}
                        </div>
                      </td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] whitespace-nowrap">
                        {formatInt(c.totalSwipes)}
                        <div className="text-[10px] text-[#7A8491]">{formatMoney(c.totalDiscount)}</div>
                      </td>
                      <td className="py-2 px-2 text-[11px] text-[#5B6470] dark:text-[#A7B0BA] truncate max-w-[120px]">
                        {c.topFillerName || '—'}
                      </td>
                      <td className="py-2 px-3 text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                        {c.reasonSummary}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* Expanded Operational Telemetry: Compressor TO + Density Control */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* Compressor Scheduled Maintenance (ТО) */}
        {digest.maintenance && (
          <section className="glass-card-dense rounded-2xl overflow-hidden flex flex-col">
            <div className="px-4 py-3 border-b border-[#1E293B]/[0.06] dark:border-white/[0.07] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Wrench className="w-4 h-4 text-[#E6C800] shrink-0" />
                <h2 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7] truncate">
                  Регламентное ТО компрессоров (интервал {digest.maintenance.intervalHours} м/ч)
                </h2>
              </div>
              {onOpenDowntimes && (
                <button
                  type="button"
                  onClick={onOpenDowntimes}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#121417] dark:text-[#E6C800] hover:underline whitespace-nowrap shrink-0"
                >
                  Простои и ТО
                  <ArrowRight className="w-3 h-3" />
                </button>
              )}
            </div>
            <div className="p-4 space-y-3">
              {digest.maintenance.units.map((u) => {
                const barClass =
                  u.status === 'overdue'
                    ? 'bg-[#DC2626]'
                    : u.status === 'soon'
                      ? 'bg-[#D97706]'
                      : u.status === 'ok'
                        ? 'bg-[#2E8B3C]'
                        : 'bg-[#94A3B8]';
                const statusClass =
                  u.status === 'overdue'
                    ? 'text-[#DC2626] dark:text-[#F87171]'
                    : u.status === 'soon'
                      ? 'text-[#B45309] dark:text-[#FBBF24]'
                      : u.status === 'ok'
                        ? 'text-[#2E8B3C] dark:text-[#46B958]'
                        : 'text-[#7A8491]';
                return (
                  <div key={u.unit} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[#121417] dark:text-[#F3F5F7]">
                        {u.label}
                        <span className="ml-2 font-mono font-normal text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                          {u.currentHours !== null ? `${Math.round(u.currentHours)} ч` : '—'}
                          {u.nextToHours !== null ? ` / ${Math.round(u.nextToHours)} ч` : ''}
                        </span>
                      </span>
                      <span className={`font-mono tabular-nums text-[11px] font-semibold ${statusClass}`}>
                        {u.status === 'overdue'
                          ? `Просрочка ${Math.abs(u.remainingHours ?? 0)} ч`
                          : u.remainingHours !== null
                            ? `Осталось ${u.remainingHours} ч`
                            : 'Нет показаний'}
                        {u.predictedDateIso ? ` · ${isoToRuDate(u.predictedDateIso)}` : ''}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-[#ECEFF2] dark:bg-white/[0.08] overflow-hidden">
                      <div
                        className={`h-full rounded-full ${barClass}`}
                        style={{ width: `${Math.min(100, Math.max(2, u.progressPct))}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Density Control Traffic Light */}
        {digest.density && (
          <section className="glass-card-dense rounded-2xl overflow-hidden flex flex-col">
            <div className="px-4 py-3 border-b border-[#1E293B]/[0.06] dark:border-white/[0.07] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Droplets className="w-4 h-4 text-[#E6C800] shrink-0" />
                <h2 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7] truncate">
                  Контроль плотности газа
                </h2>
              </div>
              {onOpenDensity && (
                <button
                  type="button"
                  onClick={onOpenDensity}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#121417] dark:text-[#E6C800] hover:underline whitespace-nowrap shrink-0"
                >
                  Открыть контроль
                  <ArrowRight className="w-3 h-3" />
                </button>
              )}
            </div>
            <div className="p-4 grid grid-cols-2 sm:grid-cols-3 gap-3 items-center">
              <div>
                <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">Плотность на ТРК</div>
                <div className="mt-1 text-xl font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                  {formatRuNum(digest.density.currentDispenserDensity, 3)}
                </div>
                <div className="text-[10px] text-[#7A8491]">
                  Замеров в журнале: {digest.density.measurementsCount}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">Посл. замер (реал. / рек.)</div>
                <div className="mt-1 text-sm font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                  {digest.density.latestRealDensity !== null
                    ? formatRuNum(digest.density.latestRealDensity, 3)
                    : '—'}
                  {' / '}
                  <span className="text-[#2E8B3C] dark:text-[#46B958]">
                    {digest.density.latestRecommendedDensity !== null
                      ? formatRuNum(digest.density.latestRecommendedDensity, 3)
                      : '—'}
                  </span>
                </div>
                <div className="text-[10px] text-[#7A8491] font-mono tabular-nums">
                  {digest.density.latestDateRu || 'Замеров пока нет'}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">Светофор потерь</div>
                <div
                  className={`mt-1 text-sm font-bold font-mono tabular-nums ${
                    digest.density.trafficLight === 'green'
                      ? 'text-[#2E8B3C] dark:text-[#46B958]'
                      : digest.density.trafficLight === 'yellow'
                        ? 'text-[#B45309] dark:text-[#FBBF24]'
                        : digest.density.trafficLight === 'red'
                          ? 'text-[#DC2626] dark:text-[#F87171]'
                          : 'text-[#7A8491]'
                  }`}
                >
                  {digest.density.trafficLight === 'green'
                    ? 'В норме'
                    : digest.density.trafficLight === 'yellow'
                      ? 'Внимание'
                      : digest.density.trafficLight === 'red'
                        ? 'Корректировка'
                        : 'Нет замера'}
                </div>
                <div className="text-[10px] text-[#7A8491] font-mono tabular-nums">
                  {digest.density.latestLossPct !== null
                    ? `Откл.: ${digest.density.latestLossPct > 0 ? '+' : ''}${formatRuNum(digest.density.latestLossPct, 1)}%`
                    : '—'}
                </div>
              </div>
            </div>
          </section>
        )}
      </div>

      {/* Second Row: Downtimes (30d) + Cashier Safe-Bags */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* Downtimes 30d */}
        {digest.downtimes && (
          <section className="glass-card-dense rounded-2xl overflow-hidden flex flex-col">
            <div className="px-4 py-3 border-b border-[#1E293B]/[0.06] dark:border-white/[0.07] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Clock className="w-4 h-4 text-[#E6C800] shrink-0" />
                <div className="min-w-0">
                  <h2 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7] truncate">
                    Последние простои (30 дней: {digest.downtimes.totalCount30d} · {formatRuNum(digest.downtimes.totalHours30d, 1)} ч)
                  </h2>
                </div>
              </div>
              {onOpenDowntimes && (
                <button
                  type="button"
                  onClick={onOpenDowntimes}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#121417] dark:text-[#E6C800] hover:underline whitespace-nowrap shrink-0"
                >
                  Все простои
                  <ArrowRight className="w-3 h-3" />
                </button>
              )}
            </div>
            {digest.downtimes.recent.length === 0 ? (
              <div className="p-5 text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                Записей о простоях пока нет.
              </div>
            ) : (
              <div className="divide-y divide-[#1E293B]/[0.05] dark:divide-white/[0.06]">
                {digest.downtimes.recent.map((d) => (
                  <div
                    key={d.id}
                    className="px-4 py-2 flex items-center justify-between gap-3 text-xs hover:bg-white/60 dark:hover:bg-white/[0.04]"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-[#121417] dark:text-[#F3F5F7] truncate">
                        {d.reason}
                      </div>
                      <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] font-mono tabular-nums">
                        {d.dateRu} · {d.unitTag}
                      </div>
                    </div>
                    <div className="font-mono tabular-nums text-[11px] font-semibold text-[#121417] dark:text-[#F3F5F7] whitespace-nowrap shrink-0">
                      {d.durationLabel}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Cashier Safe-Bag Handover */}
        {digest.cashier && (
          <section className="glass-card-dense rounded-2xl overflow-hidden flex flex-col">
            <div className="px-4 py-3 border-b border-[#1E293B]/[0.06] dark:border-white/[0.07] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Banknote className="w-4 h-4 text-[#E6C800] shrink-0" />
                <div className="min-w-0">
                  <h2 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7] truncate">
                    Касса и сейфпакеты
                  </h2>
                  <div className="text-[10px] text-[#5B6470] dark:text-[#A7B0BA] font-mono tabular-nums">
                    Сегодня: {formatMoney(digest.cashier.todayTotal)} ({digest.cashier.todayCount}) · За мес.:{' '}
                    {formatMoney(digest.cashier.monthTotal)}
                  </div>
                </div>
              </div>
              {onOpenCashier && (
                <button
                  type="button"
                  onClick={onOpenCashier}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#121417] dark:text-[#E6C800] hover:underline whitespace-nowrap shrink-0"
                >
                  Архив кассы
                  <ArrowRight className="w-3 h-3" />
                </button>
              )}
            </div>
            {digest.cashier.recent.length === 0 ? (
              <div className="p-5 text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                Сохранённых квитанций сейфпакетов пока нет.
              </div>
            ) : (
              <div className="divide-y divide-[#1E293B]/[0.05] dark:divide-white/[0.06]">
                {digest.cashier.recent.map((r) => (
                  <div
                    key={r.id}
                    className="px-4 py-2 flex items-center justify-between gap-3 text-xs hover:bg-white/60 dark:hover:bg-white/[0.04]"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-[#121417] dark:text-[#F3F5F7] truncate">
                        Пакет №<span className="font-mono">{r.safeBagNumber}</span> · {r.cashierName}
                      </div>
                      <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] font-mono tabular-nums">
                        {r.dateRu}
                        {r.zDiscrepancy !== null && Math.abs(r.zDiscrepancy) >= 0.01 && (
                          <span className="ml-2 text-[#DC2626] dark:text-[#F87171]">
                            расх. Z: {r.zDiscrepancy > 0 ? '+' : ''}
                            {formatRuNum(r.zDiscrepancy, 2)} ₽
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="font-mono tabular-nums text-xs font-semibold text-[#2E8B3C] dark:text-[#46B958] whitespace-nowrap shrink-0">
                      {formatMoney(r.totalAmount)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </div>

      {/* Quiet Automation & Telegram Status Footer */}
      <div className="glass-card rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
        <div>
          {digest.telegram.configured ? (
            <>
              Telegram-бот:{' '}
              <span className="text-[#2E8B3C] dark:text-[#46B958] font-medium">подключён</span>
              {digest.telegram.lastSentAt && (
                <>
                  {' · '}Посл. отправка:{' '}
                  <span className="font-mono tabular-nums">
                    {formatIsoTimeRu(digest.telegram.lastSentAt)}
                  </span>
                </>
              )}
            </>
          ) : (
            <span>
              Для автоматической отправки утренней/вечерней сводки в Telegram добавьте{' '}
              <span className="font-mono text-[#121417] dark:text-[#F3F5F7]">TELEGRAM_BOT_TOKEN</span>{' '}
              и{' '}
              <span className="font-mono text-[#121417] dark:text-[#F3F5F7]">TELEGRAM_CHAT_ID</span>{' '}
              в файл <span className="font-mono">.env</span> на сервере.
            </span>
          )}
        </div>
        {digest.scheduler.lastServerSyncError && (
          <div className="text-[#DC2626] dark:text-[#FCA5A5]">
            Последняя ошибка автовыгрузки Shelf: {digest.scheduler.lastServerSyncError}
          </div>
        )}
      </div>
    </div>
  );
}
