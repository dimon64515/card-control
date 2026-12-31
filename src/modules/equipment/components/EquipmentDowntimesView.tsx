import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Clock,
  Download,
  Edit3,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  DowntimeUnitTag,
  EquipmentDowntimeEntry,
  EquipmentJournalDocument,
  OperatorEditWindow,
} from '../types';
import {
  computeDowntimeDurationMin,
  detectDowntimeEquipmentUnit,
  formatDowntimeDateTimeRu,
  formatDowntimeDurationHMS,
  formatDowntimeDurationHuman,
  getDowntimeSortKey,
  getDowntimeYear,
  parseManualDurationToMin,
} from '../downtimeEngine';
import { formatMeterHM, isoToRuDate } from '../formulaEngine';
import {
  createDowntimeOnServer,
  deleteDowntimeOnServer,
  DowntimeInputPayload,
  isShiftEditableByOperatorClient,
  updateDowntimeOnServer,
} from '../storageClient';
import { UserRole } from '../../../lib/authClient';
import { HeaderPortal } from '../../../lib/headerPortal';

export interface EquipmentDowntimesViewProps {
  doc: EquipmentJournalDocument;
  userRole: UserRole;
  operatorWindow: OperatorEditWindow;
  onApplyServerDoc: (
    nextDoc: EquipmentJournalDocument,
    updatedAt?: string,
    operatorWindow?: OperatorEditWindow
  ) => void;
  onNotify: (type: 'ok' | 'err', text: string) => void;
  onExportDowntimesExcel: (entries: EquipmentDowntimeEntry[]) => void;
}

type UnitFilter = 'all' | DowntimeUnitTag;
type SortColumn = 'start' | 'end' | 'duration';
type SortDir = 'asc' | 'desc';

interface FormState {
  startIsoDate: string;
  startTime: string;
  endIsoDate: string;
  endTime: string;
  manualDurationStr: string;
  reason: string;
  actions: string;
  machinist: string;
  ku1Hours: string;
  ku2Hours: string;
  ku3Hours: string;
  isCritical: boolean;
}

function getNowLocalDateAndTime(): { isoDate: string; timeHHMM: string } {
  const now = new Date();
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return {
    isoDate: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
    timeHHMM: `${pad(now.getHours())}:${pad(now.getMinutes())}`,
  };
}

function formatMinToHM(totalMin: number | null | undefined): string {
  if (totalMin === null || totalMin === undefined || !Number.isFinite(totalMin)) return '';
  const h = Math.floor(totalMin / 60);
  const m = Math.round(totalMin % 60);
  return `${h}:${String(m).padStart(2, '0')}`;
}

export const EquipmentDowntimesView: React.FC<EquipmentDowntimesViewProps> = ({
  doc,
  userRole,
  operatorWindow,
  onApplyServerDoc,
  onNotify,
  onExportDowntimesExcel,
}) => {
  const canManageAll = userRole === 'admin' || userRole === 'manager';
  const downtimes = useMemo(() => doc.downtimes ?? [], [doc.downtimes]);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedYear, setSelectedYear] = useState<string>('ALL');
  const [unitFilter, setUnitFilter] = useState<UnitFilter>('all');
  const [onlyCritical, setOnlyCritical] = useState(false);
  const [sortCol, setSortCol] = useState<SortColumn>('start');
  const [sortDir, setSortDir] = useState<SortDir>('asc');

  // Add / Edit modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<EquipmentDowntimeEntry | null>(null);
  const [form, setForm] = useState<FormState>(() => {
    const now = getNowLocalDateAndTime();
    return {
      startIsoDate: now.isoDate,
      startTime: '08:00',
      endIsoDate: now.isoDate,
      endTime: now.timeHHMM,
      manualDurationStr: '',
      reason: '',
      actions: '',
      machinist: '',
      ku1Hours: '',
      ku2Hours: '',
      ku3Hours: '',
      isCritical: false,
    };
  });
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Delete confirm modal state
  const [deleteTarget, setDeleteTarget] = useState<EquipmentDowntimeEntry | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Available years derived from records
  const availableYears = useMemo(() => {
    const set = new Set<string>();
    for (const d of downtimes) {
      const y = getDowntimeYear(d);
      if (y) set.add(y);
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [downtimes]);

  // Combined machinist suggestions from station directory + historical downtime records
  const machinistSuggestions = useMemo(() => {
    const set = new Set<string>();
    for (const m of doc.settings.machinists) {
      if (m.trim()) set.add(m.trim());
    }
    for (const d of downtimes) {
      if (d.machinist.trim()) set.add(d.machinist.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ru'));
  }, [doc.settings.machinists, downtimes]);

  // Latest compressor meter readings from Equipment Journal for quick auto-fill
  const latestMeters = useMemo(() => {
    let ku1: number | null = null;
    let ku2: number | null = null;
    let ku3: number | null = null;
    for (let i = doc.entries.length - 1; i >= 0; i--) {
      const e = doc.entries[i];
      if (ku1 === null && e.ku1ReadingMin !== null) ku1 = e.ku1ReadingMin;
      if (ku2 === null && e.ku2ReadingMin !== null) ku2 = e.ku2ReadingMin;
      if (ku3 === null && e.ku3ReadingMin !== null) ku3 = e.ku3ReadingMin;
      if (ku1 !== null && ku2 !== null && ku3 !== null) break;
    }
    return {
      ku1Str: ku1 !== null ? `${formatMeterHM(ku1)}:00` : '',
      ku2Str: ku2 !== null ? `${formatMeterHM(ku2)}:00` : '',
      ku3Str: ku3 !== null ? `${formatMeterHM(ku3)}:00` : '',
    };
  }, [doc.entries]);

  const enrichedRows = useMemo(() => {
    return downtimes.map((entry) => {
      const durationMin = computeDowntimeDurationMin(entry);
      const unitTag = detectDowntimeEquipmentUnit(entry);
      const year = getDowntimeYear(entry);
      return { entry, durationMin, unitTag, year };
    });
  }, [downtimes]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = enrichedRows.filter(({ entry, unitTag, year }) => {
      if (selectedYear !== 'ALL' && year !== selectedYear) return false;
      if (unitFilter !== 'all' && unitTag !== unitFilter) return false;
      if (onlyCritical && !entry.isCritical) return false;
      if (q) {
        const hay = [
          entry.reason,
          entry.actions,
          entry.machinist,
          entry.ku1Hours,
          entry.ku2Hours,
          entry.ku3Hours,
          formatDowntimeDateTimeRu(entry.startIsoDate, entry.startTime),
          formatDowntimeDateTimeRu(entry.endIsoDate, entry.endTime),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      let cmp = 0;
      if (sortCol === 'duration') {
        cmp = (a.durationMin ?? -1) - (b.durationMin ?? -1);
      } else if (sortCol === 'end') {
        const ea = `${a.entry.endIsoDate || '0000-00-00'}T${a.entry.endTime || '00:00'}`;
        const eb = `${b.entry.endIsoDate || '0000-00-00'}T${b.entry.endTime || '00:00'}`;
        cmp = ea.localeCompare(eb);
      } else {
        cmp = getDowntimeSortKey(a.entry).localeCompare(getDowntimeSortKey(b.entry));
      }
      if (cmp === 0) cmp = a.entry.id.localeCompare(b.entry.id);
      return sortDir === 'asc' ? cmp : -cmp;
    });

    return list;
  }, [enrichedRows, searchQuery, selectedYear, unitFilter, onlyCritical, sortCol, sortDir]);

  const summary = useMemo(() => {
    let totalMin = 0;
    let criticalCount = 0;
    let ku1Min = 0;
    let ku2Min = 0;
    let ku3Min = 0;
    let otherMin = 0;
    let maxRow: (typeof filteredRows)[number] | null = null;

    for (const row of filteredRows) {
      const m = row.durationMin ?? 0;
      totalMin += m;
      if (row.entry.isCritical) criticalCount += 1;
      if (row.unitTag === 'ku1') ku1Min += m;
      else if (row.unitTag === 'ku2') ku2Min += m;
      else if (row.unitTag === 'ku3') ku3Min += m;
      else otherMin += m;

      if (!maxRow || m > (maxRow.durationMin ?? 0)) {
        maxRow = row;
      }
    }

    const avgMin = filteredRows.length > 0 ? Math.round(totalMin / filteredRows.length) : 0;
    return {
      count: filteredRows.length,
      criticalCount,
      totalMin,
      avgMin,
      ku1Min,
      ku2Min,
      ku3Min,
      otherMin,
      maxRow,
    };
  }, [filteredRows]);

  const hasActiveFilters =
    searchQuery.trim().length > 0 || selectedYear !== 'ALL' || unitFilter !== 'all' || onlyCritical;

  const resetFilters = useCallback(() => {
    setSearchQuery('');
    setSelectedYear('ALL');
    setUnitFilter('all');
    setOnlyCritical(false);
  }, []);

  const toggleSort = useCallback(
    (col: SortColumn) => {
      if (sortCol === col) {
        setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
      } else {
        setSortCol(col);
        setSortDir(col === 'duration' ? 'desc' : 'asc');
      }
    },
    [sortCol]
  );

  const canEditEntry = useCallback(
    (entry: EquipmentDowntimeEntry): boolean => {
      if (canManageAll) return true;
      const refIso = entry.startIsoDate || entry.endIsoDate;
      return isShiftEditableByOperatorClient(refIso, 'day', operatorWindow);
    },
    [canManageAll, operatorWindow]
  );

  const openAddModal = useCallback(() => {
    const now = getNowLocalDateAndTime();
    setEditingEntry(null);
    setFormError(null);
    setForm({
      startIsoDate: operatorWindow.todayIso || now.isoDate,
      startTime: '08:00',
      endIsoDate: operatorWindow.todayIso || now.isoDate,
      endTime: now.timeHHMM,
      manualDurationStr: '',
      reason: '',
      actions: '',
      machinist: '',
      ku1Hours: '',
      ku2Hours: '',
      ku3Hours: '',
      isCritical: false,
    });
    setModalOpen(true);
  }, [operatorWindow.todayIso]);

  const openEditModal = useCallback((entry: EquipmentDowntimeEntry) => {
    setEditingEntry(entry);
    setFormError(null);
    setForm({
      startIsoDate: entry.startIsoDate,
      startTime: entry.startTime || (entry.startIsoDate ? '00:00' : ''),
      endIsoDate: entry.endIsoDate,
      endTime: entry.endTime || (entry.endIsoDate ? '00:00' : ''),
      manualDurationStr: formatMinToHM(entry.manualDurationMin),
      reason: entry.reason,
      actions: entry.actions,
      machinist: entry.machinist,
      ku1Hours: entry.ku1Hours,
      ku2Hours: entry.ku2Hours,
      ku3Hours: entry.ku3Hours,
      isCritical: Boolean(entry.isCritical),
    });
    setModalOpen(true);
  }, []);

  // Close modals on Escape
  useEffect(() => {
    if (!modalOpen && !deleteTarget) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (deleteTarget && !deleting) setDeleteTarget(null);
        else if (modalOpen && !saving) setModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalOpen, deleteTarget, saving, deleting]);

  // Live auto-calculated duration preview inside modal
  const liveFormDuration = useMemo(() => {
    if (form.startIsoDate && form.endIsoDate) {
      const startKey = `${form.startIsoDate}T${form.startTime || '00:00'}`;
      const endKey = `${form.endIsoDate}T${form.endTime || '00:00'}`;
      if (endKey < startKey) {
        return { invalidOrder: true, minutes: null, label: 'Ошибка: конец раньше начала' };
      }
      const mins = computeDowntimeDurationMin({
        startIsoDate: form.startIsoDate,
        startTime: form.startTime || '00:00',
        endIsoDate: form.endIsoDate,
        endTime: form.endTime || '00:00',
      });
      return {
        invalidOrder: false,
        minutes: mins,
        label: formatDowntimeDurationHMS(mins),
      };
    }
    const manualMin = parseManualDurationToMin(form.manualDurationStr);
    return {
      invalidOrder: false,
      minutes: manualMin,
      label: manualMin !== null ? formatDowntimeDurationHMS(manualMin) : '—',
    };
  }, [form.startIsoDate, form.startTime, form.endIsoDate, form.endTime, form.manualDurationStr]);

  const handleSaveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!form.startIsoDate && !form.endIsoDate) {
      setFormError('Укажите дату начала или дату окончания простоя.');
      return;
    }
    if (liveFormDuration.invalidOrder) {
      setFormError('Дата и время окончания простоя не могут быть раньше начала.');
      return;
    }
    if (!form.reason.trim()) {
      setFormError('Укажите причину простоя.');
      return;
    }

    const manualMin =
      !form.startIsoDate || !form.endIsoDate
        ? parseManualDurationToMin(form.manualDurationStr)
        : null;

    const payload: DowntimeInputPayload = {
      startIsoDate: form.startIsoDate,
      startTime: form.startIsoDate ? form.startTime || '00:00' : '',
      endIsoDate: form.endIsoDate,
      endTime: form.endIsoDate ? form.endTime || '00:00' : '',
      manualDurationMin: manualMin,
      reason: form.reason.trim(),
      actions: form.actions.trim(),
      machinist: form.machinist.trim(),
      ku1Hours: form.ku1Hours.trim(),
      ku2Hours: form.ku2Hours.trim(),
      ku3Hours: form.ku3Hours.trim(),
      isCritical: form.isCritical,
    };

    setSaving(true);
    try {
      const res = editingEntry
        ? await updateDowntimeOnServer(editingEntry.id, payload)
        : await createDowntimeOnServer(payload);

      if (res.ok && res.doc) {
        onApplyServerDoc(res.doc, res.updatedAt, res.operatorWindow);
        setModalOpen(false);
        onNotify(
          'ok',
          editingEntry ? 'Запись о простое обновлена.' : 'Новая запись о простое добавлена в журнал.'
        );
      } else {
        setFormError(res.error || 'Не удалось сохранить запись о простое.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await deleteDowntimeOnServer(deleteTarget.id);
      if (res.ok && res.doc) {
        onApplyServerDoc(res.doc, res.updatedAt, res.operatorWindow);
        setDeleteTarget(null);
        onNotify('ok', 'Запись о простое удалена из журнала.');
      } else {
        onNotify('err', res.error || 'Не удалось удалить запись о простое.');
      }
    } finally {
      setDeleting(false);
    }
  };

  const handleFillSingleMeter = (unit: 'ku1' | 'ku2' | 'ku3') => {
    if (unit === 'ku1' && latestMeters.ku1Str) {
      setForm((prev) => ({ ...prev, ku1Hours: latestMeters.ku1Str }));
    } else if (unit === 'ku2' && latestMeters.ku2Str) {
      setForm((prev) => ({ ...prev, ku2Hours: latestMeters.ku2Str }));
    } else if (unit === 'ku3' && latestMeters.ku3Str) {
      setForm((prev) => ({ ...prev, ku3Hours: latestMeters.ku3Str }));
    }
  };

  const renderSortIcon = (col: SortColumn) => {
    if (sortCol !== col) return null;
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-[#9A7B00] dark:text-[#E6C800] shrink-0" />
    ) : (
      <ArrowDown className="w-3 h-3 text-[#9A7B00] dark:text-[#E6C800] shrink-0" />
    );
  };

  const hasAnyLatestMeter = Boolean(
    latestMeters.ku1Str || latestMeters.ku2Str || latestMeters.ku3Str
  );

  return (
    <div className="space-y-3">
      {/* Unified Header Toolbar via Portal */}
      <HeaderPortal>
        <div className="flex items-center gap-2.5 min-w-0">
          <h1 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7] whitespace-nowrap">
            Журнал простоев
          </h1>
          <span className="hidden md:inline text-xs text-[#5B6470] dark:text-[#A7B0BA] font-mono tabular-nums whitespace-nowrap">
            {summary.count} {summary.count === 1 ? 'запись' : summary.count < 5 ? 'записи' : 'записей'} ·{' '}
            {formatDowntimeDurationHuman(summary.totalMin)}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Search Input */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#7A8491] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Причина, работы, ФИО..."
              aria-label="Поиск по журналу простоев"
              className="pl-8 pr-7 py-1.5 w-44 sm:w-52 text-xs bg-[#F4F5F7] dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7] placeholder:text-[#7A8491] outline-none focus:border-[#E6C800]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Очистить поиск"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#7A8491] hover:text-[#121417] dark:hover:text-[#F3F5F7]"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          {/* Year Select */}
          <select
            aria-label="Фильтр по году"
            value={selectedYear}
            onChange={(e) => setSelectedYear(e.target.value)}
            className="px-2.5 py-1.5 text-xs font-medium bg-[#F4F5F7] dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7] outline-none focus:border-[#E6C800]"
          >
            <option value="ALL">Все годы</option>
            {availableYears.map((y) => (
              <option key={y} value={y}>
                {y} год
              </option>
            ))}
          </select>

          {/* Unit Segmented Filter */}
          <div
            role="group"
            aria-label="Фильтр по оборудованию"
            className="hidden sm:flex items-center gap-0.5 p-0.5 bg-[#ECEFF2] dark:bg-[#121417] rounded-md border border-[#D4DAE1] dark:border-[#3A414B]"
          >
            {(
              [
                { id: 'all', label: 'Все' },
                { id: 'ku1', label: 'КУ-1' },
                { id: 'ku2', label: 'КУ-2' },
                { id: 'ku3', label: 'КУ-3' },
                { id: 'other', label: 'Прочее' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setUnitFilter(opt.id)}
                className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                  unitFilter === opt.id
                    ? 'bg-white dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] shadow-2xs'
                    : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Export XLSX */}
          <button
            type="button"
            onClick={() => onExportDowntimesExcel(filteredRows.map((r) => r.entry))}
            disabled={filteredRows.length === 0}
            title="Экспортировать текущую таблицу простоев в Excel (.xlsx)"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-[#F4F5F7] dark:bg-[#1B1F24] hover:bg-[#ECEFF2] dark:hover:bg-[#2C323B] text-[#121417] dark:text-[#F3F5F7] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden xl:inline">Excel</span>
          </button>

          {/* Primary CTA: Add Downtime */}
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#E6C800] hover:bg-[#F2D829] text-[#121417] rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            Добавить простой
          </button>
        </div>
      </HeaderPortal>

      {/* Flat Single-Elevation KPI Strip */}
      <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#D4DAE1] dark:divide-[#3A414B]">
        <div className="px-4 py-3 space-y-1">
          <div className="text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA]">
            Записей в выборке
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
            {summary.count}
          </div>
          <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setOnlyCritical((v) => !v)}
              className={`hover:underline transition-colors ${
                onlyCritical
                  ? 'text-[#DC2626] dark:text-[#F87171] font-semibold'
                  : 'text-[#5B6470] dark:text-[#A7B0BA]'
              }`}
            >
              Критических: {summary.criticalCount}
              {onlyCritical ? ' (фильтр вкл.)' : ''}
            </button>
          </div>
        </div>

        <div className="px-4 py-3 space-y-1">
          <div className="text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA]">
            Суммарная продолжительность
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
            {formatDowntimeDurationHMS(summary.totalMin)}
          </div>
          <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] font-mono tabular-nums">
            {formatDowntimeDurationHuman(summary.totalMin)} · ср. {formatDowntimeDurationHuman(summary.avgMin)}
          </div>
        </div>

        <div className="px-4 py-3 space-y-1">
          <div className="text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA]">
            Простои по компрессорам
          </div>
          <div className="flex items-baseline gap-3 text-xs font-mono tabular-nums pt-0.5">
            <span>
              <span className="text-[#5B6470] dark:text-[#A7B0BA]">КУ-1:</span>{' '}
              <strong className="text-[#121417] dark:text-[#F3F5F7]">
                {Math.round(summary.ku1Min / 60)} ч
              </strong>
            </span>
            <span>
              <span className="text-[#5B6470] dark:text-[#A7B0BA]">КУ-2:</span>{' '}
              <strong className="text-[#121417] dark:text-[#F3F5F7]">
                {Math.round(summary.ku2Min / 60)} ч
              </strong>
            </span>
            <span>
              <span className="text-[#5B6470] dark:text-[#A7B0BA]">КУ-3:</span>{' '}
              <strong className="text-[#121417] dark:text-[#F3F5F7]">
                {Math.round(summary.ku3Min / 60)} ч
              </strong>
            </span>
          </div>
          <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] font-mono tabular-nums">
            ГРПШ / ТРК / прочее: {formatDowntimeDurationHuman(summary.otherMin)}
          </div>
        </div>

        <div className="px-4 py-3 space-y-1 min-w-0">
          <div className="text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA]">
            Максимальный простой
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-[#DC2626] dark:text-[#F87171]">
            {summary.maxRow ? formatDowntimeDurationHMS(summary.maxRow.durationMin) : '—'}
          </div>
          <div
            className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] truncate"
            title={summary.maxRow ? summary.maxRow.entry.reason : undefined}
          >
            {summary.maxRow
              ? `${isoToRuDate(summary.maxRow.entry.startIsoDate || summary.maxRow.entry.endIsoDate)} · ${summary.maxRow.entry.reason}`
              : 'Нет данных'}
          </div>
        </div>
      </div>

      {/* Mobile Unit Filter + Active Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex sm:hidden items-center gap-1 p-0.5 bg-[#ECEFF2] dark:bg-[#1B1F24] rounded-md border border-[#D4DAE1] dark:border-[#3A414B] overflow-x-auto">
          {(
            [
              { id: 'all', label: 'Все' },
              { id: 'ku1', label: 'КУ-1' },
              { id: 'ku2', label: 'КУ-2' },
              { id: 'ku3', label: 'КУ-3' },
              { id: 'other', label: 'Прочее' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setUnitFilter(opt.id)}
              className={`px-2 py-1 text-[11px] font-medium rounded whitespace-nowrap ${
                unitFilter === opt.id
                  ? 'bg-white dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7]'
                  : 'text-[#5B6470] dark:text-[#A7B0BA]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3 text-[11px] text-[#5B6470] dark:text-[#A7B0BA] ml-auto">
          <button
            type="button"
            onClick={() => {
              setSortCol('start');
              setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
            }}
            className="hover:text-[#121417] dark:hover:text-[#F3F5F7] transition-colors whitespace-nowrap"
          >
            Порядок: {sortCol === 'start' && sortDir === 'desc' ? 'сначала новые' : 'хронологический'}
          </button>
          {hasActiveFilters && (
            <>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1 text-[#9A7B00] dark:text-[#E6C800] font-medium hover:underline whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" />
                Сбросить фильтры
              </button>
            </>
          )}
        </div>
      </div>

      {/* Main Downtime Register Table */}
      <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg overflow-hidden">
        {filteredRows.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <p className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
              {hasActiveFilters
                ? 'По заданным фильтрам записей о простоях не найдено'
                : 'Журнал простоев пока пуст'}
            </p>
            <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
              {hasActiveFilters
                ? 'Попробуйте изменить год, установку или поисковый запрос.'
                : 'Добавьте первую запись о простое оборудования с указанием причины и наработки.'}
            </p>
            <div className="pt-1 flex items-center justify-center gap-2">
              {hasActiveFilters ? (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="px-3.5 py-1.5 text-xs font-medium bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7] hover:bg-[#ECEFF2] dark:hover:bg-[#2D343E]"
                >
                  Сбросить фильтры
                </button>
              ) : (
                <button
                  type="button"
                  onClick={openAddModal}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-[#E6C800] hover:bg-[#F2D829] text-[#121417] rounded-md"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Добавить первый простой
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs min-w-[1160px]">
              <thead>
                <tr className="bg-[#ECEFF2] dark:bg-[#23282F] border-b border-[#D4DAE1] dark:border-[#3A414B] text-[11px] font-semibold text-[#121417] dark:text-[#F3F5F7]">
                  <th className="py-2.5 px-2.5 text-left border-r border-[#D4DAE1] dark:border-[#3A414B] w-[112px]">
                    <button
                      type="button"
                      onClick={() => toggleSort('start')}
                      className="inline-flex items-center gap-1 text-left hover:text-[#9A7B00] dark:hover:text-[#E6C800] transition-colors"
                    >
                      <span>Дата и время начала простоя</span>
                      {renderSortIcon('start')}
                    </button>
                  </th>
                  <th className="py-2.5 px-2.5 text-left border-r border-[#D4DAE1] dark:border-[#3A414B] w-[112px]">
                    <button
                      type="button"
                      onClick={() => toggleSort('end')}
                      className="inline-flex items-center gap-1 text-left hover:text-[#9A7B00] dark:hover:text-[#E6C800] transition-colors"
                    >
                      <span>Дата и время конца простоя</span>
                      {renderSortIcon('end')}
                    </button>
                  </th>
                  <th className="py-2.5 px-2.5 text-right border-r border-[#D4DAE1] dark:border-[#3A414B] w-[108px]">
                    <button
                      type="button"
                      onClick={() => toggleSort('duration')}
                      className="inline-flex items-center justify-end gap-1 ml-auto text-right hover:text-[#9A7B00] dark:hover:text-[#E6C800] transition-colors"
                    >
                      <span>
                        Продолжит.
                        <span className="block text-[10px] font-normal italic text-[#5B6470] dark:text-[#A7B0BA]">
                          авторасчет
                        </span>
                      </span>
                      {renderSortIcon('duration')}
                    </button>
                  </th>
                  <th className="py-2.5 px-3 text-left border-r border-[#D4DAE1] dark:border-[#3A414B] min-w-[230px]">
                    Причина простоя
                  </th>
                  <th className="py-2.5 px-3 text-left border-r border-[#D4DAE1] dark:border-[#3A414B] min-w-[230px]">
                    Мероприятия по устранению
                  </th>
                  <th className="py-2.5 px-2.5 text-left border-r border-[#D4DAE1] dark:border-[#3A414B] w-[155px]">
                    ФИО Машиниста
                  </th>
                  <th className="py-2.5 px-2.5 text-right border-r border-[#D4DAE1] dark:border-[#3A414B] w-[105px]">
                    Наработка КУ-1 на момент поломки
                  </th>
                  <th className="py-2.5 px-2.5 text-right border-r border-[#D4DAE1] dark:border-[#3A414B] w-[105px]">
                    Наработка КУ-2 на момент поломки
                  </th>
                  <th className="py-2.5 px-2.5 text-right border-r border-[#D4DAE1] dark:border-[#3A414B] w-[105px]">
                    Наработка КУ-3 на момент поломки
                  </th>
                  <th className="py-2.5 px-2 text-center w-[68px]">
                    <span className="sr-only">Действия</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E8EE] dark:divide-[#2C333C]">
                {filteredRows.map(({ entry, durationMin }) => {
                  const editable = canEditEntry(entry);
                  const startFormatted = formatDowntimeDateTimeRu(
                    entry.startIsoDate,
                    entry.startTime
                  );
                  const endFormatted = formatDowntimeDateTimeRu(entry.endIsoDate, entry.endTime);
                  const durationFormatted = formatDowntimeDurationHMS(durationMin);
                  const isLongDowntime = (durationMin ?? 0) >= 24 * 60;

                  return (
                    <tr
                      key={entry.id}
                      className={`group transition-colors ${
                        entry.isCritical
                          ? 'bg-[#FEF6F6] dark:bg-[#26181A]/70 hover:bg-[#FDECEC] dark:hover:bg-[#311D20]'
                          : 'hover:bg-[#F7F8FA] dark:hover:bg-[#23282F]/70'
                      }`}
                    >
                      <td
                        className={`py-2 px-2.5 font-mono tabular-nums whitespace-nowrap border-r border-[#E4E8EE] dark:border-[#2C333C] ${
                          entry.isCritical && entry.startIsoDate
                            ? 'text-[#B91C1C] dark:text-[#FCA5A5] font-medium'
                            : 'text-[#121417] dark:text-[#E5E9EF]'
                        }`}
                      >
                        {startFormatted || (
                          <span className="text-[#9AA3AF] dark:text-[#636C77]">—</span>
                        )}
                      </td>
                      <td className="py-2 px-2.5 font-mono tabular-nums whitespace-nowrap text-[#121417] dark:text-[#E5E9EF] border-r border-[#E4E8EE] dark:border-[#2C333C]">
                        {endFormatted || (
                          <span className="text-[#9AA3AF] dark:text-[#636C77]">—</span>
                        )}
                      </td>
                      <td
                        className={`py-2 px-2.5 font-mono tabular-nums text-right whitespace-nowrap border-r border-[#E4E8EE] dark:border-[#2C333C] ${
                          isLongDowntime
                            ? 'font-bold text-[#DC2626] dark:text-[#F87171]'
                            : durationMin && durationMin > 0
                              ? 'font-semibold text-[#121417] dark:text-[#F3F5F7]'
                              : 'text-[#7A8491] dark:text-[#7B8591]'
                        }`}
                        title={
                          !entry.startIsoDate && entry.manualDurationMin
                            ? 'Указана длительность вручную (дата начала не задана)'
                            : 'Авторасчёт: конец − начало'
                        }
                      >
                        {durationFormatted}
                      </td>
                      <td
                        className={`py-2 px-3 leading-snug border-r border-[#E4E8EE] dark:border-[#2C333C] ${
                          entry.isCritical
                            ? 'font-semibold text-[#B91C1C] dark:text-[#FCA5A5]'
                            : 'text-[#121417] dark:text-[#F3F5F7]'
                        }`}
                      >
                        <div className="flex items-start gap-1.5">
                          {entry.isCritical && (
                            <AlertTriangle
                              className="w-3.5 h-3.5 text-[#DC2626] dark:text-[#F87171] shrink-0 mt-0.5"
                              aria-label="Критический простой"
                            />
                          )}
                          <span>{entry.reason}</span>
                        </div>
                      </td>
                      <td
                        className={`py-2 px-3 leading-snug border-r border-[#E4E8EE] dark:border-[#2C333C] ${
                          entry.isCritical
                            ? 'font-semibold text-[#B91C1C] dark:text-[#FCA5A5]'
                            : 'text-[#2E343D] dark:text-[#CBD2DA]'
                        }`}
                      >
                        {entry.actions || (
                          <span className="text-[#9AA3AF] dark:text-[#636C77]">—</span>
                        )}
                      </td>
                      <td className="py-2 px-2.5 text-[#121417] dark:text-[#E5E9EF] leading-snug border-r border-[#E4E8EE] dark:border-[#2C333C]">
                        {entry.machinist || (
                          <span className="text-[#9AA3AF] dark:text-[#636C77]">—</span>
                        )}
                      </td>
                      <td className="py-2 px-2.5 font-mono tabular-nums text-right whitespace-nowrap text-[#121417] dark:text-[#E5E9EF] border-r border-[#E4E8EE] dark:border-[#2C333C]">
                        {entry.ku1Hours || (
                          <span className="text-[#C7CFD8] dark:text-[#3A414B]">—</span>
                        )}
                      </td>
                      <td className="py-2 px-2.5 font-mono tabular-nums text-right whitespace-nowrap text-[#121417] dark:text-[#E5E9EF] border-r border-[#E4E8EE] dark:border-[#2C333C]">
                        {entry.ku2Hours || (
                          <span className="text-[#C7CFD8] dark:text-[#3A414B]">—</span>
                        )}
                      </td>
                      <td className="py-2 px-2.5 font-mono tabular-nums text-right whitespace-nowrap text-[#121417] dark:text-[#E5E9EF] border-r border-[#E4E8EE] dark:border-[#2C333C]">
                        {entry.ku3Hours || (
                          <span className="text-[#C7CFD8] dark:text-[#3A414B]">—</span>
                        )}
                      </td>
                      <td className="py-1.5 px-1.5 text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-0.5">
                          {editable && (
                            <button
                              type="button"
                              onClick={() => openEditModal(entry)}
                              title="Редактировать запись"
                              aria-label="Редактировать запись"
                              className="p-1.5 rounded text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] hover:bg-[#ECEFF2] dark:hover:bg-[#2C333C] transition-colors"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canManageAll && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(entry)}
                              title="Удалить запись"
                              aria-label="Удалить запись"
                              className="p-1.5 rounded text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#DC2626] dark:hover:text-[#FCA5A5] hover:bg-[#FEF2F2] dark:hover:bg-[#3A1E22] transition-colors"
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
              <tfoot>
                <tr className="bg-[#F4F5F7] dark:bg-[#23282F] border-t-2 border-[#D4DAE1] dark:border-[#3A414B] font-semibold text-xs">
                  <td
                    colSpan={2}
                    className="py-2.5 px-2.5 text-[#121417] dark:text-[#F3F5F7] border-r border-[#D4DAE1] dark:border-[#3A414B]"
                  >
                    Итого ({summary.count})
                  </td>
                  <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-[#121417] dark:text-[#E6C800] border-r border-[#D4DAE1] dark:border-[#3A414B] whitespace-nowrap">
                    {formatDowntimeDurationHMS(summary.totalMin)}
                  </td>
                  <td
                    colSpan={7}
                    className="py-2.5 px-3 text-[11px] font-normal text-[#5B6470] dark:text-[#A7B0BA]"
                  >
                    Всего {formatDowntimeDurationHuman(summary.totalMin)} · Средняя длительность:{' '}
                    {formatDowntimeDurationHuman(summary.avgMin)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit Downtime Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#121417]/55 dark:bg-black/75 overflow-y-auto"
          onClick={(e) => {
            if (e.target === e.currentTarget && !saving) setModalOpen(false);
          }}
        >
          <div className="w-full max-w-2xl bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-xl shadow-xl overflow-hidden my-auto">
            <div className="px-5 py-3.5 border-b border-[#D4DAE1] dark:border-[#3A414B] flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
                  {editingEntry ? 'Редактирование записи о простое' : 'Новая запись о простое'}
                </h2>
                <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                  Продолжительность рассчитывается автоматически по дате и времени начала и конца
                </p>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={() => setModalOpen(false)}
                aria-label="Закрыть окно"
                className="p-1.5 rounded-md text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] hover:bg-[#ECEFF2] dark:hover:bg-[#23282F]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveSubmit(e)} className="p-5 space-y-4">
              {/* Timestamps + Live Auto-Duration */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA]">
                    Начало простоя
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="date"
                      value={form.startIsoDate}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          startIsoDate: e.target.value,
                          startTime: prev.startTime || '08:00',
                        }))
                      }
                      className="flex-1 min-w-0 px-2 py-1.5 text-xs font-mono bg-[#F4F5F7] dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7] outline-none focus:border-[#E6C800]"
                    />
                    <input
                      type="time"
                      value={form.startTime}
                      disabled={!form.startIsoDate}
                      onChange={(e) => setForm((prev) => ({ ...prev, startTime: e.target.value }))}
                      className="w-[78px] px-1.5 py-1.5 text-xs font-mono bg-[#F4F5F7] dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7] disabled:opacity-50 outline-none focus:border-[#E6C800]"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA]">
                    Конец простоя
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="date"
                      value={form.endIsoDate}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          endIsoDate: e.target.value,
                          endTime: prev.endTime || '08:00',
                        }))
                      }
                      className="flex-1 min-w-0 px-2 py-1.5 text-xs font-mono bg-[#F4F5F7] dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7] outline-none focus:border-[#E6C800]"
                    />
                    <input
                      type="time"
                      value={form.endTime}
                      disabled={!form.endIsoDate}
                      onChange={(e) => setForm((prev) => ({ ...prev, endTime: e.target.value }))}
                      className="w-[78px] px-1.5 py-1.5 text-xs font-mono bg-[#F4F5F7] dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7] disabled:opacity-50 outline-none focus:border-[#E6C800]"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA]">
                    {!form.startIsoDate || !form.endIsoDate
                      ? 'Длительность вручную (ЧЧ:ММ)'
                      : 'Продолжительность (авторасчёт)'}
                  </label>
                  {!form.startIsoDate || !form.endIsoDate ? (
                    <input
                      type="text"
                      value={form.manualDurationStr}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, manualDurationStr: e.target.value }))
                      }
                      placeholder="15:00"
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#F4F5F7] dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7] outline-none focus:border-[#E6C800]"
                    />
                  ) : (
                    <div
                      className={`px-2.5 py-1.5 text-xs font-mono tabular-nums font-semibold rounded-md border flex items-center gap-1.5 ${
                        liveFormDuration.invalidOrder
                          ? 'bg-[#FEF2F2] dark:bg-[#2A1519] border-[#DC2626] text-[#DC2626] dark:text-[#FCA5A5]'
                          : 'bg-[#F4F5F7] dark:bg-[#121417] border-[#D4DAE1] dark:border-[#3A414B] text-[#121417] dark:text-[#E6C800]'
                      }`}
                    >
                      <Clock className="w-3.5 h-3.5 shrink-0" />
                      <span>{liveFormDuration.label}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Reason & Actions */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA]">
                    Причина простоя *
                  </label>
                  <textarea
                    rows={3}
                    required
                    value={form.reason}
                    onChange={(e) => setForm((prev) => ({ ...prev, reason: e.target.value }))}
                    placeholder="Например: ТО-2 СКУ 2 или трещина теплообменника 4 ст"
                    className="w-full px-3 py-2 text-xs bg-[#F4F5F7] dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7] outline-none focus:border-[#E6C800] resize-y"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA]">
                    Мероприятия по устранению
                  </label>
                  <textarea
                    rows={3}
                    value={form.actions}
                    onChange={(e) => setForm((prev) => ({ ...prev, actions: e.target.value }))}
                    placeholder="Например: регламентные работы / замена клапана / проварка шва"
                    className="w-full px-3 py-2 text-xs bg-[#F4F5F7] dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7] outline-none focus:border-[#E6C800] resize-y"
                  />
                </div>
              </div>

              {/* Machinist */}
              <div className="space-y-1">
                <label className="block text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA]">
                  ФИО Машиниста / бригада
                </label>
                <input
                  type="text"
                  list="downtime-machinists-list"
                  value={form.machinist}
                  onChange={(e) => setForm((prev) => ({ ...prev, machinist: e.target.value }))}
                  placeholder="Выберите из списка или введите ФИО / бригаду"
                  className="w-full px-3 py-1.5 text-xs bg-[#F4F5F7] dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7] outline-none focus:border-[#E6C800]"
                />
                <datalist id="downtime-machinists-list">
                  {machinistSuggestions.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              </div>

              {/* Compressor Operating Hours */}
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA]">
                    Наработка на момент поломки (моточасы)
                  </span>
                  {hasAnyLatestMeter && (
                    <span className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                      Подставить из журнала:{' '}
                      {latestMeters.ku1Str && (
                        <button
                          type="button"
                          onClick={() => handleFillSingleMeter('ku1')}
                          className="text-[#9A7B00] dark:text-[#E6C800] hover:underline font-medium mx-1"
                        >
                          КУ-1 ({latestMeters.ku1Str})
                        </button>
                      )}
                      {latestMeters.ku2Str && (
                        <button
                          type="button"
                          onClick={() => handleFillSingleMeter('ku2')}
                          className="text-[#9A7B00] dark:text-[#E6C800] hover:underline font-medium mx-1"
                        >
                          КУ-2 ({latestMeters.ku2Str})
                        </button>
                      )}
                      {latestMeters.ku3Str && (
                        <button
                          type="button"
                          onClick={() => handleFillSingleMeter('ku3')}
                          className="text-[#9A7B00] dark:text-[#E6C800] hover:underline font-medium mx-1"
                        >
                          КУ-3 ({latestMeters.ku3Str})
                        </button>
                      )}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[10px] text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                      Наработка КУ-1
                    </label>
                    <input
                      type="text"
                      value={form.ku1Hours}
                      onChange={(e) => setForm((prev) => ({ ...prev, ku1Hours: e.target.value }))}
                      placeholder="например 9118:38:00"
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#F4F5F7] dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7] outline-none focus:border-[#E6C800]"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                      Наработка КУ-2
                    </label>
                    <input
                      type="text"
                      value={form.ku2Hours}
                      onChange={(e) => setForm((prev) => ({ ...prev, ku2Hours: e.target.value }))}
                      placeholder="например 10642:55"
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#F4F5F7] dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7] outline-none focus:border-[#E6C800]"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                      Наработка КУ-3
                    </label>
                    <input
                      type="text"
                      value={form.ku3Hours}
                      onChange={(e) => setForm((prev) => ({ ...prev, ku3Hours: e.target.value }))}
                      placeholder="например 9083:34:00"
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#F4F5F7] dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7] outline-none focus:border-[#E6C800]"
                    />
                  </div>
                </div>
              </div>

              {/* Critical toggle */}
              <label className="inline-flex items-center gap-2 text-xs text-[#121417] dark:text-[#F3F5F7] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={form.isCritical}
                  onChange={(e) => setForm((prev) => ({ ...prev, isCritical: e.target.checked }))}
                  className="rounded border-[#D4DAE1] dark:border-[#3A414B] accent-[#DC2626]"
                />
                <span>Выделить как критический простой / важное событие</span>
              </label>

              {formError && (
                <div className="bg-[#FEF2F2] dark:bg-[#2A1519] border border-[#DC2626]/60 rounded-md px-3 py-2 text-xs text-[#DC2626] dark:text-[#FCA5A5] font-medium">
                  {formError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#D4DAE1] dark:border-[#3A414B]">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setModalOpen(false)}
                  className="px-3.5 py-1.5 text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]"
                >
                  Отмена
                </button>
                <button
                  type="submit"
                  disabled={saving || liveFormDuration.invalidOrder}
                  className="px-4 py-1.5 text-xs font-semibold bg-[#E6C800] hover:bg-[#F2D829] text-[#121417] rounded-md disabled:opacity-50 transition-colors"
                >
                  {saving ? 'Сохранение...' : editingEntry ? 'Сохранить изменения' : 'Добавить запись'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#121417]/55 dark:bg-black/75"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deleting) setDeleteTarget(null);
          }}
        >
          <div className="w-full max-w-md bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-xl p-5 space-y-4 shadow-xl">
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
                Удалить запись о простое?
              </h2>
              <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA] leading-relaxed">
                Запись от{' '}
                <strong className="text-[#121417] dark:text-[#F3F5F7]">
                  {formatDowntimeDateTimeRu(
                    deleteTarget.startIsoDate || deleteTarget.endIsoDate,
                    deleteTarget.startIsoDate ? deleteTarget.startTime : deleteTarget.endTime
                  )}
                </strong>{' '}
                («{deleteTarget.reason}») будет удалена из журнала простоев.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="px-3.5 py-1.5 text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]"
              >
                Отмена
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="px-4 py-1.5 text-xs font-semibold bg-[#DC2626] hover:bg-[#B91C1C] text-white rounded-md disabled:opacity-50 transition-colors"
              >
                {deleting ? 'Удаление...' : 'Удалить'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
