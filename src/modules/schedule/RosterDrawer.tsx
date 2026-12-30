import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, GraduationCap, Plus, Trash2, X } from 'lucide-react';
import {
  ScheduleEmployee,
  ScheduleGroup,
  ScheduleHeaderInfo,
  ShiftPattern,
} from './types';

interface RosterDrawerProps {
  header: ScheduleHeaderInfo;
  groups: ScheduleGroup[];
  employees: ScheduleEmployee[];
  onSave: (
    nextHeader: ScheduleHeaderInfo,
    nextGroups: ScheduleGroup[],
    nextEmployees: ScheduleEmployee[],
    shouldRefill: boolean,
    syncToEquipment: boolean
  ) => void;
  onClose: () => void;
}

function normalizeName(s: string): string {
  return s.trim().replace(/\s+/g, ' ');
}

export function RosterDrawer({
  header,
  groups,
  employees,
  onSave,
  onClose,
}: RosterDrawerProps) {
  const [draftHeader, setDraftHeader] = useState<ScheduleHeaderInfo>({ ...header });
  const [draftGroups, setDraftGroups] = useState<ScheduleGroup[]>(
    groups.map((g) => ({ ...g }))
  );
  const [draftEmployees, setDraftEmployees] = useState<ScheduleEmployee[]>(
    employees.map((e) => ({ ...e }))
  );
  const [activeTab, setActiveTab] = useState<'employees' | 'header'>('employees');
  const [syncToEquipment, setSyncToEquipment] = useState<boolean>(true);
  const [validationError, setValidationError] = useState<string | null>(null);
  const focusEmpIdRef = useRef<string | null>(null);
  const nameInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  useEffect(() => {
    if (!focusEmpIdRef.current) return;
    const targetId = focusEmpIdRef.current;
    focusEmpIdRef.current = null;
    const el = nameInputRefs.current[targetId];
    if (el) {
      el.focus();
      el.select();
    }
  }, [draftEmployees]);

  const hasEquipmentPersonnelDiff = useMemo(() => {
    const extract = (list: ScheduleEmployee[], groupId: string) =>
      list
        .filter((e) => e.groupId === groupId)
        .map((e) => normalizeName(e.fullName).toLowerCase())
        .filter(Boolean)
        .sort()
        .join('|');
    return (
      extract(employees, 'machinists') !== extract(draftEmployees, 'machinists') ||
      extract(employees, 'fillers') !== extract(draftEmployees, 'fillers')
    );
  }, [employees, draftEmployees]);

  const handleUpdateEmp = (id: string, patch: Partial<ScheduleEmployee>) => {
    setValidationError(null);
    setDraftEmployees((prev) =>
      prev.map((e) => (e.id === id ? { ...e, ...patch } : e))
    );
  };

  const handleDeleteEmp = (id: string) => {
    setValidationError(null);
    setDraftEmployees((prev) => prev.filter((e) => e.id !== id));
  };

  const handleMoveEmp = (groupId: string, empId: string, dir: -1 | 1) => {
    setDraftEmployees((prev) => {
      const groupIndices = prev
        .map((e, idx) => (e.groupId === groupId ? idx : -1))
        .filter((idx) => idx >= 0);
      const posInGroup = groupIndices.findIndex((idx) => prev[idx].id === empId);
      const targetPos = posInGroup + dir;
      if (posInGroup < 0 || targetPos < 0 || targetPos >= groupIndices.length) {
        return prev;
      }
      const next = [...prev];
      const a = groupIndices[posInGroup];
      const b = groupIndices[targetPos];
      [next[a], next[b]] = [next[b], next[a]];
      return next;
    });
  };

  const handleAddEmp = (groupId: string, asTrainee = false) => {
    setValidationError(null);
    const groupMembers = draftEmployees.filter((e) => e.groupId === groupId);
    const defaultPos =
      groupMembers[0]?.position ??
      (groupId === 'machinists'
        ? 'Машинист компрессорных установок'
        : groupId === 'fillers'
          ? 'Наполнитель баллонов'
          : 'Сотрудник');
    const maxTab = draftEmployees.reduce((max, e) => {
      const n = Number(e.tabNumber);
      return Number.isFinite(n) && n > max ? n : max;
    }, 0);
    const newId = `emp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const newEmp: ScheduleEmployee = {
      id: newId,
      groupId,
      tabNumber: String(maxTab + 1),
      fullName: '',
      position: defaultPos,
      topRowLabel: 'Всего',
      isTrainee: asTrainee ? true : undefined,
    };
    focusEmpIdRef.current = newId;
    setDraftEmployees((prev) => [...prev, newEmp]);
  };

  const handleGroupPatternChange = (groupId: string, pattern: ShiftPattern) => {
    setDraftGroups((prev) =>
      prev.map((g) => (g.id === groupId ? { ...g, pattern } : g))
    );
  };

  const handleCommitSave = (shouldRefill: boolean) => {
    const cleanedEmployees = draftEmployees.map((e) => ({
      ...e,
      tabNumber: e.tabNumber.trim(),
      fullName: normalizeName(e.fullName),
      position: normalizeName(e.position) || 'Сотрудник',
    }));

    const emptyEmp = cleanedEmployees.find((e) => !e.fullName);
    if (emptyEmp) {
      setActiveTab('employees');
      setValidationError('Укажите ФИО для всех добавленных сотрудников или удалите пустую строку.');
      window.requestAnimationFrame(() => {
        nameInputRefs.current[emptyEmp.id]?.focus();
      });
      return;
    }

    onSave(
      {
        title: draftHeader.title.trim() || header.title,
        organization: draftHeader.organization.trim() || header.organization,
        directorTitle: draftHeader.directorTitle.trim() || header.directorTitle,
        directorName: draftHeader.directorName.trim() || header.directorName,
      },
      draftGroups,
      cleanedEmployees,
      shouldRefill,
      hasEquipmentPersonnelDiff && syncToEquipment
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end print:hidden">
      <div
        className="fixed inset-0 bg-[#121417]/40 dark:bg-black/70"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full max-w-2xl bg-white dark:bg-[#1B1F24] border-l border-[#D4DAE1] dark:border-[#3A414B] h-full flex flex-col shadow-2xl">
        {/* Drawer Header */}
        <div className="px-5 py-4 border-b border-[#D4DAE1] dark:border-[#3A414B] flex items-center justify-between gap-4 shrink-0">
          <h2 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
            Состав смен и реквизиты бланка
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] rounded-md"
            aria-label="Закрыть"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Simple segmented switch */}
        <div className="px-5 pt-3 pb-2 border-b border-[#ECEFF2] dark:border-[#2C333C] shrink-0">
          <div className="inline-flex p-1 bg-[#ECEFF2] dark:bg-[#121417] rounded-lg gap-1">
            <button
              type="button"
              onClick={() => setActiveTab('employees')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                activeTab === 'employees'
                  ? 'bg-white dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] shadow-xs'
                  : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
              }`}
            >
              Сотрудники ({draftEmployees.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('header')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                activeTab === 'header'
                  ? 'bg-white dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] shadow-xs'
                  : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
              }`}
            >
              Шапка и подпись
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {validationError && (
            <div className="px-3 py-2 text-xs font-medium rounded-md border bg-[#FEF2F2] dark:bg-[#2A1519] border-[#DC2626]/50 text-[#DC2626] dark:text-[#FCA5A5]">
              {validationError}
            </div>
          )}

          {activeTab === 'header' ? (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                  Заголовок документа
                </label>
                <input
                  type="text"
                  value={draftHeader.title}
                  onChange={(e) =>
                    setDraftHeader((h) => ({ ...h, title: e.target.value }))
                  }
                  className="w-full px-3 py-2 text-xs bg-[#F4F5F7] dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                  Организация / Объект
                </label>
                <input
                  type="text"
                  value={draftHeader.organization}
                  onChange={(e) =>
                    setDraftHeader((h) => ({ ...h, organization: e.target.value }))
                  }
                  className="w-full px-3 py-2 text-xs bg-[#F4F5F7] dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                    Должность руководителя
                  </label>
                  <input
                    type="text"
                    value={draftHeader.directorTitle}
                    onChange={(e) =>
                      setDraftHeader((h) => ({ ...h, directorTitle: e.target.value }))
                    }
                    className="w-full px-3 py-2 text-xs bg-[#F4F5F7] dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] mb-1">
                    ФИО руководителя
                  </label>
                  <input
                    type="text"
                    value={draftHeader.directorName}
                    onChange={(e) =>
                      setDraftHeader((h) => ({ ...h, directorName: e.target.value }))
                    }
                    className="w-full px-3 py-2 text-xs bg-[#F4F5F7] dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
                  />
                </div>
              </div>
            </div>
          ) : (
            draftGroups.map((group) => {
              const members = draftEmployees.filter((e) => e.groupId === group.id);
              return (
                <div key={group.id} className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[#ECEFF2] dark:border-[#2C333C]">
                    <div className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                      {group.name}
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        value={group.pattern}
                        onChange={(e) =>
                          handleGroupPatternChange(
                            group.id,
                            e.target.value as ShiftPattern
                          )
                        }
                        className="px-2 py-1 text-[11px] font-medium bg-[#F4F5F7] dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded text-[#121417] dark:text-[#F3F5F7]"
                      >
                        <option value="24h">Сутки (12/4 → 8)</option>
                        <option value="12h">День/Ночь (12 → 4 → 8)</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => handleAddEmp(group.id, true)}
                        title="Добавить стажёра (только 8ч днём, не меняет основной суточный/сменный график)"
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-[#E0F2FE] dark:bg-[#142C3E] text-[#0369A1] dark:text-[#7DD3FC] border border-[#BAE6FD] dark:border-[#1E4B6B] hover:bg-[#0284C7] hover:text-white rounded transition-colors"
                      >
                        <GraduationCap className="w-3 h-3" />
                        + Стажёр
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAddEmp(group.id, false)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-[#ECEFF2] dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] hover:bg-[#E6C800] hover:text-[#121417] rounded transition-colors"
                      >
                        <Plus className="w-3 h-3" />
                        Добавить
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2">
                    {members.map((emp, idx) => (
                      <div
                        key={emp.id}
                        className="grid grid-cols-[50px_1fr_1fr_auto_auto] gap-2 items-center"
                      >
                        <input
                          type="text"
                          value={emp.tabNumber}
                          onChange={(e) =>
                            handleUpdateEmp(emp.id, { tabNumber: e.target.value })
                          }
                          placeholder="Таб."
                          aria-label="Табельный номер"
                          className="px-2 py-1.5 text-xs font-mono tabular-nums text-center bg-[#F4F5F7] dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded text-[#121417] dark:text-[#F3F5F7]"
                        />
                        <input
                          ref={(el) => {
                            nameInputRefs.current[emp.id] = el;
                          }}
                          type="text"
                          value={emp.fullName}
                          onChange={(e) =>
                            handleUpdateEmp(emp.id, { fullName: e.target.value })
                          }
                          placeholder="Фамилия Имя Отчество"
                          aria-label="ФИО"
                          className={`px-2.5 py-1.5 text-xs bg-[#F4F5F7] dark:bg-[#121417] border rounded text-[#121417] dark:text-[#F3F5F7] ${
                            validationError && !emp.fullName.trim()
                              ? 'border-[#DC2626] dark:border-[#F87171]'
                              : 'border-[#D4DAE1] dark:border-[#3A414B]'
                          }`}
                        />
                        <input
                          type="text"
                          value={emp.position}
                          onChange={(e) =>
                            handleUpdateEmp(emp.id, { position: e.target.value })
                          }
                          placeholder="Должность"
                          aria-label="Должность"
                          className="px-2.5 py-1.5 text-xs bg-[#F4F5F7] dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded text-[#121417] dark:text-[#F3F5F7]"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            handleUpdateEmp(emp.id, {
                              isTrainee: emp.isTrainee ? undefined : true,
                            })
                          }
                          title={
                            emp.isTrainee
                              ? 'Стажёр: исключён из автоподбора суточных/сменных выходов (только 8ч днём). Нажмите, чтобы перевести в основной состав.'
                              : 'Отметить как стажёра (не сбивает основной суточный/сменный график)'
                          }
                          className={`inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-semibold rounded border transition-colors whitespace-nowrap ${
                            emp.isTrainee
                              ? 'bg-[#0284C7] text-white border-[#0284C7]'
                              : 'bg-[#F4F5F7] dark:bg-[#121417] text-[#5B6470] dark:text-[#A7B0BA] border-[#D4DAE1] dark:border-[#3A414B] hover:border-[#0284C7] hover:text-[#0369A1] dark:hover:text-[#7DD3FC]'
                          }`}
                        >
                          <GraduationCap className="w-3 h-3" />
                          Стажёр
                        </button>
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => handleMoveEmp(group.id, emp.id, -1)}
                            className="p-1 text-[#5B6470] hover:text-[#121417] dark:hover:text-[#F3F5F7] disabled:opacity-30"
                            title="Выше"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === members.length - 1}
                            onClick={() => handleMoveEmp(group.id, emp.id, 1)}
                            className="p-1 text-[#5B6470] hover:text-[#121417] dark:hover:text-[#F3F5F7] disabled:opacity-30"
                            title="Ниже"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteEmp(emp.id)}
                            className="p-1 text-[#5B6470] hover:text-[#DC2626] dark:hover:text-[#F87171]"
                            title="Уволить / удалить из состава"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-[#D4DAE1] dark:border-[#3A414B] space-y-2.5 shrink-0 bg-[#F4F5F7] dark:bg-[#121417]">
          {hasEquipmentPersonnelDiff && (
            <label className="flex items-center gap-2 text-xs text-[#121417] dark:text-[#F3F5F7] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={syncToEquipment}
                onChange={(e) => setSyncToEquipment(e.target.checked)}
                className="accent-[#121417] dark:accent-[#E6C800] w-3.5 h-3.5 rounded cursor-pointer"
              />
              <span>Обновить справочник фамилий в журнале оборудования</span>
            </label>
          )}
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]"
            >
              Отмена
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleCommitSave(false)}
                className="px-3.5 py-1.5 text-xs font-semibold bg-white dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] text-[#121417] dark:text-[#F3F5F7] rounded-md hover:bg-[#ECEFF2] dark:hover:bg-[#2C333C]"
              >
                Сохранить
              </button>
              <button
                type="button"
                onClick={() => handleCommitSave(true)}
                className="px-3.5 py-1.5 text-xs font-semibold bg-[#E6C800] hover:bg-[#F2D829] text-[#121417] rounded-md"
              >
                Сохранить и пересчитать
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
