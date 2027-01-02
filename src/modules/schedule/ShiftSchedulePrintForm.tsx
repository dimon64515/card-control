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
      return { bg: '#00B050', color: '#000000', fontWeight: 700 };
    }
    return { bg: '#92D050', color: '#000000', fontWeight: 700 };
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
  const dayColWidthPct = 51 / Math.max(1, metrics.daysInMonth);
  const bottomGroups = groups.filter((g) => g.controlPlacement === 'bottom');
  let runningRowNumber = 0;

  return (
    <div className="schedule-print-sheet bg-white text-black w-full">
      {/* Official Centered Title Block */}
      <div className="text-center mb-2 leading-[1.2]">
        <div className="text-[13pt] font-bold tracking-tight">{header.title}</div>
        <div className="text-[11pt] font-bold">
          {formatPrintMonthLineRu(monthData.monthKey)}
        </div>
        <div className="text-[11pt] font-bold">{header.organization}</div>
      </div>

      {/* Main Official Table (A4 Landscape, 100% percentage colgroup) */}
      <table className="schedule-print-table w-full border-collapse table-fixed">
        <colgroup>
          <col style={{ width: '2.0%' }} />
          <col style={{ width: '13.5%' }} />
          <col style={{ width: '2.2%' }} />
          <col style={{ width: '10.2%' }} />
          <col style={{ width: '4.6%' }} />
          {days.map((d) => (
            <col key={d} style={{ width: `${dayColWidthPct.toFixed(4)}%` }} />
          ))}
          <col style={{ width: '2.7%' }} />
          <col style={{ width: '2.6%' }} />
          <col style={{ width: '3.0%' }} />
          <col style={{ width: '8.2%' }} />
        </colgroup>

        <thead>
          <tr>
            <th
              rowSpan={2}
              className="sp-th sp-thick-top sp-thick-left sp-thick-bottom sp-vertical-cell"
            >
              <span className="sp-vertical text-[7pt] font-bold">№ п/п</span>
            </th>
            <th
              rowSpan={2}
              className="sp-th sp-thick-top sp-thick-bottom text-center text-[8pt] font-bold"
            >
              ФИО
            </th>
            <th
              rowSpan={2}
              className="sp-th sp-thick-top sp-thick-bottom sp-vertical-cell"
            >
              <span className="sp-vertical text-[6.5pt] font-bold">таб. номер</span>
            </th>
            <th
              rowSpan={2}
              className="sp-th sp-thick-top sp-thick-bottom text-center text-[8pt] font-bold"
            >
              Должность
            </th>
            <th
              rowSpan={2}
              className="sp-th sp-thick-top sp-thick-bottom text-center text-[6.5pt] font-bold leading-tight"
            >
              Часы
            </th>
            <th
              colSpan={metrics.daysInMonth}
              className="sp-th sp-thick-top sp-thick-left sp-thick-right text-center text-[7.5pt] font-bold py-0.5"
            >
              Отметки о явках и неявках на работу по числам месяца
            </th>
            <th
              colSpan={3}
              className="sp-th sp-thick-top sp-thick-right text-center text-[6.5pt] font-bold leading-[1.1] px-0.5 py-0.5"
            >
              Итого отработано за месяц, часов
            </th>
            <th
              rowSpan={2}
              className="sp-th sp-thick-top sp-thick-right sp-thick-bottom text-center text-[7.5pt] font-bold leading-[1.15] px-0.5"
            >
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
                  className={`sp-th sp-thick-bottom text-center text-[7.5pt] font-bold ${
                    idx === 0 ? 'sp-thick-left' : ''
                  } ${idx === days.length - 1 ? 'sp-thick-right' : ''}`}
                  style={headerStyle}
                >
                  {d}
                </th>
              );
            })}
            <th className="sp-th sp-thick-bottom sp-vertical-cell">
              <span className="sp-vertical text-[6.5pt] font-bold">дневных</span>
            </th>
            <th className="sp-th sp-thick-bottom sp-vertical-cell">
              <span className="sp-vertical text-[6.5pt] font-bold">ночных</span>
            </th>
            <th className="sp-th sp-thick-bottom sp-thick-right sp-vertical-cell">
              <span className="sp-vertical text-[6.5pt] font-bold">ИТОГО</span>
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
                          className="sp-td sp-thick-left sp-thick-bottom text-center text-[7pt] font-bold"
                        >
                          {runningRowNumber}
                        </td>
                        <td
                          rowSpan={2}
                          className="sp-td sp-thick-bottom text-left pl-1 pr-0.5 font-bold text-[7.5pt] leading-[1.12]"
                        >
                          {emp.fullName}
                        </td>
                        <td
                          rowSpan={2}
                          className="sp-td sp-thick-bottom text-center font-bold text-[7.5pt]"
                        >
                          {emp.tabNumber}
                        </td>
                        <td
                          rowSpan={2}
                          className="sp-td sp-thick-bottom text-center font-bold text-[6.5pt] leading-[1.1] px-0.5"
                        >
                          {emp.position}
                        </td>
                        <td className="sp-td text-center font-bold text-[6.8pt] leading-none">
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
                          className="sp-td sp-thick-bottom text-center text-[7.5pt]"
                        >
                          {totals.dayHours}
                        </td>
                        <td
                          rowSpan={2}
                          className="sp-td sp-thick-bottom text-center text-[7.5pt]"
                        >
                          {totals.nightHours}
                        </td>
                        <td
                          rowSpan={2}
                          className="sp-td sp-thick-bottom sp-thick-right text-center font-bold text-[8pt]"
                        >
                          {totals.totalHours}
                        </td>
                        <td
                          rowSpan={2}
                          className="sp-td sp-thick-right sp-thick-bottom"
                        />
                      </tr>

                      {/* Bottom sub-row ("В том числе" / night hours 4, 8) */}
                      <tr className="sp-emp-bottom">
                        <td className="sp-td sp-thick-bottom text-center font-bold text-[6pt] leading-[1.05]">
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
                      </tr>
                    </Fragment>
                  );
                })}

                {/* Inline Group Control Row (Machinists "ВСЕГО" in red) */}
                {group.controlPlacement === 'inline' && ctrl && (
                  <tr className="sp-control-inline">
                    <td
                      colSpan={4}
                      className="sp-td sp-thick-left sp-thick-bottom"
                      style={{ backgroundColor: '#F7F7F7' }}
                    />
                    <td
                      className="sp-td sp-thick-bottom text-center font-bold text-[6.5pt] leading-none"
                      style={{ backgroundColor: '#F7F7F7' }}
                    >
                      {group.controlLabel}
                    </td>
                    {days.map((d, idx) => {
                      const val = ctrl.dailyTotals[idx] ?? 0;
                      return (
                        <td
                          key={d}
                          className={`sp-td sp-thick-bottom text-center text-[7pt] font-bold ${
                            idx === 0 ? 'sp-thick-left' : ''
                          } ${idx === days.length - 1 ? 'sp-thick-right' : ''}`}
                          style={{ color: '#C00000', backgroundColor: '#F7F7F7' }}
                        >
                          {val}
                        </td>
                      );
                    })}
                    <td
                      colSpan={3}
                      className="sp-td sp-thick-bottom sp-thick-right"
                      style={{ backgroundColor: '#F7F7F7' }}
                    />
                    <td
                      className="sp-td sp-thick-bottom sp-thick-right"
                      style={{ backgroundColor: '#F7F7F7' }}
                    />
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
                  className="text-right pr-2 text-[6.8pt] font-bold border-0 align-middle"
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
                <td colSpan={4} className="border-0" />
              </tr>
            );
          })}
        </tbody>
      </table>

      {/* Director Signature Line */}
      <div className="mt-4 flex items-end gap-8 text-[9.5pt] font-bold pl-1 break-inside-avoid">
        <span>{header.directorTitle}</span>
        <span className="inline-block w-44 border-b border-black translate-y-[-2px]" />
        <span>{header.directorName}</span>
      </div>
    </div>
  );
}
