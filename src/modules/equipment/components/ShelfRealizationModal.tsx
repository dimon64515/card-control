import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, CloudDownload, RefreshCw, X } from 'lucide-react';
import {
  EquipmentShiftEntry,
  EquipmentShiftKind,
  OperatorEditWindow,
  ParsedShelfShiftData,
  PaymentBucketKey,
  ShelfRealizationConfig,
  ShelfRealizationParseResult,
  ShelfSelectOption,
} from '../types';
import {
  discoverShelfReportsFromServer,
  fetchShelfRealizationCsvFromServer,
  parseShelfRealizationCsv,
} from '../shelfRealization';
import { addDaysIso, formatRuNum, isoToRuDate, shiftKindLabel } from '../formulaEngine';
import { UserRole } from '../../../lib/authClient';

interface ShelfRealizationModalProps {
  isOpen: boolean;
  shelfConfigured: boolean;
  userRole: UserRole;
  todayIso: string;
  operatorWindow: OperatorEditWindow;
  config: ShelfRealizationConfig;
  entries: EquipmentShiftEntry[];
  preset?: { isoDate: string; shiftKind?: EquipmentShiftKind } | null;
  onClose: () => void;
  onUpdateShelfConfig: (next: ShelfRealizationConfig) => void;
  onApplyShifts: (updates: ParsedShelfShiftData[]) => void;
}

const BUCKET_LABELS: Record<PaymentBucketKey, string> = {
  cash: 'Наличка м³',
  bank: 'Банковская м³',
  fuelCard: 'Топливная м³',
  statement: 'Ведомость м³',
};

export const ShelfRealizationModal: React.FC<ShelfRealizationModalProps> = ({
  isOpen,
  shelfConfigured,
  userRole,
  todayIso,
  operatorWindow,
  config,
  entries,
  preset,
  onClose,
  onUpdateShelfConfig,
  onApplyShifts,
}) => {
  const isOperator = userRole === 'operator';
  const operatorAllowsPresetPrevNight =
    isOperator &&
    operatorWindow.allowPrevNight &&
    preset?.isoDate === operatorWindow.yesterdayIso &&
    preset?.shiftKind === 'night';

  const defaultDate = isOperator
    ? operatorAllowsPresetPrevNight
      ? operatorWindow.yesterdayIso
      : todayIso
    : preset?.isoDate || entries[entries.length - 1]?.isoDate || todayIso;

  const [dateBegin, setDateBegin] = useState(defaultDate);
  const [dateEnd, setDateEnd] = useState(
    preset?.shiftKind === 'night' ? addDaysIso(defaultDate, 1) : defaultDate
  );
  const [timeBegin, setTimeBegin] = useState(
    preset?.shiftKind === 'day'
      ? config.dayStartTime
      : preset?.shiftKind === 'night'
        ? config.nightStartTime
        : '00:00'
  );
  const [timeEnd, setTimeEnd] = useState(
    preset?.shiftKind === 'day'
      ? '19:59'
      : preset?.shiftKind === 'night'
        ? '07:59'
        : preset?.shiftKind === '00:00 - 08:00'
          ? '07:59'
          : '23:59'
  );
  const [reportCode, setReportCode] = useState(config.reportCode || 'ReportSale');
  const [discoveredReports, setDiscoveredReports] = useState<ShelfSelectOption[]>([]);
  const [isDiscovering, setIsDiscovering] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastRawBuffer, setLastRawBuffer] = useState<ArrayBuffer | null>(null);
  const [parseResult, setParseResult] = useState<ShelfRealizationParseResult | null>(null);
  const [selectedShiftKeys, setSelectedShiftKeys] = useState<Record<string, boolean>>({});
  const [unmatchedOverrides, setUnmatchedOverrides] = useState<Record<string, PaymentBucketKey>>({});

  const autoFetchedRef = useRef(false);

  const entryMap = useMemo(() => {
    const map = new Map<string, EquipmentShiftEntry>();
    for (const e of entries) {
      map.set(`${e.isoDate}__${e.shiftKind}`, e);
    }
    return map;
  }, [entries]);

  const processBuffer = useCallback(
    (buffer: ArrayBuffer, activeConfig: ShelfRealizationConfig) => {
      setLastRawBuffer(buffer);
      const fallbackTarget = preset?.isoDate
        ? { isoDate: preset.isoDate, shiftKind: preset.shiftKind || 'day' }
        : { isoDate: dateBegin, shiftKind: 'day' as EquipmentShiftKind };

      const parsed = parseShelfRealizationCsv(buffer, activeConfig, fallbackTarget);
      setParseResult(parsed);
      const nextSelected: Record<string, boolean> = {};
      parsed.shifts.forEach((s) => {
        nextSelected[`${s.isoDate}__${s.shiftKind}`] = true;
      });
      setSelectedShiftKeys(nextSelected);
    },
    [dateBegin, preset]
  );

  const handleFetchFromServer = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const cleanCode = reportCode.trim() || 'ReportSale';
      if (cleanCode !== config.reportCode) {
        const matched = discoveredReports.find((r) => r.value === cleanCode);
        onUpdateShelfConfig({
          ...config,
          reportCode: cleanCode,
          reportLabel: matched?.label || cleanCode,
        });
      }
      const { buffer } = await fetchShelfRealizationCsvFromServer({
        reportCode: cleanCode,
        dateBegin,
        timeBegin,
        dateEnd,
        timeEnd,
        product: config.productCode,
        payment: config.paymentCode,
      });
      processBuffer(buffer, config);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка выгрузки отчёта из Shelf.');
    } finally {
      setIsLoading(false);
    }
  }, [
    config,
    dateBegin,
    dateEnd,
    discoveredReports,
    onUpdateShelfConfig,
    processBuffer,
    reportCode,
    timeBegin,
    timeEnd,
  ]);

  // Auto-pull immediately when opened from a shift cell's cloud button on a configured station
  useEffect(() => {
    if (!isOpen || !shelfConfigured || !preset?.isoDate || autoFetchedRef.current) return;
    autoFetchedRef.current = true;
    void handleFetchFromServer();
  }, [isOpen, shelfConfigured, preset, handleFetchFromServer]);

  if (!isOpen) return null;

  const handleDiscoverReports = async () => {
    setIsDiscovering(true);
    setError(null);
    try {
      const info = await discoverShelfReportsFromServer();
      setDiscoveredReports(info.reports);
      if (info.reports.length === 0) {
        setError('Не удалось извлечь список отчётов со страницы /report кабинета Shelf.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка обнаружения отчётов Shelf.');
    } finally {
      setIsDiscovering(false);
    }
  };

  const handleApplyUnmatchedOverride = (label: string, bucket: PaymentBucketKey) => {
    const nextOverrides = { ...unmatchedOverrides, [label]: bucket };
    setUnmatchedOverrides(nextOverrides);
    const nextConfig: ShelfRealizationConfig = {
      ...config,
      paymentMapping: {
        ...config.paymentMapping,
        [bucket]: Array.from(new Set([...config.paymentMapping[bucket], label.toLowerCase()])),
      },
    };
    onUpdateShelfConfig(nextConfig);
    if (lastRawBuffer) {
      try {
        processBuffer(lastRawBuffer, nextConfig);
      } catch {
        // ignore
      }
    }
  };

  const handleConfirmApply = () => {
    if (!parseResult) return;
    const chosen = parseResult.shifts.filter(
      (s) => selectedShiftKeys[`${s.isoDate}__${s.shiftKind}`]
    );
    if (chosen.length === 0) return;
    onApplyShifts(chosen);
    onClose();
  };

  const chosenCount = parseResult
    ? parseResult.shifts.filter((s) => selectedShiftKeys[`${s.isoDate}__${s.shiftKind}`]).length
    : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#121417]/55 dark:bg-black/70 backdrop-blur-[1px]">
      <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl">
        {/* Modal Header */}
        <div className="px-5 py-3.5 border-b border-[#D4DAE1] dark:border-[#3A414B] bg-[#ECEFF2]/60 dark:bg-[#23282F] flex items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
              Автоматическая загрузка реализации из Shelf GasStation
              {preset?.isoDate && (
                <span className="ml-2 font-mono tabular-nums text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                  · {isoToRuDate(preset.isoDate)}
                  {preset.shiftKind ? ` (${shiftKindLabel(preset.shiftKind)})` : ''}
                </span>
              )}
            </h2>
            <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
              Обновляет только 5 столбцов: Заправлено авто, Наличка, Банковская, Топливная, Ведомость (показания КУ, эл.счётчика и УЗГ не затрагиваются)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] hover:bg-[#ECEFF2] dark:hover:bg-[#2B313A] rounded-md"
            aria-label="Закрыть окно"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          <div className="bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4 space-y-3">
            {!shelfConfigured && (
              <div className="text-xs text-[#121417] dark:text-[#F3F5F7] bg-[#FDF8D6] dark:bg-[#2E2B14] border border-[#E6C800]/60 dark:border-[#E6C800]/40 rounded-md px-3 py-2">
                В файле <span className="font-mono">.env</span> не указаны учётные данные{' '}
                <span className="font-mono">SHELF_LOGIN</span> /{' '}
                <span className="font-mono">SHELF_PASSWORD</span>. Заполните их на ПК станции, чтобы
                включить автоматическую загрузку реализации из Shelf.
              </div>
            )}

            {isOperator && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-[#5B6470] dark:text-[#A7B0BA] font-medium">Быстрый выбор смены:</span>
                {operatorWindow.allowPrevNight && (
                  <button
                    type="button"
                    onClick={() => {
                      setDateBegin(operatorWindow.yesterdayIso);
                      setTimeBegin(config.nightStartTime || '20:00');
                      setDateEnd(todayIso);
                      setTimeEnd('07:59');
                    }}
                    className={`px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors ${
                      dateBegin === operatorWindow.yesterdayIso
                        ? 'bg-[#E6C800] text-[#121417] border-[#E6C800] font-semibold'
                        : 'bg-white dark:bg-[#1B1F24] text-[#5B6470] dark:text-[#A7B0BA] border-[#BFC7D1] dark:border-[#3A414B]'
                    }`}
                  >
                    Вчерашняя ночь ({isoToRuDate(operatorWindow.yesterdayIso)} 20:00 – {isoToRuDate(todayIso)} 07:59)
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setDateBegin(todayIso);
                    setTimeBegin(config.dayStartTime || '08:00');
                    setDateEnd(todayIso);
                    setTimeEnd('19:59');
                  }}
                  className={`px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors ${
                    dateBegin === todayIso && dateEnd === todayIso
                      ? 'bg-[#E6C800] text-[#121417] border-[#E6C800] font-semibold'
                      : 'bg-white dark:bg-[#1B1F24] text-[#5B6470] dark:text-[#A7B0BA] border-[#BFC7D1] dark:border-[#3A414B]'
                  }`}
                >
                  Сегодня день ({isoToRuDate(todayIso)})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDateBegin(todayIso);
                    setTimeBegin(config.nightStartTime || '20:00');
                    setDateEnd(addDaysIso(todayIso, 1));
                    setTimeEnd('07:59');
                  }}
                  className={`px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors ${
                    dateBegin === todayIso && dateEnd === addDaysIso(todayIso, 1)
                      ? 'bg-[#E6C800] text-[#121417] border-[#E6C800] font-semibold'
                      : 'bg-white dark:bg-[#1B1F24] text-[#5B6470] dark:text-[#A7B0BA] border-[#BFC7D1] dark:border-[#3A414B]'
                  }`}
                >
                  Сегодня ночь ({isoToRuDate(todayIso)} 20:00 – завтра 07:59)
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <label className="space-y-1 text-xs">
                <span className="text-[#5B6470] dark:text-[#A7B0BA] font-medium">Дата начала</span>
                <input
                  type="date"
                  value={dateBegin}
                  disabled={isOperator}
                  onChange={(e) => setDateBegin(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-white dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md font-mono tabular-nums text-xs disabled:opacity-60"
                />
              </label>
              <label className="space-y-1 text-xs">
                <span className="text-[#5B6470] dark:text-[#A7B0BA] font-medium">Время начала</span>
                <input
                  type="time"
                  value={timeBegin}
                  onChange={(e) => setTimeBegin(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-white dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md font-mono tabular-nums text-xs"
                />
              </label>
              <label className="space-y-1 text-xs">
                <span className="text-[#5B6470] dark:text-[#A7B0BA] font-medium">Дата окончания</span>
                <input
                  type="date"
                  value={dateEnd}
                  disabled={isOperator}
                  onChange={(e) => setDateEnd(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-white dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md font-mono tabular-nums text-xs disabled:opacity-60"
                />
              </label>
              <label className="space-y-1 text-xs">
                <span className="text-[#5B6470] dark:text-[#A7B0BA] font-medium">Время окончания</span>
                <input
                  type="time"
                  value={timeEnd}
                  onChange={(e) => setTimeEnd(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-white dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md font-mono tabular-nums text-xs"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-end gap-3">
              <label className="space-y-1 text-xs flex-1 min-w-[220px]">
                <span className="text-[#5B6470] dark:text-[#A7B0BA] font-medium">Код отчёта реализации Shelf</span>
                {discoveredReports.length > 0 ? (
                  <select
                    value={reportCode}
                    onChange={(e) => setReportCode(e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-white dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md text-xs"
                  >
                    {discoveredReports.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label} ({opt.value})
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={reportCode}
                    onChange={(e) => setReportCode(e.target.value)}
                    placeholder="Например: ReportSale или ReportShift"
                    className="w-full px-2.5 py-1.5 bg-white dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] placeholder:text-[#7A8491] dark:placeholder:text-[#7B8591] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md font-mono text-xs"
                  />
                )}
              </label>

              <button
                type="button"
                disabled={!shelfConfigured || isDiscovering}
                onClick={() => void handleDiscoverReports()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#121417] dark:text-[#F3F5F7] bg-white dark:bg-[#1B1F24] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md hover:bg-[#ECEFF2] dark:hover:bg-[#2B313A] disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isDiscovering ? 'animate-spin' : ''}`} />
                Определить отчёты Shelf
              </button>

              <button
                type="button"
                disabled={!shelfConfigured || isLoading}
                onClick={() => void handleFetchFromServer()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-[#E6C800] text-[#121417] hover:bg-[#F2D829] rounded-md disabled:opacity-50 whitespace-nowrap"
              >
                <CloudDownload className="w-3.5 h-3.5" />
                {isLoading ? 'Загрузка...' : 'Загрузить и сверить'}
              </button>
            </div>
          </div>

          {error && (
            <div className="bg-[#FEF2F2] dark:bg-[#2A1519] border border-[#DC2626]/60 dark:border-[#F87171]/50 text-[#DC2626] dark:text-[#FCA5A5] rounded-lg px-3.5 py-2.5 text-xs">
              {error}
            </div>
          )}

          {/* Unmatched payment types resolver */}
          {parseResult && parseResult.unmatchedLabels.length > 0 && (
            <div className="bg-[#FDF8D6] dark:bg-[#2E2B14] border border-[#E6C800]/60 dark:border-[#E6C800]/40 rounded-lg p-3.5 space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#9A7B00] dark:text-[#E6C800]">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                Найдены новые названия видов оплаты — укажите, в какую колонку их засчитать:
              </div>
              <div className="space-y-1.5">
                {parseResult.unmatchedLabels.map((label) => (
                  <div
                    key={label}
                    className="flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <span className="font-mono text-[#121417] dark:text-[#F3F5F7]">«{label}»</span>
                    <div className="flex items-center gap-1.5">
                      {(Object.keys(BUCKET_LABELS) as PaymentBucketKey[]).map((key) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => handleApplyUnmatchedOverride(label, key)}
                          className={`px-2 py-1 rounded border text-[11px] font-medium transition-colors ${
                            unmatchedOverrides[label] === key
                              ? 'bg-[#E6C800] text-[#121417] border-[#E6C800] font-semibold'
                              : 'bg-white dark:bg-[#1B1F24] text-[#5B6470] dark:text-[#A7B0BA] border-[#BFC7D1] dark:border-[#3A414B] hover:bg-[#ECEFF2] dark:hover:bg-[#23282F]'
                          }`}
                        >
                          {BUCKET_LABELS[key]}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Diff Preview Table */}
          {parseResult && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                <span>
                  Разобрано строк:{' '}
                  <strong className="font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">{parseResult.totalRowsParsed}</strong> · Режим:{' '}
                  <strong className="text-[#121417] dark:text-[#F3F5F7]">
                    {parseResult.mode === 'receipts'
                      ? 'Почековый (авторазбивка по сменам)'
                      : 'Сводный'}
                  </strong>
                </span>
                <span>Смен к обновлению: {chosenCount}</span>
              </div>

              {parseResult.shifts.length === 0 ? (
                <div className="p-6 text-center text-xs text-[#5B6470] dark:text-[#A7B0BA] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg">
                  Не найдено смен с ненулевой реализацией за выбранный период.
                </div>
              ) : (
                <div className="border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-[#ECEFF2] dark:bg-[#23282F] border-b border-[#D4DAE1] dark:border-[#3A414B] text-[#5B6470] dark:text-[#A7B0BA]">
                        <th className="p-2 text-center w-8">✓</th>
                        <th className="p-2 text-left">Дата и смена</th>
                        <th className="p-2 text-right">Авто (было → станет)</th>
                        <th className="p-2 text-right">Наличка м³</th>
                        <th className="p-2 text-right">Банковская м³</th>
                        <th className="p-2 text-right">Топливная м³</th>
                        <th className="p-2 text-right">Ведомость м³</th>
                      </tr>
                    </thead>
                    <tbody>
                      {parseResult.shifts.map((s) => {
                        const key = `${s.isoDate}__${s.shiftKind}`;
                        const existing = entryMap.get(key);
                        const checked = Boolean(selectedShiftKeys[key]);
                        return (
                          <tr key={key} className="border-b border-[#D4DAE1] dark:border-[#2B313A] last:border-b-0 text-[#121417] dark:text-[#F3F5F7]">
                            <td className="p-2 text-center">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) =>
                                  setSelectedShiftKeys((prev) => ({
                                    ...prev,
                                    [key]: e.target.checked,
                                  }))
                                }
                                className="accent-[#2E8B3C] dark:accent-[#E6C800]"
                              />
                            </td>
                            <td className="p-2 whitespace-nowrap">
                              <span className="font-mono tabular-nums font-medium text-[#121417] dark:text-[#F3F5F7]">
                                {isoToRuDate(s.isoDate)}
                              </span>{' '}
                              <span className="text-[#5B6470] dark:text-[#A7B0BA]">{shiftKindLabel(s.shiftKind)}</span>
                              {!existing && (
                                <span className="ml-1.5 text-[10px] text-[#2E8B3C] dark:text-[#46B958] font-medium">
                                  (новая смена)
                                </span>
                              )}
                            </td>
                            <td className="p-2 text-right font-mono tabular-nums whitespace-nowrap">
                              <span className="text-[#7A8491] dark:text-[#7B8591]">
                                {existing?.vehiclesCount ?? '—'}
                              </span>{' '}
                              → <strong className="text-[#121417] dark:text-[#F3F5F7]">{s.vehiclesCount}</strong>
                            </td>
                            <td className="p-2 text-right font-mono tabular-nums">
                              {formatRuNum(s.soldCashM3, 2)}
                            </td>
                            <td className="p-2 text-right font-mono tabular-nums">
                              {formatRuNum(s.soldBankM3, 2)}
                            </td>
                            <td className="p-2 text-right font-mono tabular-nums">
                              {formatRuNum(s.soldFuelCardM3, 2)}
                            </td>
                            <td className="p-2 text-right font-mono tabular-nums">
                              {formatRuNum(s.soldStatementM3, 2)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[#D4DAE1] dark:border-[#3A414B] bg-[#ECEFF2] dark:bg-[#23282F] flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] bg-white dark:bg-[#1B1F24] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md hover:bg-[#F4F5F7] dark:hover:bg-[#2B313A]"
          >
            Отмена
          </button>
          <button
            type="button"
            disabled={chosenCount === 0}
            onClick={handleConfirmApply}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold bg-[#E6C800] text-[#121417] hover:bg-[#F2D829] rounded-md disabled:opacity-40"
          >
            <Check className="w-3.5 h-3.5" />
            Применить к журналу ({chosenCount})
          </button>
        </div>
      </div>
    </div>
  );
};
