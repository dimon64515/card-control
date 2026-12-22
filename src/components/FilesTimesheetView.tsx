import React, { useMemo, useRef, useState } from 'react';
import {
  FileSpreadsheet,
  FileText,
  HardDrive,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  AuditAnalysis,
  AuditRules,
  ReportDataset,
  ShelfPeriodPreset,
  ShelfServerStatus,
  ShelfSyncSchedule,
  ShelfSyncSettings,
  ShiftRecord,
  TimesheetState,
} from '../types/audit';
import {
  formatDateFromUtcMs,
  formatInt,
  formatMoney,
  formatPct,
  isoToRuDate,
  parseTimeToMinutes,
  toIsoDateFromUtcMs,
} from '../lib/formatters';
import { buildShiftIntervalMs } from '../lib/xlsmParser';
import { presetRangeSummary, resolveShelfDateRange } from '../lib/shelfClient';
import { shiftTypeRuLabel } from './StatusText';

interface FilesTimesheetViewProps {
  reports: ReportDataset[];
  activeReport: ReportDataset | null;
  analysis: AuditAnalysis | null;
  timesheet: TimesheetState | null;
  rules: AuditRules;
  xlsmHasRawBuffer: boolean;
  uploadError: string | null;
  uploadSuccess: string | null;
  shelfStatus: ShelfServerStatus | null;
  shelfSync: ShelfSyncSettings;
  isSyncingShelf: boolean;
  isSyncingTimesheet: boolean;
  onUpdateShelfSync: (next: ShelfSyncSettings) => void;
  onSyncShelf: () => Promise<void>;
  onSyncLocalTimesheet: () => Promise<void>;
  onUploadCsv: (file: File) => Promise<void>;
  onUploadXlsm: (file: File) => Promise<void>;
  onChangeXlsmSheet: (sheetName: string) => void;
  onSelectReport: (id: string) => void;
  onDeleteReport: (id: string) => void;
  onClearTimesheet: () => void;
  onAddManualShift: (shift: ShiftRecord) => void;
  onDeleteShift: (shiftId: string) => void;
}

const PRESETS: ShelfPeriodPreset[] = ['today', 'yesterday', '7d', '14d', 'month', 'custom'];

function formatSyncTimestamp(iso: string | null): string {
  if (!iso) return 'ещё не выполнялась';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function FilesTimesheetView({
  reports,
  activeReport,
  analysis,
  timesheet,
  rules,
  xlsmHasRawBuffer,
  uploadError,
  uploadSuccess,
  shelfStatus,
  shelfSync,
  isSyncingShelf,
  isSyncingTimesheet,
  onUpdateShelfSync,
  onSyncShelf,
  onSyncLocalTimesheet,
  onUploadCsv,
  onUploadXlsm,
  onChangeXlsmSheet,
  onSelectReport,
  onDeleteReport,
  onClearTimesheet,
  onAddManualShift,
  onDeleteShift,
}: FilesTimesheetViewProps) {
  const csvInputRef = useRef<HTMLInputElement>(null);
  const xlsmInputRef = useRef<HTMLInputElement>(null);

  const [csvDragging, setCsvDragging] = useState(false);
  const [xlsmDragging, setXlsmDragging] = useState(false);
  const [showAllDates, setShowAllDates] = useState(!activeReport);
  const [shiftSearch, setShiftSearch] = useState('');

  const resolvedRange = useMemo(() => resolveShelfDateRange(shelfSync), [shelfSync]);

  // Inline manual shift override form
  const [manualDate, setManualDate] = useState(() =>
    activeReport
      ? toIsoDateFromUtcMs(activeReport.metadata.periodStartMs)
      : new Date().toISOString().slice(0, 10)
  );
  const [manualShiftRaw, setManualShiftRaw] = useState('день');
  const [manualFiller, setManualFiller] = useState('');
  const [manualMachinist, setManualMachinist] = useState('');
  const [manualFormError, setManualFormError] = useState<string | null>(null);

  const handleCsvDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setCsvDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void onUploadCsv(file);
  };

  const handleXlsmDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setXlsmDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void onUploadXlsm(file);
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setManualFormError(null);
    const filler = manualFiller.trim();
    if (!manualDate || !filler) {
      setManualFormError('Укажите дату и фамилию наполнителя.');
      return;
    }

    const parts = manualDate.split('-').map(Number);
    if (parts.length !== 3) {
      setManualFormError('Некорректная дата.');
      return;
    }
    const [year, month, day] = parts;
    const dayStartMin = parseTimeToMinutes(rules.dayStartTime, 8 * 60);
    const nightStartMin = parseTimeToMinutes(rules.nightStartTime, 20 * 60);
    const interval = buildShiftIntervalMs(
      year,
      month,
      day,
      manualShiftRaw,
      dayStartMin,
      nightStartMin
    );
    if (!interval) {
      setManualFormError('Укажите тип смены: день, ночь или интервал вида 00:00 - 08:00.');
      return;
    }

    onAddManualShift({
      id: `manual_${manualDate}_${interval.shiftType}_${Date.now()}`,
      dateStr: isoToRuDate(manualDate),
      isoDate: manualDate,
      shiftRaw: manualShiftRaw.trim(),
      shiftType: interval.shiftType,
      startMs: interval.startMs,
      endMs: interval.endMs,
      priority: interval.priority + 1, // Manual correction overrides imported row
      fillerName: filler,
      machinistName: manualMachinist.trim(),
      source: 'manual',
    });

    setManualFiller('');
    setManualMachinist('');
  };

  const visibleShifts = useMemo(() => {
    if (!timesheet) return [];
    const q = shiftSearch.trim().toLowerCase();
    const minMs = activeReport ? activeReport.metadata.periodStartMs - 24 * 60 * 60 * 1000 : null;
    const maxMs = activeReport ? activeReport.metadata.periodEndMs + 24 * 60 * 60 * 1000 : null;

    return timesheet.shifts.filter((s) => {
      if (!showAllDates && minMs !== null && maxMs !== null && (s.endMs < minMs || s.startMs > maxMs)) {
        return false;
      }
      if (!q) return true;
      return (
        s.dateStr.toLowerCase().includes(q) ||
        s.fillerName.toLowerCase().includes(q) ||
        s.machinistName.toLowerCase().includes(q) ||
        s.shiftRaw.toLowerCase().includes(q)
      );
    });
  }, [timesheet, showAllDates, shiftSearch, activeReport]);

  return (
    <div className="space-y-6">
      {uploadError && (
        <div className="bg-white border border-[#DC2626] rounded-lg px-4 py-3 text-xs text-[#DC2626] font-medium">
          {uploadError}
        </div>
      )}
      {uploadSuccess && (
        <div className="bg-white border border-[#16A34A] rounded-lg px-4 py-3 text-xs text-[#16A34A] font-medium">
          {uploadSuccess}
        </div>
      )}

      {/* Automated Shelf GasStation Sync */}
      <section className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#0F172A]">
              Автоматическая загрузка из Shelf GasStation
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              Прямое скачивание отчёта «Документы по дисконтным картам» с{' '}
              <span className="font-mono text-[#0F172A]">
                {shelfStatus?.baseUrl ?? 'https://kabinet.gaz-limon.crazedns.ru'}
              </span>{' '}
              через локальный сервер
            </p>
          </div>
          <div className="text-xs font-medium whitespace-nowrap shrink-0">
            {shelfStatus === null ? (
              <span className="text-[#64748B]">Локальный сервер не обнаружен</span>
            ) : shelfStatus.configured ? (
              <span className="text-[#16A34A]">Подключено (.env)</span>
            ) : (
              <span className="text-[#D97706]">Требуется настройка .env</span>
            )}
          </div>
        </div>

        {shelfStatus && !shelfStatus.configured && (
          <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-md px-4 py-3 text-xs text-[#475569] space-y-1.5">
            <p className="font-medium text-[#0F172A]">
              Логин и пароль хранятся только локально на вашем компьютере в файле{' '}
              <span className="font-mono">.env</span>:
            </p>
            <p>
              1. В окне Windows CLI-монитора нажмите <span className="font-mono font-semibold text-[#0F172A]">[E]</span> (или скопируйте{' '}
              <span className="font-mono">.env.example</span> в <span className="font-mono">.env</span>).
            </p>
            <p>
              2. Укажите <span className="font-mono text-[#0F172A]">SHELF_LOGIN</span>,{' '}
              <span className="font-mono text-[#0F172A]">SHELF_PASSWORD</span> и при желании путь к табелю{' '}
              <span className="font-mono text-[#0F172A]">TIMESHEET_FILE_PATH</span>.
            </p>
            <p>
              3. Нажмите <span className="font-mono font-semibold text-[#0F172A]">[R]</span> в CLI-мониторе для перезапуска сервера и обновите страницу.
            </p>
          </div>
        )}

        {/* Period Presets & Action Controls */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg w-fit">
            {PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => onUpdateShelfSync({ ...shelfSync, preset })}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  shelfSync.preset === preset
                    ? 'bg-white text-[#0F172A] shadow-xs'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                {presetRangeSummary(preset)}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <label className="inline-flex items-center gap-2 text-xs text-[#64748B]">
              <span>Автообновление:</span>
              <select
                aria-label="Расписание автообновления Shelf"
                value={shelfSync.schedule}
                onChange={(e) =>
                  onUpdateShelfSync({
                    ...shelfSync,
                    schedule: e.target.value as ShelfSyncSchedule,
                  })
                }
                className="px-2.5 py-1.5 text-xs bg-[#F8FAFC] border border-[#E2E8F0] rounded-md text-[#0F172A]"
              >
                <option value="off">Вручную</option>
                <option value="15m">Каждые 15 мин</option>
                <option value="60m">Каждый час</option>
                <option value="shift">После пересменки (08:05 / 20:05)</option>
              </select>
            </label>

            <button
              type="button"
              disabled={!shelfStatus?.configured || isSyncingShelf}
              onClick={() => void onSyncShelf()}
              className={`inline-flex items-center gap-2 px-4 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                shelfStatus?.configured && !isSyncingShelf
                  ? 'bg-[#0F172A] text-white hover:bg-[#1E293B]'
                  : 'bg-[#E2E8F0] text-[#94A3B8] cursor-not-allowed'
              }`}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncingShelf ? 'animate-spin' : ''}`} />
              {isSyncingShelf ? 'Загрузка с Shelf...' : 'Загрузить с Shelf'}
            </button>
          </div>
        </div>

        {/* Custom Date/Time Range Inputs */}
        {shelfSync.preset === 'custom' && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 border-t border-[#E2E8F0]">
            <div>
              <label className="block text-[11px] font-medium text-[#64748B] mb-1">Дата с</label>
              <input
                type="date"
                value={shelfSync.customDateBegin}
                onChange={(e) =>
                  onUpdateShelfSync({ ...shelfSync, customDateBegin: e.target.value })
                }
                className="w-full px-2.5 py-1.5 text-xs bg-[#F8FAFC] border border-[#E2E8F0] rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#64748B] mb-1">Время с</label>
              <input
                type="time"
                value={shelfSync.customTimeBegin}
                onChange={(e) =>
                  onUpdateShelfSync({ ...shelfSync, customTimeBegin: e.target.value })
                }
                className="w-full px-2.5 py-1.5 text-xs bg-[#F8FAFC] border border-[#E2E8F0] rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#64748B] mb-1">Дата по</label>
              <input
                type="date"
                value={shelfSync.customDateEnd}
                onChange={(e) =>
                  onUpdateShelfSync({ ...shelfSync, customDateEnd: e.target.value })
                }
                className="w-full px-2.5 py-1.5 text-xs bg-[#F8FAFC] border border-[#E2E8F0] rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#64748B] mb-1">Время по</label>
              <input
                type="time"
                value={shelfSync.customTimeEnd}
                onChange={(e) =>
                  onUpdateShelfSync({ ...shelfSync, customTimeEnd: e.target.value })
                }
                className="w-full px-2.5 py-1.5 text-xs bg-[#F8FAFC] border border-[#E2E8F0] rounded-md font-mono"
              />
            </div>
          </div>
        )}

        {/* Quiet Sync Metadata & Optional Local Disk XLSM Bar */}
        <div className="pt-3 border-t border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[#64748B]">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              Период запроса:{' '}
              <span className="font-mono tabular-nums text-[#0F172A]">
                {isoToRuDate(resolvedRange.dateBegin)} {resolvedRange.timeBegin} —{' '}
                {isoToRuDate(resolvedRange.dateEnd)} {resolvedRange.timeEnd}
              </span>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Последняя синхронизация:{' '}
              <span className="font-mono tabular-nums text-[#0F172A]">
                {formatSyncTimestamp(shelfSync.lastSyncedAt)}
              </span>
            </span>
          </div>

          {shelfStatus?.timesheetConfigured && (
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-1.5 text-xs text-[#475569] cursor-pointer">
                <input
                  type="checkbox"
                  checked={shelfSync.autoReloadTimesheet}
                  onChange={(e) =>
                    onUpdateShelfSync({ ...shelfSync, autoReloadTimesheet: e.target.checked })
                  }
                  className="rounded border-[#CBD5E1]"
                />
                <span>Обновлять табель с диска</span>
              </label>
              <button
                type="button"
                disabled={!shelfStatus.timesheetExists || isSyncingTimesheet}
                onClick={() => void onSyncLocalTimesheet()}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                  shelfStatus.timesheetExists && !isSyncingTimesheet
                    ? 'border-[#E2E8F0] bg-[#F8FAFC] text-[#0F172A] hover:bg-[#F1F5F9]'
                    : 'border-[#E2E8F0] text-[#94A3B8] cursor-not-allowed'
                }`}
              >
                <HardDrive className="w-3.5 h-3.5" />
                {isSyncingTimesheet
                  ? 'Чтение...'
                  : shelfStatus.timesheetExists
                    ? `Обновить ${shelfStatus.timesheetFileName}`
                    : `Файл ${shelfStatus.timesheetFileName} не найден`}
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Dual Upload Zones */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
        {/* Shelf CSV Upload */}
        <section className="bg-white border border-[#E2E8F0] rounded-lg p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-[#0F172A]">
                  1. Отчёт Shelf GasStation (.csv) — вручную
                </h2>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Выгрузка «Документы по дисконтным картам». Кодировка Windows-1251 и UTF-8 определяется автоматически.
                </p>
              </div>
              <FileText className="w-5 h-5 text-[#64748B] shrink-0" />
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setCsvDragging(true);
              }}
              onDragLeave={() => setCsvDragging(false)}
              onDrop={handleCsvDrop}
              onClick={() => csvInputRef.current?.click()}
              className={`border border-dashed rounded-lg px-4 py-7 text-center transition-colors cursor-pointer ${
                csvDragging
                  ? 'border-[#0F172A] bg-[#F8FAFC]'
                  : 'border-[#CBD5E1] hover:border-[#0F172A] bg-[#F8FAFC]/50'
              }`}
            >
              <Upload className="w-5 h-5 text-[#64748B] mx-auto mb-2" />
              <p className="text-xs font-semibold text-[#0F172A]">
                Перетащите CSV-отчёт сюда или нажмите для выбора
              </p>
              <p className="text-[11px] text-[#64748B] mt-1">
                Поддерживаются файлы формата ReportDocumentDiscard-*.csv
              </p>
              <input
                ref={csvInputRef}
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void onUploadCsv(file);
                  e.target.value = '';
                }}
              />
            </div>
          </div>

          {activeReport ? (
            <div className="pt-3 border-t border-[#E2E8F0] text-xs space-y-1 text-[#64748B]">
              <div className="flex items-center justify-between">
                <span>Активный файл:</span>
                <span className="font-mono text-[#0F172A] truncate max-w-[260px]">
                  {activeReport.fileName}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>Период / Чеков:</span>
                <span className="font-mono tabular-nums text-[#0F172A]">
                  {formatDateFromUtcMs(activeReport.metadata.periodStartMs)} —{' '}
                  {formatDateFromUtcMs(activeReport.metadata.periodEndMs)} ·{' '}
                  {formatInt(activeReport.receipts.length)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>Кодировка / Сформировал:</span>
                <span className="text-[#0F172A]">
                  {activeReport.metadata.encodingUsed}
                  {activeReport.metadata.generatedBy ? ` · ${activeReport.metadata.generatedBy}` : ''}
                </span>
              </div>
            </div>
          ) : (
            <div className="pt-3 border-t border-[#E2E8F0] text-xs text-[#64748B]">
              Отчёт Shelf ещё не загружен. Выберите выгрузку <span className="font-mono text-[#0F172A]">.csv</span> из личного кабинета GasStation.
            </div>
          )}
        </section>

        {/* XLSM Timesheet Upload */}
        <section className="bg-white border border-[#E2E8F0] rounded-lg p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-[#0F172A]">
                  2. Табель смен — «Журнал показателей» (.xlsm / .xlsx)
                </h2>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Колонки: Дата, Смена (день / ночь / 00:00 - 08:00), Фамилия машиниста, Фамилия наполнителя. Строки «сутки» пропускаются автоматически.
                </p>
              </div>
              <FileSpreadsheet className="w-5 h-5 text-[#CA8A04] shrink-0" />
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setXlsmDragging(true);
              }}
              onDragLeave={() => setXlsmDragging(false)}
              onDrop={handleXlsmDrop}
              onClick={() => xlsmInputRef.current?.click()}
              className={`border border-dashed rounded-lg px-4 py-7 text-center transition-colors cursor-pointer ${
                xlsmDragging
                  ? 'border-[#CA8A04] bg-[#FEFCE8]'
                  : 'border-[#CBD5E1] hover:border-[#0F172A] bg-[#F8FAFC]/50'
              }`}
            >
              <Upload className="w-5 h-5 text-[#64748B] mx-auto mb-2" />
              <p className="text-xs font-semibold text-[#0F172A]">
                Перетащите ваш файл .xlsm сюда или нажмите для выбора
              </p>
              <p className="text-[11px] text-[#64748B] mt-1">
                Читает .xlsm, .xlsx, .xls, .csv локально в браузере (макросы не запускаются)
              </p>
              <input
                ref={xlsmInputRef}
                type="file"
                accept=".xlsm,.xlsx,.xls,.csv"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void onUploadXlsm(file);
                  e.target.value = '';
                }}
              />
            </div>
          </div>

          {timesheet ? (
            <div className="pt-3 border-t border-[#E2E8F0] text-xs space-y-1.5 text-[#64748B]">
              <div className="flex items-center justify-between gap-2">
                <span>Файл / Лист:</span>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[#0F172A] truncate max-w-[160px]">
                    {timesheet.fileName}
                  </span>
                  {xlsmHasRawBuffer && timesheet.availableSheets.length > 1 ? (
                    <select
                      aria-label="Лист книги Excel"
                      value={timesheet.sheetName}
                      onChange={(e) => onChangeXlsmSheet(e.target.value)}
                      className="px-2 py-0.5 text-xs bg-[#F8FAFC] border border-[#E2E8F0] rounded text-[#0F172A]"
                    >
                      {timesheet.availableSheets.map((sn) => (
                        <option key={sn} value={sn}>
                          {sn}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="text-[#0F172A] font-medium">«{timesheet.sheetName}»</span>
                  )}
                </div>
              </div>
              <div className="flex items-center justify-between">
                <span>Распознано смен:</span>
                <span className="font-mono tabular-nums text-[#0F172A]">
                  {formatInt(timesheet.shifts.length)} (день: {timesheet.dayShiftsCount} · ночь:{' '}
                  {timesheet.nightShiftsCount} · 00–08: {timesheet.customShiftsCount})
                </span>
              </div>
              {analysis && (
                <div className="flex items-center justify-between">
                  <span>Покрытие активного отчёта:</span>
                  <span
                    className={`font-mono tabular-nums font-semibold ${
                      analysis.kpis.matchedReceiptsPct >= 95
                        ? 'text-[#16A34A]'
                        : analysis.kpis.matchedReceiptsPct > 0
                          ? 'text-[#D97706]'
                          : 'text-[#DC2626]'
                    }`}
                  >
                    {formatInt(analysis.kpis.matchedReceiptsCount)} из{' '}
                    {formatInt(analysis.kpis.totalReceipts)} чеков (
                    {formatPct(analysis.kpis.matchedReceiptsPct, 1)})
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between pt-1">
                <span>Диапазон дат в табеле: {timesheet.dateRangeStart} — {timesheet.dateRangeEnd}</span>
                <button
                  type="button"
                  onClick={onClearTimesheet}
                  className="text-xs font-medium text-[#DC2626] hover:underline"
                >
                  Очистить табель
                </button>
              </div>
            </div>
          ) : (
            <div className="pt-3 border-t border-[#E2E8F0] text-xs text-[#64748B]">
              Табель ещё не загружен. Дневная смена по умолчанию: <strong className="text-[#0F172A] font-mono">{rules.dayStartTime}–19:59</strong>, ночная: <strong className="text-[#0F172A] font-mono">{rules.nightStartTime}–07:59</strong> след. дня.
            </div>
          )}
        </section>
      </div>

      {/* Stored Report History */}
      <section className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0]">
          <h2 className="text-sm font-semibold text-[#0F172A]">
            История загруженных отчётов Shelf (локально в браузере)
          </h2>
          <p className="text-xs text-[#64748B] mt-0.5">
            Переключайтесь между сохранёнными периодами для сравнения смен и наполнителей
          </p>
        </div>

        {reports.length === 0 ? (
          <div className="px-5 py-8 text-center text-xs text-[#64748B]">
            Загруженных отчётов пока нет. Добавьте первый CSV-файл в блоке выше.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-[#64748B]">
                  <th className="py-2.5 px-5">Файл</th>
                  <th className="py-2.5 px-3">Период</th>
                  <th className="py-2.5 px-3 text-right">Чеков</th>
                  <th className="py-2.5 px-3 text-right">Сумма скидок</th>
                  <th className="py-2.5 px-3">Кодировка</th>
                  <th className="py-2.5 px-5 text-right">Действие</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] text-xs">
                {reports.map((rep) => {
                  const isActive = activeReport?.id === rep.id;
                  const totalDisc =
                    rep.metadata.reportedTotalDiscount ??
                    rep.receipts.reduce((acc, r) => acc + r.estimatedDiscount, 0);
                  return (
                    <tr key={rep.id} className={isActive ? 'bg-[#F8FAFC]' : 'hover:bg-[#F8FAFC]'}>
                      <td className="py-2.5 px-5 font-mono text-[#0F172A]">
                        {rep.fileName}
                        {isActive && (
                          <span className="ml-2 font-sans text-[#16A34A] font-semibold">
                            · Активный
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-[#64748B] whitespace-nowrap">
                        {formatDateFromUtcMs(rep.metadata.periodStartMs)} —{' '}
                        {formatDateFromUtcMs(rep.metadata.periodEndMs)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#0F172A]">
                        {formatInt(rep.receipts.length)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#0F172A]">
                        {formatMoney(totalDisc)}
                      </td>
                      <td className="py-2.5 px-3 text-[#64748B]">{rep.metadata.encodingUsed}</td>
                      <td className="py-2.5 px-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-3">
                          {!isActive && (
                            <button
                              type="button"
                              onClick={() => onSelectReport(rep.id)}
                              className="font-semibold text-[#0F172A] hover:text-[#CA8A04]"
                            >
                              Открыть
                            </button>
                          )}
                          {reports.length > 1 && (
                            <button
                              type="button"
                              onClick={() => onDeleteReport(rep.id)}
                              className="text-[#64748B] hover:text-[#DC2626]"
                              title="Удалить отчёт"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Manual Shift Override & Recognized XLSM Schedule */}
      <section className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#0F172A]">
              График смен из табеля и ручные правки
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              Можно добавить или скорректировать отдельную смену вручную (имеет приоритет над строкой из XLSM)
            </p>
          </div>
          {timesheet && (
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="inline-flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg">
                <button
                  type="button"
                  onClick={() => setShowAllDates(false)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    !showAllDates ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#64748B]'
                  }`}
                >
                  Период отчёта
                </button>
                <button
                  type="button"
                  onClick={() => setShowAllDates(true)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    showAllDates ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#64748B]'
                  }`}
                >
                  Все даты ({timesheet.shifts.length})
                </button>
              </div>
              <div className="relative w-56">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={shiftSearch}
                  onChange={(e) => setShiftSearch(e.target.value)}
                  placeholder="Поиск даты или ФИО..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg"
                />
              </div>
            </div>
          )}
        </div>

        {/* Manual Shift Form */}
        <form
          onSubmit={handleManualSubmit}
          className="px-5 py-3.5 bg-[#F8FAFC] border-b border-[#E2E8F0] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 items-end"
        >
          <div>
            <label className="block text-[11px] font-medium text-[#64748B] mb-1">Дата</label>
            <input
              type="date"
              value={manualDate}
              onChange={(e) => setManualDate(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-md font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-[#64748B] mb-1">Смена</label>
            <select
              value={manualShiftRaw}
              onChange={(e) => setManualShiftRaw(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-md"
            >
              <option value="день">день (08:00–19:59)</option>
              <option value="ночь">ночь (20:00–07:59)</option>
              <option value="00:00 - 08:00">00:00 - 08:00 (приоритет)</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-[#64748B] mb-1">
              Фамилия наполнителя
            </label>
            <input
              type="text"
              value={manualFiller}
              onChange={(e) => setManualFiller(e.target.value)}
              placeholder="Например: Косаева В.А."
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-md"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-[#64748B] mb-1">
              Фамилия машиниста (опц.)
            </label>
            <input
              type="text"
              value={manualMachinist}
              onChange={(e) => setManualMachinist(e.target.value)}
              placeholder="Например: Лисовик А.Ю."
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-md"
            />
          </div>
          <div>
            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B] transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Назначить смену
            </button>
          </div>
          {manualFormError && (
            <p className="sm:col-span-2 lg:col-span-5 text-xs text-[#DC2626]">{manualFormError}</p>
          )}
        </form>

        {/* Recognized Shifts Table */}
        {!timesheet || timesheet.shifts.length === 0 ? (
          <div className="px-5 py-8 text-center text-xs text-[#64748B]">
            Загрузите .xlsm-файл выше или назначьте смены вручную — они сразу появятся здесь и привяжутся к чекам.
          </div>
        ) : visibleShifts.length === 0 ? (
          <div className="px-5 py-8 text-center text-xs text-[#64748B]">
            На даты активного отчёта смен в табеле нет. Нажмите «Все даты ({timesheet.shifts.length})», чтобы увидеть весь загруженный файл.
          </div>
        ) : (
          <div className="overflow-x-auto max-h-96 overflow-y-auto">
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 bg-[#F8FAFC] z-10">
                <tr className="border-b border-[#E2E8F0] text-xs font-medium text-[#64748B]">
                  <th className="py-2 px-5">Дата</th>
                  <th className="py-2 px-3">Смена</th>
                  <th className="py-2 px-3">Фамилия наполнителя</th>
                  <th className="py-2 px-3">Фамилия машиниста</th>
                  <th className="py-2 px-3">Источник</th>
                  <th className="py-2 px-5 text-right">Удалить</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] text-xs">
                {visibleShifts.slice(0, 200).map((s) => (
                  <tr key={s.id} className="hover:bg-[#F8FAFC]">
                    <td className="py-2 px-5 font-mono tabular-nums text-[#0F172A] whitespace-nowrap">
                      {s.dateStr}
                    </td>
                    <td className="py-2 px-3 text-[#64748B] whitespace-nowrap">
                      {shiftTypeRuLabel(s.shiftType, s.shiftRaw)}
                    </td>
                    <td className="py-2 px-3 font-medium text-[#0F172A] whitespace-nowrap">
                      {s.fillerName}
                    </td>
                    <td className="py-2 px-3 text-[#64748B] whitespace-nowrap">
                      {s.machinistName || '—'}
                    </td>
                    <td className="py-2 px-3 text-[#64748B]">
                      {s.source === 'manual' ? 'Ручная правка' : 'XLSM'}
                    </td>
                    <td className="py-2 px-5 text-right">
                      <button
                        type="button"
                        onClick={() => onDeleteShift(s.id)}
                        className="text-[#94A3B8] hover:text-[#DC2626]"
                        title="Удалить смену"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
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
