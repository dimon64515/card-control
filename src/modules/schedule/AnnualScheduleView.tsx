import { Fragment } from 'react';
import { CalendarRange, RefreshCw } from 'lucide-react';
import {
  ComputedAnnualMetrics,
  ScheduleGroup,
  ScheduleHeaderInfo,
} from './types';

const SHORT_MONTHS_RU = [
  'Янв',
  'Фев',
  'Мар',
  'Апр',
  'Май',
  'Июн',
  'Июл',
  'Авг',
  'Сен',
  'Окт',
  'Ноя',
  'Дек',
];

interface AnnualScheduleViewProps {
  metrics: ComputedAnnualMetrics;
  groups: ScheduleGroup[];
  adjustNormForAbsence: boolean;
  onChangeAnnualNorm: (year: number, normHours: number) => void;
  onToggleAdjustAbsence: (enabled: boolean) => void;
  onFillYear: (mode: 'missing_only' | 'rebuild_all') => void;
  onOpenMonth: (monthKey: string) => void;
}

function formatDeviation(delta: number): string {
  if (delta === 0) return '0';
  return delta > 0 ? `+${delta}` : `${delta}`;
}

function getDeviationColorClass(delta: number): string {
  if (Math.abs(delta) <= 24) {
    return 'text-[#2E8B3C] dark:text-[#46B958]';
  }
  if (delta > 60) {
    return 'text-[#DC2626] dark:text-[#F87171] font-bold';
  }
  if (delta > 24) {
    return 'text-[#B8860B] dark:text-[#E6C800] font-semibold';
  }
  return 'text-[#2563EB] dark:text-[#60A5FA] font-semibold';
}

export function AnnualScheduleView({
  metrics,
  groups,
  adjustNormForAbsence,
  onChangeAnnualNorm,
  onToggleAdjustAbsence,
  onFillYear,
  onOpenMonth,
}: AnnualScheduleViewProps) {
  const { year, annualNormHours, monthlyNorms, filledMonthsFlags, filledMonthsCount, rows } =
    metrics;
  const allFilled = filledMonthsCount === 12;

  let seq = 0;

  return (
    <div className="space-y-3">
      {/* Compact Norm & Year Fill Strip */}
      <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2">
            <label
              htmlFor="annual-norm-input"
              className="text-[#5B6470] dark:text-[#A7B0BA] whitespace-nowrap"
            >
              Норма {year} г. (40ч):
            </label>
            <input
              id="annual-norm-input"
              type="number"
              min={500}
              max={3000}
              step={1}
              value={annualNormHours}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v >= 500 && v <= 3000) {
                  onChangeAnnualNorm(year, Math.round(v));
                }
              }}
              className="w-20 px-2 py-1 font-mono tabular-nums text-xs font-semibold text-right bg-[#F4F5F7] dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] rounded text-[#121417] dark:text-[#F3F5F7]"
            />
            <span className="text-[#5B6470] dark:text-[#A7B0BA]">ч</span>
          </div>

          <label className="inline-flex items-center gap-2 text-[#121417] dark:text-[#F3F5F7] cursor-pointer select-none whitespace-nowrap">
            <input
              type="checkbox"
              checked={adjustNormForAbsence}
              onChange={(e) => onToggleAdjustAbsence(e.target.checked)}
              className="accent-[#121417] dark:accent-[#E6C800] w-3.5 h-3.5 rounded cursor-pointer"
            />
            Вычитать ОТ и Б из нормы (8 ч/раб. день)
          </label>

          <span className="text-[#5B6470] dark:text-[#A7B0BA] whitespace-nowrap">
            Заполнено месяцев:{' '}
            <strong className="font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
              {filledMonthsCount} / 12
            </strong>
          </span>
        </div>

        <div className="flex items-center gap-2">
          {!allFilled ? (
            <button
              type="button"
              onClick={() => onFillYear('missing_only')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#E6C800] hover:bg-[#F2D829] text-[#121417] rounded-md transition-colors whitespace-nowrap"
            >
              <CalendarRange className="w-3.5 h-3.5" />
              Заполнить весь {year} год
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onFillYear('rebuild_all')}
              title="Пересчитать все 12 месяцев с сохранением отпусков и больничных"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] text-[#121417] dark:text-[#F3F5F7] hover:bg-[#ECEFF2] dark:hover:bg-[#2C333C] rounded-md transition-colors whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Пересчитать весь год
            </button>
          )}
        </div>
      </div>

      {/* Annual Matrix Table */}
      <div className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg overflow-hidden">
        <div className="overflow-auto max-h-[calc(100vh-165px)]">
          <table className="w-full border-collapse text-xs min-w-[1140px]">
            <thead className="sticky top-0 z-20 shadow-[0_1px_0_0_#D4DAE1] dark:shadow-[0_1px_0_0_#3A414B]">
              <tr className="bg-[#F4F5F7] dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7]">
                <th className="border-b border-r border-[#D4DAE1] dark:border-[#3A414B] px-2 py-2 text-[11px] font-semibold text-center w-9 sticky left-0 z-30 bg-[#F4F5F7] dark:bg-[#23282F]">
                  №
                </th>
                <th className="border-b border-r border-[#D4DAE1] dark:border-[#3A414B] px-2.5 py-2 text-[11px] font-semibold text-left min-w-[185px] sticky left-9 z-30 bg-[#F4F5F7] dark:bg-[#23282F]">
                  ФИО
                </th>
                <th className="border-b border-r border-[#D4DAE1] dark:border-[#3A414B] px-2 py-2 text-[11px] font-semibold text-left min-w-[125px] bg-[#F4F5F7] dark:bg-[#23282F]">
                  Должность
                </th>
                {SHORT_MONTHS_RU.map((label, mIdx) => {
                  const mk = `${year}-${String(mIdx + 1).padStart(2, '0')}`;
                  const filled = filledMonthsFlags[mIdx];
                  return (
                    <th
                      key={mk}
                      onClick={() => onOpenMonth(mk)}
                      title={`Открыть ${label} ${year} в редакторе`}
                      className="border-b border-r border-[#D4DAE1] dark:border-[#3A414B] px-1.5 py-1.5 text-center w-[54px] cursor-pointer bg-[#F4F5F7] dark:bg-[#23282F] hover:bg-[#E2E6EC] dark:hover:bg-[#2C333C] transition-colors"
                    >
                      <div
                        className={`text-[11px] font-semibold leading-tight ${
                          filled
                            ? 'text-[#121417] dark:text-[#F3F5F7]'
                            : 'text-[#8E97A4] dark:text-[#6E7785]'
                        }`}
                      >
                        {label}
                      </div>
                      <div className="font-mono tabular-nums text-[9.5px] font-normal text-[#5B6470] dark:text-[#A7B0BA] leading-none mt-0.5">
                        {monthlyNorms[mIdx]}
                      </div>
                    </th>
                  );
                })}
                <th className="border-b border-r border-[#D4DAE1] dark:border-[#3A414B] px-2 py-2 text-[11px] font-semibold text-right w-16 bg-[#FAFBFD] dark:bg-[#1E232A]">
                  Факт
                </th>
                <th className="border-b border-r border-[#D4DAE1] dark:border-[#3A414B] px-2 py-2 text-[11px] font-semibold text-right w-14 bg-[#F4F5F7] dark:bg-[#23282F]">
                  Ночн.
                </th>
                <th className="border-b border-r border-[#D4DAE1] dark:border-[#3A414B] px-2 py-2 text-[11px] font-semibold text-center w-14 bg-[#F4F5F7] dark:bg-[#23282F]">
                  ОТ/Б
                </th>
                <th className="border-b border-r border-[#D4DAE1] dark:border-[#3A414B] px-2 py-2 text-[11px] font-semibold text-right w-16 bg-[#F4F5F7] dark:bg-[#23282F]">
                  {allFilled ? 'Норма' : `Норма (${filledMonthsCount}м)`}
                </th>
                <th className="border-b border-[#D4DAE1] dark:border-[#3A414B] px-2.5 py-2 text-[11px] font-semibold text-right w-20 bg-[#FAFBFD] dark:bg-[#1E232A]">
                  Баланс
                </th>
              </tr>
            </thead>

            <tbody>
              {groups.map((group) => {
                const groupRows = rows.filter((r) => r.employee.groupId === group.id);
                if (groupRows.length === 0) return null;

                return (
                  <Fragment key={group.id}>
                    <tr className="bg-[#FAFBFD] dark:bg-[#1E232A]">
                      <td
                        colSpan={20}
                        className="border-b border-[#D4DAE1] dark:border-[#3A414B] px-3 py-1.5 text-[11px] font-semibold text-[#5B6470] dark:text-[#A7B0BA]"
                      >
                        {group.name}
                      </td>
                    </tr>

                    {groupRows.map((row) => {
                      seq += 1;
                      return (
                        <tr
                          key={row.employee.id}
                          className="hover:bg-[#F4F5F7]/70 dark:hover:bg-[#23282F]/60 transition-colors"
                        >
                          <td className="border-b border-r border-[#D4DAE1] dark:border-[#3A414B] px-2 py-2 text-center font-mono tabular-nums text-[11px] text-[#5B6470] dark:text-[#A7B0BA] sticky left-0 z-10 bg-white dark:bg-[#1B1F24]">
                            {seq}
                          </td>
                          <td className="border-b border-r border-[#D4DAE1] dark:border-[#3A414B] px-2.5 py-2 font-semibold text-[11.5px] text-[#121417] dark:text-[#F3F5F7] sticky left-9 z-10 bg-white dark:bg-[#1B1F24]">
                            {row.employee.fullName}
                          </td>
                          <td className="border-b border-r border-[#D4DAE1] dark:border-[#3A414B] px-2 py-2 text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                            <div>{row.employee.position}</div>
                            {row.employee.isTrainee && (
                              <div className="text-[9.5px] font-semibold text-[#0369A1] dark:text-[#7DD3FC]">
                                Стажёр (8 ч)
                              </div>
                            )}
                          </td>

                          {row.months.map((mc, mIdx) => {
                            const hasAbs = mc.vacationDays > 0 || mc.sickDays > 0;
                            return (
                              <td
                                key={mc.monthKey}
                                onClick={() => onOpenMonth(mc.monthKey)}
                                title={
                                  mc.filled
                                    ? `${SHORT_MONTHS_RU[mIdx]} ${year}: ${mc.totalHours} ч (ночных ${mc.nightHours} ч${
                                        mc.trainingDays ? `, стажировка ${mc.trainingDays} дн.` : ''
                                      }${mc.vacationDays ? `, ОТ ${mc.vacationDays} дн.` : ''}${
                                        mc.sickDays ? `, Б ${mc.sickDays} дн.` : ''
                                      }). Нажмите, чтобы открыть месяц.`
                                    : `${SHORT_MONTHS_RU[mIdx]} ${year} не заполнен — нажмите, чтобы создать`
                                }
                                className={`border-b border-r border-[#D4DAE1] dark:border-[#3A414B] px-1.5 py-1.5 text-center font-mono tabular-nums cursor-pointer hover:bg-[#FDF8D6] dark:hover:bg-[#2E2B14] transition-colors ${
                                  mc.filled
                                    ? 'text-[#121417] dark:text-[#F3F5F7]'
                                    : 'text-[#C2C9D2] dark:text-[#3A414B]'
                                }`}
                              >
                                <div className="text-[11.5px] leading-tight">
                                  {mc.filled ? mc.totalHours : '—'}
                                </div>
                                {hasAbs && (
                                  <div className="text-[9px] leading-none mt-0.5 font-sans">
                                    {mc.vacationDays > 0 && (
                                      <span className="text-[#2E8B3C] dark:text-[#46B958]">
                                        ОТ {mc.vacationDays}
                                      </span>
                                    )}
                                    {mc.vacationDays > 0 && mc.sickDays > 0 && ' '}
                                    {mc.sickDays > 0 && (
                                      <span className="text-[#DC2626] dark:text-[#F87171]">
                                        Б {mc.sickDays}
                                      </span>
                                    )}
                                  </div>
                                )}
                              </td>
                            );
                          })}

                          <td className="border-b border-r border-[#D4DAE1] dark:border-[#3A414B] px-2 py-2 text-right font-mono tabular-nums text-[12px] font-bold text-[#121417] dark:text-[#F3F5F7] bg-[#FAFBFD] dark:bg-[#1E232A]">
                            {row.yearTotalHours}
                          </td>
                          <td className="border-b border-r border-[#D4DAE1] dark:border-[#3A414B] px-2 py-2 text-right font-mono tabular-nums text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                            {row.yearNightHours}
                          </td>
                          <td className="border-b border-r border-[#D4DAE1] dark:border-[#3A414B] px-1.5 py-2 text-center font-mono tabular-nums text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                            {row.yearVacationDays + row.yearSickDays > 0
                              ? `${row.yearVacationDays}/${row.yearSickDays}`
                              : '—'}
                          </td>
                          <td className="border-b border-r border-[#D4DAE1] dark:border-[#3A414B] px-2 py-2 text-right font-mono tabular-nums text-[11.5px] text-[#121417] dark:text-[#D5DCE4]">
                            {row.effectiveNormHours}
                          </td>
                          <td
                            className={`border-b border-[#D4DAE1] dark:border-[#3A414B] px-2.5 py-2 text-right font-mono tabular-nums text-[12px] bg-[#FAFBFD] dark:bg-[#1E232A] ${getDeviationColorClass(
                              row.deviationHours
                            )}`}
                          >
                            {formatDeviation(row.deviationHours)} ч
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

      {/* Quiet 1-line explanation */}
      <div className="text-[11.5px] text-[#5B6470] dark:text-[#A7B0BA] px-1">
        Под названием каждого месяца указана норма часов по производственному календарю. Нажмите на любой месяц, чтобы открыть его для редактирования.
      </div>
    </div>
  );
}

interface AnnualSchedulePrintFormProps {
  header: ScheduleHeaderInfo;
  groups: ScheduleGroup[];
  metrics: ComputedAnnualMetrics;
}

export function AnnualSchedulePrintForm({
  header,
  groups,
  metrics,
}: AnnualSchedulePrintFormProps) {
  const { year, annualNormHours, monthlyNorms, filledMonthsCount, rows } = metrics;
  const allFilled = filledMonthsCount === 12;
  const visibleGroups = groups.filter((group) =>
    rows.some((r) => r.employee.groupId === group.id)
  );
  let seq = 0;

  return (
    <div className="schedule-print-sheet bg-white text-black w-full">
      <div className="text-center mb-2 leading-[1.2]">
        <div className="text-[13pt] font-bold tracking-tight">
          Годовой контроль нормы рабочего времени
        </div>
        <div className="text-[11pt] font-bold">
          за {year} год (норма: {annualNormHours} ч)
        </div>
        <div className="text-[11pt] font-bold">{header.organization}</div>
      </div>

      <table className="schedule-print-table w-full border-collapse table-fixed">
        <colgroup>
          <col style={{ width: '2.4%' }} />
          <col style={{ width: '16.0%' }} />
          <col style={{ width: '13.0%' }} />
          {SHORT_MONTHS_RU.map((label) => (
            <col key={label} style={{ width: '4.2%' }} />
          ))}
          <col style={{ width: '4.7%' }} />
          <col style={{ width: '4.3%' }} />
          <col style={{ width: '4.6%' }} />
          <col style={{ width: '4.6%' }} />
        </colgroup>
        <thead>
          <tr>
            <th className="sp-th sp-thick-top sp-thick-left sp-thick-bottom text-center text-[7.5pt] font-bold">
              №
            </th>
            <th className="sp-th sp-thick-top sp-thick-bottom text-left pl-1.5 text-[7.5pt] font-bold">
              ФИО
            </th>
            <th className="sp-th sp-thick-top sp-thick-bottom text-left pl-1.5 text-[7.5pt] font-bold">
              Должность
            </th>
            {SHORT_MONTHS_RU.map((label, i) => (
              <th
                key={label}
                className="sp-th sp-thick-top sp-thick-bottom text-[7pt] font-bold text-center py-0.5"
              >
                <div>{label}</div>
                <div className="text-[6pt] font-normal">({monthlyNorms[i]})</div>
              </th>
            ))}
            <th className="sp-th sp-thick-top sp-thick-bottom sp-thick-left text-center text-[7.5pt] font-bold">
              Факт
            </th>
            <th className="sp-th sp-thick-top sp-thick-bottom text-center text-[7.5pt] font-bold">
              Ночн.
            </th>
            <th className="sp-th sp-thick-top sp-thick-bottom text-center text-[7pt] font-bold leading-tight">
              {allFilled ? 'Норма' : `Норма (${filledMonthsCount}м)`}
            </th>
            <th className="sp-th sp-thick-top sp-thick-right sp-thick-bottom text-center text-[7.5pt] font-bold">
              Баланс
            </th>
          </tr>
        </thead>
        <tbody>
          {visibleGroups.map((group, gIdx) => {
            const groupRows = rows.filter((r) => r.employee.groupId === group.id);
            const isLastGroup = gIdx === visibleGroups.length - 1;
            return (
              <Fragment key={group.id}>
                <tr>
                  <td
                    colSpan={19}
                    className="sp-td sp-thick-left sp-thick-right font-bold text-[7.5pt] pl-1.5 py-0.5"
                    style={{ backgroundColor: '#EFEFEF' }}
                  >
                    {group.name}
                  </td>
                </tr>
                {groupRows.map((row, rIdx) => {
                  seq += 1;
                  const isVeryLastRow = isLastGroup && rIdx === groupRows.length - 1;
                  const bottomCls = isVeryLastRow ? 'sp-thick-bottom' : '';
                  return (
                    <tr key={row.employee.id}>
                      <td className={`sp-td sp-thick-left ${bottomCls} text-center text-[7.5pt] py-1`}>
                        {seq}
                      </td>
                      <td className={`sp-td ${bottomCls} font-bold text-[7.5pt] pl-1.5 pr-1 py-1 leading-[1.15]`}>
                        {row.employee.fullName}
                      </td>
                      <td className={`sp-td ${bottomCls} text-[7pt] pl-1.5 pr-1 py-1 leading-[1.15]`}>
                        {row.employee.position}
                      </td>
                      {row.months.map((mc) => (
                        <td
                          key={mc.monthKey}
                          className={`sp-td ${bottomCls} text-center text-[7.5pt] py-1`}
                        >
                          {mc.filled ? mc.totalHours : '—'}
                        </td>
                      ))}
                      <td className={`sp-td sp-thick-left ${bottomCls} text-center font-bold text-[8pt] py-1`}>
                        {row.yearTotalHours}
                      </td>
                      <td className={`sp-td ${bottomCls} text-center text-[7.5pt] py-1`}>
                        {row.yearNightHours}
                      </td>
                      <td className={`sp-td ${bottomCls} text-center text-[7.5pt] py-1`}>
                        {row.effectiveNormHours}
                      </td>
                      <td
                        className={`sp-td sp-thick-right ${bottomCls} text-center font-bold text-[8pt] py-1`}
                        style={
                          Math.abs(row.deviationHours) > 40
                            ? { color: '#C00000' }
                            : undefined
                        }
                      >
                        {formatDeviation(row.deviationHours)}
                      </td>
                    </tr>
                  );
                })}
              </Fragment>
            );
          })}
        </tbody>
      </table>

      <div className="mt-5 flex items-end gap-8 text-[9.5pt] font-bold pl-1 break-inside-avoid">
        <span>{header.directorTitle}</span>
        <span className="inline-block w-44 border-b border-black translate-y-[-2px]" />
        <span>{header.directorName}</span>
      </div>
    </div>
  );
}

