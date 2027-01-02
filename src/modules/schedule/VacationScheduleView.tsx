import { Fragment, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarCheck2,
  Check,
  Eye,
  Printer,
  Table2,
  X,
} from 'lucide-react';
import {
  findGroupVacationOverlaps,
  formatVacationDateRu,
  getVacationEndDateIso,
} from './scheduleEngine';
import {
  EmployeeVacationRecord,
  ScheduleEmployee,
  ScheduleGroup,
  ScheduleHeaderInfo,
  VacationPart,
} from './types';

interface VacationScheduleViewProps {
  year: number;
  header: ScheduleHeaderInfo;
  groups: ScheduleGroup[];
  employees: ScheduleEmployee[];
  vacations: Record<string, EmployeeVacationRecord>;
  onUpdateVacation: (
    employeeId: string,
    partKey: 'part1' | 'part2',
    nextPart: VacationPart
  ) => void;
  onSyncToShifts: () => number;
}

const EMPTY_RECORD: EmployeeVacationRecord = {
  part1: { startDate: '', days: 0 },
  part2: { startDate: '', days: 0 },
};

function getRecord(
  vacations: Record<string, EmployeeVacationRecord>,
  employeeId: string
): EmployeeVacationRecord {
  return vacations[employeeId] ?? EMPTY_RECORD;
}

function getTotalDays(rec: EmployeeVacationRecord): number {
  return Math.max(0, Number(rec.part1.days) || 0) + Math.max(0, Number(rec.part2.days) || 0);
}

export function VacationScheduleView({
  year,
  header,
  groups,
  employees,
  vacations,
  onUpdateVacation,
  onSyncToShifts,
}: VacationScheduleViewProps) {
  const [subMode, setSubMode] = useState<'edit' | 'preview'>('edit');
  const [syncedMonthsCount, setSyncedMonthsCount] = useState<number | null>(null);

  const overlaps = useMemo(
    () => findGroupVacationOverlaps(groups, employees, vacations),
    [groups, employees, vacations]
  );

  const summary = useMemo(() => {
    let scheduledEmployees = 0;
    let totalDays = 0;
    let completed28 = 0;
    for (const emp of employees) {
      const days = getTotalDays(getRecord(vacations, emp.id));
      if (days > 0) scheduledEmployees++;
      if (days >= 28) completed28++;
      totalDays += days;
    }
    return { scheduledEmployees, totalDays, completed28 };
  }, [employees, vacations]);

  const handleSyncClick = () => {
    const count = onSyncToShifts();
    setSyncedMonthsCount(count);
    window.setTimeout(() => {
      setSyncedMonthsCount((prev) => (prev === count ? null : prev));
    }, 4500);
  };

  let rowSeq = 0;

  return (
    <div className="space-y-3">
      {/* Compact Header Controls */}
      <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <div className="inline-flex p-0.5 bg-[#ECEFF2] dark:bg-[#121417] rounded-lg border border-[#D4DAE1] dark:border-[#3A414B]">
            <button
              type="button"
              onClick={() => setSubMode('edit')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                subMode === 'edit'
                  ? 'bg-white dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] shadow-xs'
                  : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
              }`}
            >
              <Table2 className="w-3.5 h-3.5" />
              Заполнение
            </button>
            <button
              type="button"
              onClick={() => setSubMode('preview')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                subMode === 'preview'
                  ? 'bg-white dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] shadow-xs'
                  : 'text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              Печатная форма
            </button>
          </div>

          <span className="text-[#5B6470] dark:text-[#A7B0BA] tabular-nums">
            Запланировано:{' '}
            <strong className="text-[#121417] dark:text-[#F3F5F7]">
              {summary.scheduledEmployees} из {employees.length}
            </strong>{' '}
            сотр. · {summary.totalDays} дн.
          </span>

          {overlaps.length > 0 && (
            <span
              title={overlaps
                .map((o) => `${o.empAName} и ${o.empBName}: ${o.fromRu}–${o.toRu}`)
                .join('\n')}
              className="inline-flex items-center gap-1 text-[#B45309] dark:text-[#FCD34D] font-medium"
            >
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              Пересечений в группе: {overlaps.length}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {syncedMonthsCount !== null && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-[#2E8B3C] dark:text-[#46B958]">
              <Check className="w-3.5 h-3.5" />
              {syncedMonthsCount > 0
                ? `Перенесено в смены (${syncedMonthsCount} мес.)`
                : 'Нет дат за этот год'}
            </span>
          )}

          <button
            type="button"
            onClick={handleSyncClick}
            title="Перенести запланированные отпуска (ОТ) в месячные графики сменности с автоматическим пересчётом"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] text-[#121417] dark:text-[#F3F5F7] rounded-lg hover:bg-[#ECEFF2] dark:hover:bg-[#2C333C] transition-colors whitespace-nowrap"
          >
            <CalendarCheck2 className="w-3.5 h-3.5 text-[#2E8B3C] dark:text-[#46B958]" />
            Внести в график смен
          </button>
        </div>
      </div>

      {/* Overlap Warning Details (shown only when colleagues in the same shift group overlap) */}
      {overlaps.length > 0 && subMode === 'edit' && (
        <div className="bg-[#FEF3C7]/70 dark:bg-[#3A2E14]/60 border border-[#F59E0B]/40 rounded-lg px-3.5 py-2 text-xs text-[#92400E] dark:text-[#FDE68A] flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="font-semibold inline-flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            Пересечение отпусков в одной смене:
          </span>
          {overlaps.map((o, i) => (
            <span key={i} className="tabular-nums">
              {o.empAName} и {o.empBName} ({o.fromRu}–{o.toRu})
            </span>
          ))}
        </div>
      )}

      {subMode === 'preview' ? (
        <div className="flex flex-col items-center gap-3">
          <div className="w-full max-w-[794px] flex items-center justify-between gap-3 text-xs text-[#5B6470] dark:text-[#A7B0BA]">
            <span>Предпросмотр бланка «Коллективный график отпусков» (А4, книжная ориентация)</span>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#E6C800] hover:bg-[#F2D829] text-[#121417] rounded-md whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5" />
              Распечатать бланк
            </button>
          </div>
          <div className="w-full max-w-[794px] bg-white border border-[#D4DAE1] dark:border-[#3A414B] shadow-md rounded-md p-7 overflow-x-auto">
            <div className="min-w-[660px]">
              <VacationSchedulePrintForm
                year={year}
                header={header}
                groups={groups}
                employees={employees}
                vacations={vacations}
              />
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg overflow-hidden">
          <div className="overflow-auto max-h-[calc(100vh-170px)]">
            <table className="w-full border-collapse text-xs min-w-[920px]">
              <thead className="sticky top-0 z-20 shadow-[0_1px_0_0_#475569] dark:shadow-[0_1px_0_0_#7A8699]">
                <tr className="bg-[#F4F5F7] dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7]">
                  <th
                    rowSpan={2}
                    className="border-b-2 border-b-[#475569] dark:border-b-[#7A8699] border-r border-[#D4DAE1] dark:border-[#3A414B] px-2 py-2 text-[11px] font-semibold text-center w-10 bg-[#F4F5F7] dark:bg-[#23282F]"
                  >
                    №
                  </th>
                  <th
                    rowSpan={2}
                    className="border-b-2 border-b-[#475569] dark:border-b-[#7A8699] border-r border-[#D4DAE1] dark:border-[#3A414B] px-3 py-2 text-[11px] font-semibold text-left min-w-[200px] bg-[#F4F5F7] dark:bg-[#23282F]"
                  >
                    ФИО
                  </th>
                  <th
                    rowSpan={2}
                    className="border-b-2 border-b-[#475569] dark:border-b-[#7A8699] border-r border-[#D4DAE1] dark:border-[#3A414B] px-2 py-2 text-[11px] font-semibold text-center w-14 bg-[#F4F5F7] dark:bg-[#23282F]"
                  >
                    Таб.
                  </th>
                  <th
                    rowSpan={2}
                    className="border-b-2 border-b-[#475569] dark:border-b-[#7A8699] border-r border-[#D4DAE1] dark:border-[#3A414B] px-3 py-2 text-[11px] font-semibold text-left min-w-[175px] bg-[#F4F5F7] dark:bg-[#23282F]"
                  >
                    Должность
                  </th>
                  <th
                    colSpan={3}
                    className="border-b border-[#D4DAE1] dark:border-[#3A414B] px-2 py-1.5 text-[11px] font-semibold text-center bg-[#F4F5F7] dark:bg-[#23282F]"
                  >
                    Количество дней / ДАТА ({year} год)
                  </th>
                </tr>
                <tr className="bg-[#F4F5F7] dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7]">
                  <th className="border-b-2 border-b-[#475569] dark:border-b-[#7A8699] border-r border-[#D4DAE1] dark:border-[#3A414B] px-3 py-1.5 text-[11px] font-semibold text-center min-w-[215px] bg-[#F4F5F7] dark:bg-[#23282F]">
                    Первая часть отпуска
                  </th>
                  <th className="border-b-2 border-b-[#475569] dark:border-b-[#7A8699] border-r border-[#D4DAE1] dark:border-[#3A414B] px-3 py-1.5 text-[11px] font-semibold text-center min-w-[215px] bg-[#F4F5F7] dark:bg-[#23282F]">
                    Вторая часть отпуска
                  </th>
                  <th className="border-b-2 border-b-[#475569] dark:border-b-[#7A8699] px-3 py-1.5 text-[11px] font-semibold text-center w-[125px] bg-[#F4F5F7] dark:bg-[#23282F]">
                    Всего (28 дн.)
                  </th>
                </tr>
              </thead>

              <tbody>
                {groups.map((group, gIdx) => {
                  const members = employees.filter((e) => e.groupId === group.id);
                  return (
                    <Fragment key={group.id}>
                      {gIdx > 0 && (
                        <tr className="bg-[#E5E9EF] dark:bg-[#2A3039]">
                          <td
                            colSpan={7}
                            className="border-b-[2px] border-b-[#475569] dark:border-b-[#7A8699] px-3 py-1 text-[10.5px] font-semibold text-[#5B6470] dark:text-[#A7B0BA]"
                          >
                            {group.name}
                          </td>
                        </tr>
                      )}
                      {members.map((emp) => {
                        rowSeq += 1;
                        const rec = getRecord(vacations, emp.id);
                        const totalDays = getTotalDays(rec);
                        const p1End = getVacationEndDateIso(rec.part1.startDate, rec.part1.days);
                        const p2End = getVacationEndDateIso(rec.part2.startDate, rec.part2.days);

                        const renderPartEditor = (
                          partKey: 'part1' | 'part2',
                          part: VacationPart,
                          endIso: string
                        ) => (
                          <div className="flex flex-col gap-1.5">
                            <div className="flex items-center gap-1.5">
                              <input
                                type="date"
                                value={part.startDate}
                                onChange={(e) => {
                                  const nextDate = e.target.value;
                                  onUpdateVacation(emp.id, partKey, {
                                    startDate: nextDate,
                                    days:
                                      nextDate && part.days === 0
                                        ? 14
                                        : !nextDate
                                          ? 0
                                          : part.days,
                                  });
                                }}
                                aria-label={`${emp.fullName} — дата начала (${partKey === 'part1' ? '1 часть' : '2 часть'})`}
                                className="flex-1 min-w-[126px] px-2 py-1 text-[11.5px] font-mono tabular-nums bg-[#FAFBFD] dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded text-[#121417] dark:text-[#F3F5F7] focus:outline-none focus:border-[#121417] dark:focus:border-[#E6C800]"
                              />
                              <input
                                type="number"
                                min={0}
                                max={56}
                                value={part.days === 0 ? '' : part.days}
                                placeholder="дн."
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  const parsed =
                                    raw === '' ? 0 : Math.max(0, Math.min(56, Number(raw) || 0));
                                  onUpdateVacation(emp.id, partKey, {
                                    startDate: part.startDate,
                                    days: parsed,
                                  });
                                }}
                                aria-label={`${emp.fullName} — дней (${partKey === 'part1' ? '1 часть' : '2 часть'})`}
                                className="w-[54px] px-1.5 py-1 text-[11.5px] font-mono tabular-nums text-center bg-[#FAFBFD] dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded text-[#121417] dark:text-[#F3F5F7] focus:outline-none focus:border-[#121417] dark:focus:border-[#E6C800]"
                              />
                              {(part.startDate || part.days > 0) && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onUpdateVacation(emp.id, partKey, {
                                      startDate: '',
                                      days: 0,
                                    })
                                  }
                                  title="Очистить часть отпуска"
                                  aria-label="Очистить"
                                  className="p-1 text-[#7A8491] hover:text-[#DC2626] dark:hover:text-[#F87171] rounded transition-colors"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                            {part.startDate && part.days > 0 && endIso && (
                              <div className="text-[10.5px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA] pl-0.5">
                                {formatVacationDateRu(part.startDate)} — {formatVacationDateRu(endIso)}
                              </div>
                            )}
                          </div>
                        );

                        return (
                          <tr
                            key={emp.id}
                            className="hover:bg-[#FDF8D6]/45 dark:hover:bg-[#2E2B14]/35 transition-colors"
                          >
                            <td className="border-b-[2px] border-b-[#475569] dark:border-b-[#7A8699] border-r border-[#D4DAE1] dark:border-[#3A414B] px-2 py-2 text-center font-mono tabular-nums text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                              {rowSeq}
                            </td>
                            <td className="border-b-[2px] border-b-[#475569] dark:border-b-[#7A8699] border-r border-[#D4DAE1] dark:border-[#3A414B] px-3 py-2 font-semibold text-[12px] text-[#121417] dark:text-[#F3F5F7]">
                              {emp.fullName}
                            </td>
                            <td className="border-b-[2px] border-b-[#475569] dark:border-b-[#7A8699] border-r border-[#D4DAE1] dark:border-[#3A414B] px-2 py-2 text-center font-mono tabular-nums text-[11px] text-[#121417] dark:text-[#F3F5F7]">
                              {emp.tabNumber}
                            </td>
                            <td className="border-b-[2px] border-b-[#475569] dark:border-b-[#7A8699] border-r border-[#D4DAE1] dark:border-[#3A414B] px-3 py-2 text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                              {emp.position}
                            </td>
                            <td className="border-b-[2px] border-b-[#475569] dark:border-b-[#7A8699] border-r border-[#D4DAE1] dark:border-[#3A414B] px-2.5 py-2 align-middle">
                              {renderPartEditor('part1', rec.part1, p1End)}
                            </td>
                            <td className="border-b-[2px] border-b-[#475569] dark:border-b-[#7A8699] border-r border-[#D4DAE1] dark:border-[#3A414B] px-2.5 py-2 align-middle">
                              {renderPartEditor('part2', rec.part2, p2End)}
                            </td>
                            <td className="border-b-[2px] border-b-[#475569] dark:border-b-[#7A8699] px-3 py-2 text-center font-mono tabular-nums">
                              <span
                                className={`text-sm font-bold ${
                                  totalDays === 28
                                    ? 'text-[#2E8B3C] dark:text-[#46B958]'
                                    : totalDays > 28
                                      ? 'text-[#B45309] dark:text-[#FCD34D]'
                                      : totalDays > 0
                                        ? 'text-[#121417] dark:text-[#F3F5F7]'
                                        : 'text-[#8E97A4] dark:text-[#6E7785]'
                                }`}
                              >
                                {totalDays}
                              </span>
                              <span className="block text-[10px] text-[#5B6470] dark:text-[#A7B0BA]">
                                {totalDays === 28
                                  ? 'полный (28)'
                                  : totalDays > 28
                                    ? `+${totalDays - 28} сверх`
                                    : totalDays > 0
                                      ? `осталось ${28 - totalDays}`
                                      : 'не задан'}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Single quiet guidance line */}
      <div className="text-[11.5px] text-[#5B6470] dark:text-[#A7B0BA] px-1">
        Укажите дату начала и длительность каждой части отпуска — итог подсчитается автоматически. Нажмите «Внести в график смен», чтобы проставить «ОТ» в нужных месяцах и сразу пересчитать смены, или «Печать формы» для вывода утверждённого бланка.
      </div>
    </div>
  );
}

/**
 * Exact A4 Portrait printable Russian form matching the reference screenshot:
 * «Коллективный график отпусков на YYYY года»
 */
interface VacationSchedulePrintFormProps {
  year: number;
  header: ScheduleHeaderInfo;
  groups: ScheduleGroup[];
  employees: ScheduleEmployee[];
  vacations: Record<string, EmployeeVacationRecord>;
}

export function VacationSchedulePrintForm({
  year,
  header,
  groups,
  employees,
  vacations,
}: VacationSchedulePrintFormProps) {
  let rowNumber = 0;

  return (
    <div className="schedule-print-sheet vacation-print-sheet bg-white text-black w-full">
      {/* Centered Header Block */}
      <div className="text-center leading-[1.25] mb-2.5">
        <div className="text-[14pt] font-bold tracking-tight">
          Коллективный график отпусков
        </div>
        <div className="text-[12pt] font-bold">на {year} год</div>
        <div className="text-[12pt] font-bold">{header.organization}</div>
      </div>

      {/* Main Vacation Schedule Table */}
      <table className="schedule-print-table vacation-print-table w-full border-collapse table-fixed">
        <colgroup>
          <col style={{ width: '4.5%' }} />
          <col style={{ width: '24.0%' }} />
          <col style={{ width: '5.0%' }} />
          <col style={{ width: '20.5%' }} />
          <col style={{ width: '16.0%' }} />
          <col style={{ width: '16.0%' }} />
          <col style={{ width: '14.0%' }} />
        </colgroup>

        <thead>
          <tr>
            <th
              rowSpan={2}
              className="sp-th sp-thick-top sp-thick-left sp-thick-bottom sp-vertical-cell"
            >
              <span className="sp-vertical text-[8pt] font-bold">№ п/п</span>
            </th>
            <th
              rowSpan={2}
              className="sp-th sp-thick-top sp-thick-bottom text-center text-[9.5pt] font-bold"
            >
              ФИО
            </th>
            <th
              rowSpan={2}
              className="sp-th sp-thick-top sp-thick-bottom sp-vertical-cell"
            >
              <span className="sp-vertical text-[7.5pt] font-bold">таб. номер</span>
            </th>
            <th
              rowSpan={2}
              className="sp-th sp-thick-top sp-thick-bottom text-center text-[9pt] font-bold"
            >
              Должность
            </th>
            <th
              colSpan={3}
              className="sp-th sp-thick-top sp-thick-left sp-thick-right text-center py-1.5 text-[10.5pt] font-bold"
            >
              Количество дней / Дата
            </th>
          </tr>
          <tr>
            <th className="sp-th sp-thick-left sp-thick-bottom text-center py-1 px-1 text-[7.5pt] font-bold leading-tight">
              первая часть отпуска
            </th>
            <th className="sp-th sp-thick-bottom text-center py-1 px-1 text-[7.5pt] font-bold leading-tight">
              вторая часть отпуска
            </th>
            <th className="sp-th sp-thick-right sp-thick-bottom text-center py-1 px-1 text-[7.5pt] font-bold leading-tight">
              общее количество (28 дн.)
            </th>
          </tr>
        </thead>

        <tbody>
          {groups.map((group, groupIdx) => {
            const members = employees.filter((e) => e.groupId === group.id);
            return (
              <Fragment key={group.id}>
                {groupIdx > 0 && (
                  <tr className="vp-group-gap">
                    <td
                      colSpan={7}
                      className="sp-td sp-thick-top sp-thick-bottom sp-thick-left sp-thick-right"
                      style={{ backgroundColor: '#E5E5E5', height: '10px' }}
                    />
                  </tr>
                )}
                {members.map((emp) => {
                  rowNumber += 1;
                  const rec = getRecord(vacations, emp.id);
                  const totalDays = getTotalDays(rec);
                  const p1Date = formatVacationDateRu(rec.part1.startDate);
                  const p2Date = formatVacationDateRu(rec.part2.startDate);

                  return (
                    <Fragment key={emp.id}>
                      <tr className="vp-emp-top">
                        <td
                          rowSpan={2}
                          className="sp-td sp-thick-top sp-thick-bottom sp-thick-left text-center text-[8.5pt] font-bold"
                        >
                          {rowNumber}
                        </td>
                        <td
                          rowSpan={2}
                          className="sp-td sp-thick-top sp-thick-bottom text-left pl-1.5 pr-1 text-[8.5pt] font-bold leading-[1.15]"
                        >
                          {emp.fullName}
                        </td>
                        <td
                          rowSpan={2}
                          className="sp-td sp-thick-top sp-thick-bottom text-center text-[8.5pt]"
                        >
                          {emp.tabNumber}
                        </td>
                        <td
                          rowSpan={2}
                          className="sp-td sp-thick-top sp-thick-bottom text-center px-1 text-[7.5pt] font-bold leading-[1.15]"
                        >
                          {emp.position}
                        </td>
                        <td className="sp-td sp-thick-top sp-thick-left text-center text-[9pt] leading-none">
                          {p1Date}
                        </td>
                        <td className="sp-td sp-thick-top text-center text-[9pt] leading-none">
                          {p2Date}
                        </td>
                        <td
                          rowSpan={2}
                          className="sp-td sp-thick-top sp-thick-bottom sp-thick-right text-center text-[10pt] font-bold"
                        >
                          {totalDays}
                        </td>
                      </tr>
                      <tr className="vp-emp-bottom">
                        <td className="sp-td sp-thick-bottom sp-thick-left text-center text-[9pt] leading-none">
                          {rec.part1.days > 0 ? rec.part1.days : ''}
                        </td>
                        <td className="sp-td sp-thick-bottom text-center text-[9pt] leading-none">
                          {rec.part2.days > 0 ? rec.part2.days : ''}
                        </td>
                      </tr>
                    </Fragment>
                  );
                })}
              </Fragment>
            );
          })}
        </tbody>
      </table>

      {/* Official Director Signature Footer */}
      <div className="mt-6 flex items-end justify-between text-[10pt] font-bold px-1 break-inside-avoid">
        <span>{header.directorTitle}</span>
        <span className="inline-block w-48 border-b border-black translate-y-[-2px]" />
        <span>{header.directorName}</span>
      </div>
    </div>
  );
}
