import { Fragment } from 'react';
import { formatPrintMonthLineRu } from './defaultData';
import { getCellDisplay } from './scheduleEngine';
import {
  ComputedMonthMetrics,
  MonthScheduleData,
  ScheduleEmployee,
  ScheduleGroup,
  ScheduleHeaderInfo,
  ShiftCell,
} from './types';

interface ShiftSchedulePrintFormProps {
  header: ScheduleHeaderInfo;
  monthData: MonthScheduleData;
  groups: ScheduleGroup[];
  employees: ScheduleEmployee[];
  metrics: ComputedMonthMetrics;
}

function getPrintTopCellBg(cell: ShiftCell | undefined): {
  bg?: string;
  color?: string;
  fontWeight?: number;
} {
  if (!cell) return {};
  if (cell.code === 'OT') {
    if (cell.tint === 'red') {
      return { bg: '#FF0000', color: '#FFFFFF', fontWeight: 700 };
    }
    if (cell.tint === 'teal') {
      return { bg: '#00B050', color: '#000000', fontWeight: 400 };
    }
    return { bg: '#92D050', color: '#000000', fontWeight: 400 };
  }
  if (cell.code === 'B') {
    return { bg: '#FF0000', color: '#FFFFFF', fontWeight: 700 };
  }
  if (cell.tint === 'red') {
    return { bg: '#FF0000', color: '#FFFFFF', fontWeight: 700 };
  }
  if (cell.code === 'D8') {
    return { bg: '#DDEBF7', color: '#000000', fontWeight: 700 };
  }
  return {};
}

export function ShiftSchedulePrintForm({
  header,
  monthData,
  groups,
  employees,
  metrics,
}: ShiftSchedulePrintFormProps) {
  const days = Array.from({ length: metrics.daysInMonth }, (_, i) => i + 1);
  const bottomGroups = groups.filter((g) => g.controlPlacement === 'bottom');
  let runningRowNumber = 0;

  return (
    <div className="schedule-print-sheet bg-white text-black">
      {/* Title Block */}
      <div className="text-center mb-1.5 leading-tight">
        <div className="text-[13pt] font-bold">{header.title}</div>
        <div className="text-[11.5pt] font-bold">
          {formatPrintMonthLineRu(monthData.monthKey)}
        </div>
        <div className="text-[11.5pt] font-bold">{header.organization}</div>
      </div>

      {/* Main Official Table */}
      <table className="schedule-print-table w-full border-collapse table-fixed">
        <colgroup>
          <col style={{ width: '16px' }} />
          <col style={{ width: '92px' }} />
          <col style={{ width: '24px' }} />
          <col style={{ width: '74px' }} />
          <col style={{ width: '38px' }} />
          {days.map((d) => (
            <col key={d} />
          ))}
          <col style={{ width: '28px' }} />
          <col style={{ width: '28px' }} />
          <col style={{ width: '30px' }} />
          <col style={{ width: '78px' }} />
        </colgroup>

        <thead>
          <tr>
            <th rowSpan={2} className="sp-th sp-thick-top sp-thick-left sp-thick-bottom">
              <div className="sp-vertical">№ п/п</div>
            </th>
            <th rowSpan={2} className="sp-th sp-thick-top sp-thick-bottom text-left pl-1">
              ФИО
            </th>
            <th rowSpan={2} className="sp-th sp-thick-top sp-thick-bottom">
              <div className="sp-vertical">таб. номер</div>
            </th>
            <th rowSpan={2} className="sp-th sp-thick-top sp-thick-bottom">
              Должность
            </th>
            <th rowSpan={2} className="sp-th sp-thick-top sp-thick-bottom text-[5.5pt] font-normal">
              Должность
            </th>
            <th
              colSpan={metrics.daysInMonth}
              className="sp-th sp-thick-top sp-thick-left sp-thick-right text-[7.5pt] font-bold py-0.5"
            >
              Отметки о явках и неявках на работу по числам месяца
            </th>
            <th
              colSpan={2}
              className="sp-th sp-thick-top sp-thick-right text-[6pt] font-bold leading-tight px-0.5"
            >
              Итого отработано за месяц, часов
            </th>
            <th rowSpan={2} className="sp-th sp-thick-top sp-thick-bottom" />
            <th rowSpan={2} className="sp-th sp-thick-top sp-thick-right sp-thick-bottom text-[7.5pt] font-bold">
              Подпись работника
            </th>
          </tr>
          <tr>
            {days.map((d, idx) => {
              const isRedHoliday = monthData.highlightedDays?.red?.includes(d) ?? false;
              const isGrayWeekend = Array.isArray(monthData.highlightedDays?.gray)
                ? monthData.highlightedDays.gray.includes(d)
                : metrics.weekendDays[idx];
              const headerStyle = isRedHoliday
                ? { backgroundColor: '#FFC7CE', color: '#9C0006' }
                : isGrayWeekend
                  ? { backgroundColor: '#D9D9D9' }
                  : undefined;
              return (
                <th
                  key={d}
                  className={`sp-th sp-thick-bottom text-[7.5pt] font-bold ${
                    idx === 0 ? 'sp-thick-left' : ''
                  } ${idx === days.length - 1 ? 'sp-thick-right' : ''}`}
                  style={headerStyle}
                >
                  {d}
                </th>
              );
            })}
            <th className="sp-th sp-thick-bottom sp-vertical-cell">
              <div className="sp-vertical text-[6.5pt]">ВСЕГО</div>
            </th>
            <th className="sp-th sp-thick-bottom sp-thick-right sp-vertical-cell">
              <div className="sp-vertical text-[6.5pt]">ночных</div>
            </th>
          </tr>
        </thead>

        <tbody>
          {groups.map((group) => {
            const members = employees.filter((e) => e.groupId === group.id);
            const ctrl = metrics.groupControls[group.id];

            return (
              <Fragment key={group.id}>
                {members.map((emp) => {
                  runningRowNumber += 1;
                  const row = monthData.cells[emp.id] ?? [];
                  const totals = metrics.employeeTotals[emp.id] ?? {
                    dayHours: 0,
                    nightHours: 0,
                    totalHours: 0,
                  };

                  return (
                    <Fragment key={emp.id}>
                      {/* Top sub-row ("Всего" / day hours / В / ОТ / Б) */}
                      <tr className="sp-emp-top">
                        <td
                          rowSpan={2}
                          className="sp-td sp-thick-left sp-thick-bottom text-center text-[6.5pt]"
                        >
                          {runningRowNumber}
                        </td>
                        <td
                          rowSpan={2}
                          className="sp-td sp-thick-bottom text-left pl-1 pr-0.5 font-bold text-[7.5pt] leading-[1.12] break-words"
                        >
                          {emp.fullName}
                        </td>
                        <td
                          rowSpan={2}
                          className="sp-td sp-thick-bottom text-center font-bold text-[8pt]"
                        >
                          {emp.tabNumber}
                        </td>
                        <td
                          rowSpan={2}
                          className="sp-td sp-thick-bottom text-center font-bold text-[7pt] leading-[1.1] px-0.5 break-words"
                        >
                          {emp.position}
                        </td>
                        <td className="sp-td text-center font-bold text-[7pt] leading-none">
                          {emp.topRowLabel || 'Всего'}
                        </td>

                        {days.map((d, idx) => {
                          const cell = row[idx];
                          const disp = getCellDisplay(cell);
                          const styleInfo = getPrintTopCellBg(cell);
                          return (
                            <td
                              key={d}
                              className={`sp-td text-center text-[7.5pt] leading-none ${
                                idx === 0 ? 'sp-thick-left' : ''
                              } ${idx === days.length - 1 ? 'sp-thick-right' : ''}`}
                              style={{
                                backgroundColor: styleInfo.bg,
                                color: styleInfo.color,
                                fontWeight: styleInfo.fontWeight,
                              }}
                            >
                              {disp.top}
                            </td>
                          );
                        })}

                        <td
                          rowSpan={2}
                          className="sp-td sp-thick-bottom text-center font-bold text-[8pt]"
                        >
                          {totals.dayHours}
                        </td>
                        <td
                          rowSpan={2}
                          className="sp-td sp-thick-bottom sp-thick-right text-center font-bold text-[8pt]"
                        >
                          {totals.nightHours}
                        </td>
                        <td className="sp-td text-center font-bold text-[7.5pt]">
                          {totals.totalHours}
                        </td>
                        <td
                          rowSpan={2}
                          className="sp-td sp-thick-right sp-thick-bottom"
                        />
                      </tr>

                      {/* Bottom sub-row ("В том числе" / night hours 4, 8) */}
                      <tr className="sp-emp-bottom">
                        <td className="sp-td sp-thick-bottom text-center font-bold text-[6.5pt] leading-[1.05]">
                          В том числе
                        </td>

                        {days.map((d, idx) => {
                          const cell = row[idx];
                          const disp = getCellDisplay(cell);
                          return (
                            <td
                              key={d}
                              className={`sp-td sp-thick-bottom text-center text-[7.5pt] leading-none ${
                                idx === 0 ? 'sp-thick-left' : ''
                              } ${idx === days.length - 1 ? 'sp-thick-right' : ''}`}
                            >
                              {disp.bottom}
                            </td>
                          );
                        })}

                        <td className="sp-td sp-thick-bottom" />
                      </tr>
                    </Fragment>
                  );
                })}

                {/* Inline Group Control Row (Machinists "ВСЕГО" in red) */}
                {group.controlPlacement === 'inline' && ctrl && (
                  <tr className="sp-control-inline">
                    <td colSpan={4} className="sp-td sp-thick-left sp-thick-bottom" />
                    <td className="sp-td sp-thick-bottom text-center font-bold text-[6.5pt] leading-none">
                      {group.controlLabel}
                    </td>
                    {days.map((d, idx) => {
                      const val = ctrl.dailyTotals[idx] ?? 0;
                      return (
                        <td
                          key={d}
                          className={`sp-td sp-thick-bottom text-center text-[7pt] font-normal ${
                            idx === 0 ? 'sp-thick-left' : ''
                          } ${idx === days.length - 1 ? 'sp-thick-right' : ''}`}
                          style={{ color: '#C00000' }}
                        >
                          {val}
                        </td>
                      );
                    })}
                    <td className="sp-td sp-thick-bottom" />
                    <td className="sp-td sp-thick-bottom sp-thick-right" />
                    <td className="sp-td sp-thick-bottom" />
                    <td className="sp-td sp-thick-bottom sp-thick-right" />
                  </tr>
                )}
              </Fragment>
            );
          })}

          {/* Bottom Control Rows ("Контроль наполн", "Контроль заправщ") */}
          {bottomGroups.map((group, bIdx) => {
            const ctrl = metrics.groupControls[group.id];
            if (!ctrl) return null;
            const isLast = bIdx === bottomGroups.length - 1;
            return (
              <tr key={`ctrl_${group.id}`} className="sp-control-bottom">
                <td
                  colSpan={5}
                  className="text-right pr-2 text-[6.5pt] font-bold border-0"
                >
                  {group.controlLabel}
                </td>
                {days.map((d, idx) => {
                  const val = ctrl.dailyTotals[idx] ?? 0;
                  return (
                    <td
                      key={d}
                      className={`sp-td text-center text-[7pt] ${
                        idx === 0 ? 'sp-thick-left' : ''
                      } ${idx === days.length - 1 ? 'sp-thick-right' : ''} ${
                        isLast ? 'sp-thick-bottom' : ''
                      }`}
                      style={val !== 24 ? { color: '#C00000', fontWeight: 700 } : undefined}
                    >
                      {val}
                    </td>
                  );
                })}
                <td className={`sp-td ${isLast ? 'sp-thick-bottom' : ''}`} />
                <td
                  className={`sp-td sp-thick-right ${
                    isLast ? 'sp-thick-bottom' : ''
                  }`}
                />
                <td className="border-0" />
                <td className="border-0" />
              </tr>
            );
          })}
        </tbody>
      </table>

      {/* Director Signature Line */}
      <div className="mt-4 flex items-end gap-10 text-[9.5pt] font-bold pl-1">
        <span>{header.directorTitle}</span>
        <span className="inline-block w-40 border-b border-black translate-y-[-2px]" />
        <span>{header.directorName}</span>
      </div>
    </div>
  );
}
