import { useMemo, useState } from 'react';
import {
  BookmarkPlus,
  ChevronDown,
  ChevronUp,
  History,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { formatMonthTitleRu } from './defaultData';
import { diffMonthSchedules } from './scheduleEngine';
import {
  MonthScheduleData,
  ScheduleEmployee,
  ScheduleVersionSnapshot,
} from './types';

interface ScheduleHistoryDrawerProps {
  monthKey: string;
  currentMonth: MonthScheduleData;
  employees: ScheduleEmployee[];
  versions: ScheduleVersionSnapshot[];
  onSaveSnapshot: (label: string) => void;
  onRestoreSnapshot: (snapshot: ScheduleVersionSnapshot) => void;
  onDeleteSnapshot: (snapshotId: string) => void;
  onClose: () => void;
}

const REASON_LABELS: Record<ScheduleVersionSnapshot['reason'], string> = {
  baseline: 'Базовая',
  manual: 'Вручную',
  auto_before_edit: 'Авто до правки',
  auto_before_autofill: 'Авто до заполнения',
  auto_before_restore: 'Авто до отката',
};

function formatDateTimeRu(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}, ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

export function ScheduleHistoryDrawer({
  monthKey,
  currentMonth,
  employees,
  versions,
  onSaveSnapshot,
  onRestoreSnapshot,
  onDeleteSnapshot,
  onClose,
}: ScheduleHistoryDrawerProps) {
  const [note, setNote] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const monthTitle = formatMonthTitleRu(monthKey);

  const diffsByVersionId = useMemo(() => {
    const map: Record<string, ReturnType<typeof diffMonthSchedules>> = {};
    for (const v of versions) {
      map[v.id] = diffMonthSchedules(monthKey, v.cells, currentMonth.cells, employees);
    }
    return map;
  }, [versions, monthKey, currentMonth.cells, employees]);

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = note.trim() || `Версия от ${formatDateTimeRu(new Date().toISOString())}`;
    onSaveSnapshot(trimmed);
    setNote('');
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end print:hidden">
      <div
        className="fixed inset-0 bg-[#121417]/40 dark:bg-black/70"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full max-w-lg bg-white dark:bg-[#1B1F24] border-l border-[#D4DAE1] dark:border-[#3A414B] h-full flex flex-col shadow-2xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#D4DAE1] dark:border-[#3A414B] flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
              История версий · {monthTitle}
            </h2>
            <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] mt-0.5">
              Снимки сохраняются вручную и автоматически при заменах или больничных
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] rounded-md shrink-0"
            aria-label="Закрыть"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Save new named version */}
        <form
          onSubmit={handleCreate}
          className="px-5 py-3.5 border-b border-[#ECEFF2] dark:border-[#2C333C] bg-[#FAFBFD] dark:bg-[#161A1F] flex items-center gap-2 shrink-0"
        >
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Комментарий (напр. Утверждён / Заболел Кухно)"
            maxLength={100}
            className="flex-1 min-w-0 px-3 py-1.5 text-xs bg-white dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7] placeholder:text-[#8E97A4]"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#E6C800] hover:bg-[#F2D829] text-[#121417] rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <BookmarkPlus className="w-3.5 h-3.5" />
            Зафиксировать
          </button>
        </form>

        {/* Version List */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
          {versions.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <History className="w-6 h-6 mx-auto text-[#8E97A4]" />
              <p className="text-xs font-medium text-[#121417] dark:text-[#F3F5F7]">
                Для этого месяца ещё нет сохранённых версий
              </p>
              <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                Нажмите «Зафиксировать», чтобы сохранить утверждённый вариант перед корректировками.
              </p>
            </div>
          ) : (
            versions.map((ver, idx) => {
              const diff = diffsByVersionId[ver.id];
              const isExpanded = expandedId === ver.id;
              const versionNumber = versions.length - idx;
              const isIdentical = diff.changedCellsCount === 0;

              return (
                <div
                  key={ver.id}
                  className="border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg bg-white dark:bg-[#1B1F24] overflow-hidden"
                >
                  <div className="px-3.5 py-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7] leading-snug">
                          v{versionNumber} · {ver.label}
                        </div>
                        <div className="flex items-center gap-1.5 text-[11px] text-[#5B6470] dark:text-[#A7B0BA] mt-0.5">
                          <span className="font-mono tabular-nums">
                            {formatDateTimeRu(ver.createdAt)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{REASON_LABELS[ver.reason]}</span>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => onDeleteSnapshot(ver.id)}
                        title="Удалить версию из истории"
                        aria-label="Удалить версию"
                        className="p-1 text-[#8E97A4] hover:text-[#DC2626] dark:hover:text-[#F87171] transition-colors shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {/* Quiet diff status & actions */}
                    <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#ECEFF2] dark:border-[#2C333C]">
                      <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] truncate">
                        {isIdentical ? (
                          <span className="text-[#2E8B3C] dark:text-[#46B958] font-medium">
                            Совпадает с текущим графиком
                          </span>
                        ) : (
                          <span>
                            Отличий от текущего:{' '}
                            <strong className="font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                              {diff.changedCellsCount}
                            </strong>{' '}
                            яч.
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {!isIdentical && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedId(isExpanded ? null : ver.id)
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] rounded hover:bg-[#ECEFF2] dark:hover:bg-[#23282F] transition-colors"
                          >
                            Сравнить
                            {isExpanded ? (
                              <ChevronUp className="w-3 h-3" />
                            ) : (
                              <ChevronDown className="w-3 h-3" />
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isIdentical}
                          onClick={() => onRestoreSnapshot(ver)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] text-[#121417] dark:text-[#F3F5F7] hover:bg-[#E6C800] hover:text-[#121417] hover:border-[#E6C800] disabled:opacity-40 disabled:cursor-not-allowed rounded transition-colors"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Вернуть
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Expanded Diff View (snapshot -> current) */}
                  {isExpanded && !isIdentical && (
                    <div className="px-3.5 py-2.5 bg-[#F4F5F7] dark:bg-[#121417] border-t border-[#D4DAE1] dark:border-[#3A414B] space-y-2.5 text-[11px]">
                      {diff.hourDeltas.length > 0 && (
                        <div>
                          <div className="font-semibold text-[#121417] dark:text-[#F3F5F7] mb-1">
                            Изменение часов (версия → текущий):
                          </div>
                          <div className="space-y-0.5">
                            {diff.hourDeltas.map((hd) => (
                              <div
                                key={hd.employeeId}
                                className="flex items-center justify-between gap-2"
                              >
                                <span className="text-[#5B6470] dark:text-[#A7B0BA] truncate">
                                  {hd.employeeName}
                                </span>
                                <span className="font-mono tabular-nums whitespace-nowrap">
                                  {hd.beforeHours} → {hd.afterHours} ч (
                                  <span
                                    className={
                                      hd.deltaHours > 0
                                        ? 'text-[#B8860B] dark:text-[#E6C800] font-semibold'
                                        : 'text-[#2E8B3C] dark:text-[#46B958] font-semibold'
                                    }
                                  >
                                    {hd.deltaHours > 0 ? `+${hd.deltaHours}` : hd.deltaHours}
                                  </span>
                                  )
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      <div>
                        <div className="font-semibold text-[#121417] dark:text-[#F3F5F7] mb-1">
                          Замены по дням (версия → текущий):
                        </div>
                        <div className="max-h-40 overflow-y-auto space-y-0.5 pr-1">
                          {diff.changes.slice(0, 40).map((ch, i) => (
                            <div
                              key={`${ch.employeeId}_${ch.day1}_${i}`}
                              className="flex items-center justify-between gap-2"
                            >
                              <span className="text-[#5B6470] dark:text-[#A7B0BA] truncate">
                                <span className="font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                                  {String(ch.day1).padStart(2, '0')}
                                </span>{' '}
                                · {ch.employeeName}
                              </span>
                              <span className="font-mono tabular-nums whitespace-nowrap text-[#121417] dark:text-[#F3F5F7]">
                                {ch.beforeLabel} → <strong>{ch.afterLabel}</strong>
                              </span>
                            </div>
                          ))}
                          {diff.changes.length > 40 && (
                            <div className="text-[10.5px] text-[#5B6470] dark:text-[#A7B0BA] pt-1">
                              И ещё {diff.changes.length - 40} изм. ячеек…
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
