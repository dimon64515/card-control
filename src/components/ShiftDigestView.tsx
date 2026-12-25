import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  CreditCard,
  Gauge,
  RefreshCw,
  Send,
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
  onSyncShelfNow: () => Promise<void>;
  onToggleTelegramDigest: (enabled: boolean) => Promise<void>;
  onOpenEquipmentJournal: () => void;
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
  onSyncShelfNow,
  onToggleTelegramDigest,
  onOpenEquipmentJournal,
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
      <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-10 text-center text-xs text-[#5B6470] dark:text-[#A7B0BA]">
        Формирование сводки по оборудованию и дисконтным картам...
      </div>
    );
  }

  if (error && !digest) {
    return (
      <div className="bg-white dark:bg-[#1B1F24] border border-[#DC2626] rounded-lg p-6 flex items-center justify-between gap-4">
        <div className="text-xs text-[#DC2626] dark:text-[#FCA5A5] font-medium">{error}</div>
        <button
          type="button"
          onClick={() => void loadDigest(false)}
          className="px-3 py-1.5 text-xs font-semibold bg-[#121417] text-white rounded-md whitespace-nowrap shrink-0"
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
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#121417] dark:text-[#F3F5F7] bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md hover:bg-[#ECEFF2] dark:hover:bg-[#2D343E] transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Обновить
          </button>

          {shelfConfigured && (
            <button
              type="button"
              disabled={isSyncingShelf}
              onClick={() => void handleSyncAndRefresh()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#E6C800] hover:bg-[#F2D829] text-[#121417] rounded-md disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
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
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#121417] dark:text-[#F3F5F7] bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md hover:bg-[#ECEFF2] dark:hover:bg-[#2D343E] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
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
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#F3F5F7] bg-[#121417] dark:bg-[#23282F] border border-[#3A414B] rounded-md hover:bg-[#23282F] dark:hover:bg-[#2D343E] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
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
          className={`rounded-lg px-4 py-2.5 text-xs font-medium border flex items-center gap-2 ${
            notice.type === 'ok'
              ? 'bg-[#EDF7EF] dark:bg-[#16291A] border-[#2E8B3C] text-[#2E8B3C] dark:text-[#46B958]'
              : 'bg-white dark:bg-[#23181B] border-[#DC2626] text-[#DC2626] dark:text-[#FCA5A5]'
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
        <div className="bg-[#FFFBEB] dark:bg-[#28220D] border border-[#D97706]/60 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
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

      {/* 4-Column Flat KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4">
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

        <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4">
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

        <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4">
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

        <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4">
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
        {/* Left: Recent Equipment Shifts */}
        <section className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg flex flex-col">
          <div className="px-4 py-3 border-b border-[#D4DAE1] dark:border-[#3A414B] flex items-center justify-between gap-2">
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
                <thead className="sticky top-0 z-20 bg-white dark:bg-[#1B1F24] shadow-[0_1px_0_0_#D4DAE1] dark:shadow-[0_1px_0_0_#3A414B]">
                  <tr className="border-b border-[#D4DAE1] dark:border-[#3A414B] text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                    <th className="py-2 px-3 font-medium">Дата / смена</th>
                    <th className="py-2 px-2 font-medium">Персонал</th>
                    <th className="py-2 px-2 font-medium text-right">Реал., м³</th>
                    <th className="py-2 px-2 font-medium text-right">УРЭ</th>
                    <th className="py-2 px-3 font-medium text-right">Расбал.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECEFF2] dark:divide-[#2A3038]">
                  {eq.recentShifts.map((s) => (
                    <tr
                      key={s.id}
                      className="hover:bg-[#F8F9FA] dark:hover:bg-[#23282F]/60 transition-colors"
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

        {/* Right: Discount Cards Risk Summary */}
        <section className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg flex flex-col">
          <div className="px-4 py-3 border-b border-[#D4DAE1] dark:border-[#3A414B] flex items-center justify-between gap-2">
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
                <thead className="sticky top-0 z-20 bg-white dark:bg-[#1B1F24] shadow-[0_1px_0_0_#D4DAE1] dark:shadow-[0_1px_0_0_#3A414B]">
                  <tr className="border-b border-[#D4DAE1] dark:border-[#3A414B] text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                    <th className="py-2 px-3 font-medium">Карта</th>
                    <th className="py-2 px-2 font-medium text-right">Повт.</th>
                    <th className="py-2 px-2 font-medium">Наполнитель</th>
                    <th className="py-2 px-3 font-medium">Сигналы риска</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECEFF2] dark:divide-[#2A3038]">
                  {cards.topFlaggedCards.map((c) => (
                    <tr
                      key={c.cardNumber}
                      onClick={() => onInspectCard(c.cardNumber)}
                      className="cursor-pointer hover:bg-[#F8F9FA] dark:hover:bg-[#23282F]/60 transition-colors"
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

      {/* Quiet Automation & Telegram Status Footer */}
      <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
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
