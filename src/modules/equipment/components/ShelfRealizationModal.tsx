import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CloudDownload,
  RefreshCw,
  Upload,
  X,
} from 'lucide-react';
import {
  EquipmentShiftEntry,
  EquipmentShiftKind,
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

interface ShelfRealizationModalProps {
  isOpen: boolean;
  shelfConfigured: boolean;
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
  config,
  entries,
  preset,
  onClose,
  onUpdateShelfConfig,
  onApplyShifts,
}) => {
  const defaultDate =
    preset?.isoDate ||
    entries[entries.length - 1]?.isoDate ||
    new Date().toISOString().slice(0, 10);

  const [tab, setTab] = useState<'server' | 'csv'>(shelfConfigured ? 'server' : 'csv');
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
  const [lastFileName, setLastFileName] = useState<string>('');
  const [parseResult, setParseResult] = useState<ShelfRealizationParseResult | null>(null);
  const [selectedShiftKeys, setSelectedShiftKeys] = useState<Record<string, boolean>>({});
  const [unmatchedOverrides, setUnmatchedOverrides] = useState<Record<string, PaymentBucketKey>>({});

  const csvInputRef = useRef<HTMLInputElement>(null);

  const entryMap = useMemo(() => {
    const map = new Map<string, EquipmentShiftEntry>();
    for (const e of entries) {
      map.set(`${e.isoDate}__${e.shiftKind}`, e);
    }
    return map;
  }, [entries]);

  if (!isOpen) return null;

  const processBuffer = (buffer: ArrayBuffer, fileName: string, activeConfig = config) => {
    setLastRawBuffer(buffer);
    setLastFileName(fileName);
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
  };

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

  const handleFetchFromServer = async () => {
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
      const { buffer, fileName } = await fetchShelfRealizationCsvFromServer({
        reportCode: cleanCode,
        dateBegin,
        timeBegin,
        dateEnd,
        timeEnd,
        product: config.productCode,
        payment: config.paymentCode,
      });
      processBuffer(buffer, fileName);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка выгрузки отчёта из Shelf.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleUploadCsv = async (file: File) => {
    setIsLoading(true);
    setError(null);
    try {
      const buffer = await file.arrayBuffer();
      processBuffer(buffer, file.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось разобрать CSV-файл.');
    } finally {
      setIsLoading(false);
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
        processBuffer(lastRawBuffer, lastFileName, nextConfig);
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
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45">
      <div className="bg-white border border-[#E2E8F0] rounded-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl">
        {/* Modal Header */}
        <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-[#0F172A]">
              Подгрузка реализации и заправок из Shelf GasStation
            </h2>
            <p className="text-xs text-[#64748B]">
              Обновляет только 5 столбцов: Заправлено авто, Наличка, Банковская, Топливная, Ведомость (показания КУ, эл.счётчика и УЗГ не затрагиваются)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-[#64748B] hover:text-[#0F172A] rounded-md"
            aria-label="Закрыть окно"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          {/* Source Switcher */}
          <div className="inline-flex items-center p-1 bg-[#F1F5F9] rounded-lg">
            <button
              type="button"
              onClick={() => setTab('server')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                tab === 'server'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              С сервера Shelf {shelfConfigured ? '(подключён)' : '(не настроен .env)'}
            </button>
            <button
              type="button"
              onClick={() => setTab('csv')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                tab === 'csv'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              Из CSV-отчёта Shelf (вручную)
            </button>
          </div>

          {tab === 'server' ? (
            <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-4 space-y-3">
              {!shelfConfigured && (
                <div className="text-xs text-[#B45309] bg-[#FFFBEB] border border-[#FDE68A] rounded-md px-3 py-2">
                  В файле <span className="font-mono">.env</span> не указаны SHELF_LOGIN / SHELF_PASSWORD. На локальном ПК станции заполните их или используйте вкладку «Из CSV-отчёта Shelf».
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <label className="space-y-1 text-xs">
                  <span className="text-[#475569] font-medium">Дата начала</span>
                  <input
                    type="date"
                    value={dateBegin}
                    onChange={(e) => setDateBegin(e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-white border border-[#CBD5E1] rounded-md font-mono text-xs"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="text-[#475569] font-medium">Время начала</span>
                  <input
                    type="time"
                    value={timeBegin}
                    onChange={(e) => setTimeBegin(e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-white border border-[#CBD5E1] rounded-md font-mono text-xs"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="text-[#475569] font-medium">Дата окончания</span>
                  <input
                    type="date"
                    value={dateEnd}
                    onChange={(e) => setDateEnd(e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-white border border-[#CBD5E1] rounded-md font-mono text-xs"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="text-[#475569] font-medium">Время окончания</span>
                  <input
                    type="time"
                    value={timeEnd}
                    onChange={(e) => setTimeEnd(e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-white border border-[#CBD5E1] rounded-md font-mono text-xs"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-end gap-3">
                <label className="space-y-1 text-xs flex-1 min-w-[220px]">
                  <span className="text-[#475569] font-medium">Код отчёта реализации Shelf</span>
                  {discoveredReports.length > 0 ? (
                    <select
                      value={reportCode}
                      onChange={(e) => setReportCode(e.target.value)}
                      className="w-full px-2.5 py-1.5 bg-white border border-[#CBD5E1] rounded-md text-xs"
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
                      className="w-full px-2.5 py-1.5 bg-white border border-[#CBD5E1] rounded-md font-mono text-xs"
                    />
                  )}
                </label>

                <button
                  type="button"
                  disabled={!shelfConfigured || isDiscovering}
                  onClick={() => void handleDiscoverReports()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white border border-[#CBD5E1] rounded-md hover:bg-[#F1F5F9] disabled:opacity-50 whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isDiscovering ? 'animate-spin' : ''}`} />
                  Определить отчёты Shelf
                </button>

                <button
                  type="button"
                  disabled={!shelfConfigured || isLoading}
                  onClick={() => void handleFetchFromServer()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B] disabled:opacity-50 whitespace-nowrap"
                >
                  <CloudDownload className="w-3.5 h-3.5" />
                  {isLoading ? 'Загрузка...' : 'Загрузить и сверить'}
                </button>
              </div>
            </div>
          ) : (
            <div className="bg-[#F8FAFC] border border-dashed border-[#CBD5E1] rounded-lg p-5 text-center space-y-2.5">
              <input
                ref={csvInputRef}
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleUploadCsv(file);
                  e.target.value = '';
                }}
              />
              <p className="text-xs font-semibold text-[#0F172A]">
                Выберите CSV-выгрузку отчёта реализации из Shelf GasStation
              </p>
              <p className="text-xs text-[#64748B] max-w-lg mx-auto">
                Поддерживаются как почековые отчёты (с датой, временем, объёмом м³ и типом оплаты), так и сводные отчёты за смену в кодировке Windows-1251 или UTF-8.
              </p>
              <button
                type="button"
                onClick={() => csvInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0F172A] rounded-lg hover:bg-[#1E293B]"
              >
                <Upload className="w-3.5 h-3.5" />
                Выбрать CSV-файл реализации
              </button>
              {lastFileName && (
                <p className="text-[11px] font-mono text-[#475569]">Файл: {lastFileName}</p>
              )}
            </div>
          )}

          {error && (
            <div className="bg-[#FEF2F2] border border-[#FCA5A5] text-[#B91C1C] rounded-lg px-3.5 py-2.5 text-xs">
              {error}
            </div>
          )}

          {/* Unmatched payment types resolver */}
          {parseResult && parseResult.unmatchedLabels.length > 0 && (
            <div className="bg-[#FFFBEB] border border-[#FDE68A] rounded-lg p-3.5 space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#92400E]">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                Найдены новые названия видов оплаты — укажите, в какую колонку их засчитать:
              </div>
              <div className="space-y-1.5">
                {parseResult.unmatchedLabels.map((label) => (
                  <div key={label} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-mono text-[#0F172A]">«{label}»</span>
                    <div className="flex items-center gap-1.5">
                      {(Object.keys(BUCKET_LABELS) as PaymentBucketKey[]).map((key) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => handleApplyUnmatchedOverride(label, key)}
                          className={`px-2 py-1 rounded border text-[11px] font-medium transition-colors ${
                            unmatchedOverrides[label] === key
                              ? 'bg-[#0F172A] text-white border-[#0F172A]'
                              : 'bg-white text-[#334155] border-[#CBD5E1] hover:bg-[#F1F5F9]'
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
              <div className="flex items-center justify-between text-xs text-[#475569]">
                <span>
                  Разобрано строк: <strong className="font-mono">{parseResult.totalRowsParsed}</strong> · Режим:{' '}
                  <strong>{parseResult.mode === 'receipts' ? 'Почековый (авторазбивка по сменам)' : 'Сводный'}</strong>
                </span>
                <span>Смен к обновлению: {chosenCount}</span>
              </div>

              {parseResult.shifts.length === 0 ? (
                <div className="p-6 text-center text-xs text-[#64748B] border border-[#E2E8F0] rounded-lg">
                  Не найдено смен с ненулевой реализацией в загруженном отчёте.
                </div>
              ) : (
                <div className="border border-[#E2E8F0] rounded-lg overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#475569]">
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
                          <tr key={key} className="border-b border-[#E2E8F0] last:border-b-0">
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
                              />
                            </td>
                            <td className="p-2 whitespace-nowrap">
                              <span className="font-mono font-medium text-[#0F172A]">
                                {isoToRuDate(s.isoDate)}
                              </span>{' '}
                              <span className="text-[#475569]">{shiftKindLabel(s.shiftKind)}</span>
                              {!existing && (
                                <span className="ml-1.5 text-[10px] text-[#16A34A] font-medium">
                                  (новая смена)
                                </span>
                              )}
                            </td>
                            <td className="p-2 text-right font-mono tabular-nums whitespace-nowrap">
                              <span className="text-[#94A3B8]">
                                {existing?.vehiclesCount ?? '—'}
                              </span>{' '}
                              → <strong className="text-[#0F172A]">{s.vehiclesCount}</strong>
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
        <div className="px-5 py-3 border-t border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 text-xs font-medium text-[#475569] bg-white border border-[#CBD5E1] rounded-md hover:bg-[#F1F5F9]"
          >
            Отмена
          </button>
          <button
            type="button"
            disabled={chosenCount === 0}
            onClick={handleConfirmApply}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B] disabled:opacity-40"
          >
            <Check className="w-3.5 h-3.5" />
            Применить к журналу ({chosenCount})
          </button>
        </div>
      </div>
    </div>
  );
};
