import { getDayOfWeekRu, getDaysInMonth, parseMonthKey } from './defaultData';
import {
  CellTint,
  ComputedMonthMetrics,
  EmployeeTotals,
  GroupControlStats,
  MonthScheduleData,
  ScheduleEmployee,
  ScheduleGroup,
  ShiftCell,
  ShiftCellCode,
} from './types';

export function getCellDisplay(cell: ShiftCell | undefined): {
  top: string;
  bottom: string;
  dayHours: number;
  nightHours: number;
  totalHours: number;
} {
  if (!cell) {
    return { top: '', bottom: '', dayHours: 0, nightHours: 0, totalHours: 0 };
  }
  switch (cell.code) {
    case 'S24':
      return { top: '12', bottom: '4', dayHours: 12, nightHours: 4, totalHours: 16 };
    case 'D12':
      return { top: '12', bottom: '', dayHours: 12, nightHours: 0, totalHours: 12 };
    case 'D8':
      return { top: '8', bottom: '', dayHours: 8, nightHours: 0, totalHours: 8 };
    case 'N4':
      return { top: '', bottom: '4', dayHours: 0, nightHours: 4, totalHours: 4 };
    case 'H8':
      return { top: '', bottom: '8', dayHours: 0, nightHours: 8, totalHours: 8 };
    case 'V':
      return { top: 'В', bottom: '', dayHours: 0, nightHours: 0, totalHours: 0 };
    case 'OT':
      return { top: 'ОТ', bottom: '', dayHours: 0, nightHours: 0, totalHours: 0 };
    case 'B':
      return { top: 'Б', bottom: '', dayHours: 0, nightHours: 0, totalHours: 0 };
    case 'EMPTY':
    default:
      return { top: '', bottom: '', dayHours: 0, nightHours: 0, totalHours: 0 };
  }
}

export function isAbsenceCode(code: ShiftCellCode): boolean {
  return code === 'OT' || code === 'B';
}

export function isTrainingCode(code: ShiftCellCode): boolean {
  return code === 'D8';
}

export function isMainShiftCode(code: ShiftCellCode | undefined): boolean {
  return code === 'S24' || code === 'D12' || code === 'N4' || code === 'H8';
}

function isProtectedNonShiftCode(code: ShiftCellCode): boolean {
  return code === 'OT' || code === 'B' || code === 'D8';
}

export function ensureEmployeeRows(
  monthData: MonthScheduleData,
  employees: ScheduleEmployee[]
): Record<string, ShiftCell[]> {
  const { year, monthIndex0 } = parseMonthKey(monthData.monthKey);
  const days = getDaysInMonth(year, monthIndex0);
  const out: Record<string, ShiftCell[]> = {};
  for (const emp of employees) {
    const existing = monthData.cells[emp.id] ?? [];
    const row: ShiftCell[] = [];
    for (let i = 0; i < days; i++) {
      row.push(existing[i] ? { ...existing[i] } : { code: 'V' });
    }
    out[emp.id] = row;
  }
  return out;
}

export function computeMonthMetrics(
  monthData: MonthScheduleData,
  groups: ScheduleGroup[],
  employees: ScheduleEmployee[]
): ComputedMonthMetrics {
  const { year, monthIndex0 } = parseMonthKey(monthData.monthKey);
  const daysInMonth = getDaysInMonth(year, monthIndex0);
  const weekendDays: boolean[] = Array.from(
    { length: daysInMonth },
    (_, i) => getDayOfWeekRu(year, monthIndex0, i + 1).isWeekend
  );

  const employeeTotals: Record<string, EmployeeTotals> = {};
  for (const emp of employees) {
    const row = monthData.cells[emp.id] ?? [];
    let dayHours = 0;
    let nightHours = 0;
    let vacationDays = 0;
    let sickDays = 0;
    let trainingDays = 0;
    for (let d = 0; d < daysInMonth; d++) {
      const c = row[d];
      const disp = getCellDisplay(c);
      dayHours += disp.dayHours;
      nightHours += disp.nightHours;
      if (c?.code === 'OT') vacationDays++;
      if (c?.code === 'B') sickDays++;
      if (c?.code === 'D8') trainingDays++;
    }
    employeeTotals[emp.id] = {
      dayHours,
      nightHours,
      totalHours: dayHours + nightHours,
      vacationDays,
      sickDays,
      trainingDays,
    };
  }

  const groupControls: Record<string, GroupControlStats> = {};
  let totalDeviationDays = 0;
  let totalTrainingHours = 0;

  for (const group of groups) {
    const members = employees.filter((e) => e.groupId === group.id);
    const mainMembers = members.filter((e) => !e.isTrainee);
    const dailyTotals = Array.from({ length: daysInMonth }, () => 0);
    const trainingDailyTotals = Array.from({ length: daysInMonth }, () => 0);
    let groupTrainingHours = 0;

    for (const emp of members) {
      const row = monthData.cells[emp.id] ?? [];
      for (let d = 0; d < daysInMonth; d++) {
        const cell = row[d];
        if (cell?.code === 'D8') {
          // Additive 8h daytime internship: tracked separately so it never distorts 24h main coverage
          trainingDailyTotals[d] += 8;
          groupTrainingHours += 8;
        } else {
          dailyTotals[d] += getCellDisplay(cell).totalHours;
        }
      }
    }

    const deviationDays: number[] = [];
    for (let d = 0; d < daysInMonth; d++) {
      if (mainMembers.length > 0 && dailyTotals[d] !== 24) {
        deviationDays.push(d + 1);
      }
    }
    totalDeviationDays += deviationDays.length;
    totalTrainingHours += groupTrainingHours;
    groupControls[group.id] = {
      groupId: group.id,
      dailyTotals,
      trainingDailyTotals,
      totalTrainingHours: groupTrainingHours,
      deviationDays,
    };
  }

  return {
    daysInMonth,
    weekendDays,
    employeeTotals,
    groupControls,
    totalDeviationDays,
    totalTrainingHours,
  };
}

interface PreviousDayContext {
  lastCodeByEmp: Record<string, ShiftCellCode>;
  /** Negative day index (-1, -2, -3...) representing how recently they worked before Day 1 */
  lastWorkDayByEmp: Record<string, number>;
}

function buildPreviousMonthContext(
  employees: ScheduleEmployee[],
  group: ScheduleGroup,
  prevMonth: MonthScheduleData | null
): PreviousDayContext {
  const lastCodeByEmp: Record<string, ShiftCellCode> = {};
  const lastWorkDayByEmp: Record<string, number> = {};

  if (prevMonth) {
    const { year, monthIndex0 } = parseMonthKey(prevMonth.monthKey);
    const prevDays = getDaysInMonth(year, monthIndex0);
    for (const emp of employees) {
      const row = prevMonth.cells[emp.id];
      if (!row || row.length === 0) {
        lastCodeByEmp[emp.id] = 'V';
        lastWorkDayByEmp[emp.id] = -10;
        continue;
      }
      const lastCell = row[Math.min(prevDays - 1, row.length - 1)];
      lastCodeByEmp[emp.id] = lastCell?.code ?? 'V';

      let lastWork = -10;
      for (let i = Math.min(prevDays - 1, row.length - 1); i >= 0; i--) {
        const c = row[i]?.code;
        if (c === 'S24' || c === 'D12' || c === 'N4' || c === 'H8') {
          lastWork = i - prevDays; // -1 for last day of prev month, -2 for day before, etc.
          break;
        }
      }
      lastWorkDayByEmp[emp.id] = lastWork;
    }
    return { lastCodeByEmp, lastWorkDayByEmp };
  }

  // No previous month: derive clean staggered initial state from defaultDay1Role or employee order
  employees.forEach((emp, idx) => {
    if (group.pattern === '24h') {
      if (emp.defaultDay1Role === 'H8' || (!emp.defaultDay1Role && idx === 0)) {
        lastCodeByEmp[emp.id] = 'S24';
        lastWorkDayByEmp[emp.id] = -1;
      } else if (emp.defaultDay1Role === 'S24' || (!emp.defaultDay1Role && idx === employees.length - 1)) {
        lastCodeByEmp[emp.id] = 'V';
        lastWorkDayByEmp[emp.id] = -4;
      } else {
        lastCodeByEmp[emp.id] = 'V';
        lastWorkDayByEmp[emp.id] = -2 - (idx % 2);
      }
    } else {
      const role = emp.defaultDay1Role;
      if (role === 'H8' || (!role && idx === 3)) {
        lastCodeByEmp[emp.id] = 'N4';
        lastWorkDayByEmp[emp.id] = -1;
      } else if (role === 'N4' || (!role && idx === 1)) {
        lastCodeByEmp[emp.id] = 'D12';
        lastWorkDayByEmp[emp.id] = -1;
      } else if (role === 'D12' || (!role && idx === 0)) {
        lastCodeByEmp[emp.id] = 'V';
        lastWorkDayByEmp[emp.id] = -3;
      } else {
        lastCodeByEmp[emp.id] = 'H8';
        lastWorkDayByEmp[emp.id] = -1;
      }
    }
  });

  return { lastCodeByEmp, lastWorkDayByEmp };
}

/**
 * Recalculates a single group from `fromDay0` (0-based) to the end of the month,
 * strictly preserving:
 * - all days strictly before `fromDay0`
 * - all pinned cells on days >= `fromDay0` (including OT, B, or pinned manual shifts)
 * while automatically rebalancing the remaining employees so every day hits 24h coverage.
 */
export function recalculateGroupFromDay(
  cells: Record<string, ShiftCell[]>,
  group: ScheduleGroup,
  allEmployees: ScheduleEmployee[],
  daysInMonth: number,
  fromDay0: number,
  prevMonth: MonthScheduleData | null,
  options?: { keepNonAbsencePins?: boolean }
): Record<string, ShiftCell[]> {
  const allGroupMembers = allEmployees.filter((e) => e.groupId === group.id);
  if (allGroupMembers.length === 0) return cells;

  const keepNonAbsencePins = options?.keepNonAbsencePins ?? true;
  const nextCells: Record<string, ShiftCell[]> = {};
  for (const [k, v] of Object.entries(cells)) {
    nextCells[k] = v.map((c) => ({ ...c }));
  }
  for (const emp of allGroupMembers) {
    if (!nextCells[emp.id] || nextCells[emp.id].length !== daysInMonth) {
      nextCells[emp.id] = Array.from({ length: daysInMonth }, (_, i) =>
        cells[emp.id]?.[i] ? { ...cells[emp.id][i] } : { code: 'V' }
      );
    }
  }

  // Trainees are never auto-assigned to 24h/12h main shifts — their cells stay untouched
  const members = allGroupMembers.filter((e) => !e.isTrainee);
  if (members.length === 0) return nextCells;

  // Record pinned cells for days >= fromDay0
  const pinnedMap: Record<string, Record<number, ShiftCell>> = {};
  for (const emp of members) {
    pinnedMap[emp.id] = {};
    for (let d = Math.max(0, fromDay0); d < daysInMonth; d++) {
      const c = nextCells[emp.id][d];
      if (!c) continue;
      if (isProtectedNonShiftCode(c.code)) {
        pinnedMap[emp.id][d] = { ...c, pinned: true };
      } else if (keepNonAbsencePins && c.pinned) {
        pinnedMap[emp.id][d] = { ...c };
      }
    }
  }

  // Build historical state up to fromDay0 - 1
  const prevCtx = buildPreviousMonthContext(members, group, prevMonth);
  const lastWorkDay: Record<string, number> = { ...prevCtx.lastWorkDayByEmp };
  const hoursSoFar: Record<string, number> = {};
  for (const emp of members) {
    hoursSoFar[emp.id] = 0;
  }

  const startDay = Math.max(0, fromDay0);
  for (let d = 0; d < startDay; d++) {
    for (const emp of members) {
      const c = nextCells[emp.id][d];
      const disp = getCellDisplay(c);
      hoursSoFar[emp.id] += disp.totalHours;
      if (c && isMainShiftCode(c.code)) {
        lastWorkDay[emp.id] = d;
      }
    }
  }

  const isAbsentOn = (empId: string, d: number): boolean => {
    if (d < 0 || d >= daysInMonth) return false;
    const pinned = pinnedMap[empId]?.[d];
    if (pinned && isProtectedNonShiftCode(pinned.code)) return true;
    const existing = nextCells[empId]?.[d];
    return existing ? isProtectedNonShiftCode(existing.code) : false;
  };

  const getPrevDayCode = (empId: string, d: number): ShiftCellCode => {
    if (d === 0) return prevCtx.lastCodeByEmp[empId] ?? 'V';
    return nextCells[empId][d - 1]?.code ?? 'V';
  };

  // Solve day-by-day from startDay .. daysInMonth - 1
  for (let d = startDay; d < daysInMonth; d++) {
    // Preserve optional red highlight marks on non-absent cells if user set tint
    const prevTint: Record<string, CellTint> = {};
    for (const emp of members) {
      const old = nextCells[emp.id][d];
      prevTint[emp.id] = old?.tint && !isProtectedNonShiftCode(old.code) ? old.tint : null;
      // Default to V before assigning
      nextCells[emp.id][d] = { code: 'V', tint: prevTint[emp.id] };
    }

    // Apply absence and D8 training pins first
    for (const emp of members) {
      const pin = pinnedMap[emp.id][d];
      if (pin && isProtectedNonShiftCode(pin.code)) {
        nextCells[emp.id][d] = { ...pin };
      }
    }

    if (group.pattern === '24h') {
      // 1. Handover H8 MUST follow anyone who started S24 yesterday (or pinned H8 on day 0)
      const hasH8 = new Set<string>();
      for (const emp of members) {
        if (getPrevDayCode(emp.id, d) === 'S24') {
          nextCells[emp.id][d] = { code: 'H8', tint: prevTint[emp.id] };
          hasH8.add(emp.id);
          continue;
        }
        if (isProtectedNonShiftCode(nextCells[emp.id][d].code)) continue;
        const pin = pinnedMap[emp.id][d];
        if (pin?.code === 'H8') {
          nextCells[emp.id][d] = { ...pin };
          hasH8.add(emp.id);
        }
      }

      // 2. Who starts S24 today?
      let chosenS24: ScheduleEmployee | null = null;
      for (const emp of members) {
        if (hasH8.has(emp.id)) continue;
        const pin = pinnedMap[emp.id][d];
        if (pin?.code === 'S24' && !isAbsentOn(emp.id, d + 1)) {
          chosenS24 = emp;
          break;
        }
      }

      if (!chosenS24) {
        const candidates = members.filter((emp) => {
          if (isProtectedNonShiftCode(nextCells[emp.id][d].code)) return false;
          if (hasH8.has(emp.id)) return false;
          const pin = pinnedMap[emp.id][d];
          if (pin && pin.code !== 'S24') return false; // pinned to V or H8
          if (isAbsentOn(emp.id, d + 1)) return false; // NEVER spill H8 into tomorrow's OT/B/D8
          const nextPin = pinnedMap[emp.id][d + 1];
          if (nextPin && (nextPin.code === 'S24' || nextPin.code === 'V')) return false;
          return true;
        });

        // Fallback still strictly forbids starting S24 right before tomorrow's OT/B/D8
        const pool =
          candidates.length > 0
            ? candidates
            : members.filter((emp) => {
                if (isProtectedNonShiftCode(nextCells[emp.id][d].code)) return false;
                if (hasH8.has(emp.id)) return false;
                if (isAbsentOn(emp.id, d + 1)) return false;
                const pin = pinnedMap[emp.id][d];
                if (pin && pin.code !== 'S24') return false;
                return true;
              });

        pool.sort((a, b) => {
          // Longest rest since last shift first
          const diffRest = (lastWorkDay[a.id] ?? -10) - (lastWorkDay[b.id] ?? -10);
          if (diffRest !== 0) return diffRest;
          // Fewest hours so far
          const diffHrs = (hoursSoFar[a.id] ?? 0) - (hoursSoFar[b.id] ?? 0);
          if (diffHrs !== 0) return diffHrs;
          return members.indexOf(a) - members.indexOf(b);
        });

        chosenS24 = pool[0] ?? null;
      }

      if (chosenS24) {
        const pin = pinnedMap[chosenS24.id][d];
        nextCells[chosenS24.id][d] = {
          code: 'S24',
          pinned: pin?.code === 'S24' ? true : undefined,
          tint: pin?.tint ?? prevTint[chosenS24.id],
        };
      }

      // Preserve any pinned V cells
      for (const emp of members) {
        const pin = pinnedMap[emp.id][d];
        if (pin?.code === 'V' && nextCells[emp.id][d].code === 'V') {
          nextCells[emp.id][d] = { ...pin };
        }
      }
    } else {
      // 12h pattern: Day (D12) -> Night (N4) -> Handover (H8) -> Off (V)
      // 1. Handover H8 MUST follow anyone who started N4 yesterday
      const hasH8 = new Set<string>();
      for (const emp of members) {
        if (getPrevDayCode(emp.id, d) === 'N4') {
          nextCells[emp.id][d] = { code: 'H8', tint: prevTint[emp.id] };
          hasH8.add(emp.id);
          continue;
        }
        if (isProtectedNonShiftCode(nextCells[emp.id][d].code)) continue;
        const pin = pinnedMap[emp.id][d];
        if (pin?.code === 'H8') {
          nextCells[emp.id][d] = { ...pin };
          hasH8.add(emp.id);
        }
      }

      // 2. Assign Night shift (N4)
      let chosenN4: ScheduleEmployee | null = null;
      for (const emp of members) {
        if (hasH8.has(emp.id)) continue;
        if (pinnedMap[emp.id][d]?.code === 'N4' && !isAbsentOn(emp.id, d + 1)) {
          chosenN4 = emp;
          break;
        }
      }

      if (!chosenN4) {
        const isEligibleForN4 = (emp: ScheduleEmployee, strictNextDay: boolean): boolean => {
          if (isProtectedNonShiftCode(nextCells[emp.id][d].code)) return false;
          if (hasH8.has(emp.id)) return false;
          if (isAbsentOn(emp.id, d + 1)) return false; // NEVER allow 4 without 8 next day
          const pin = pinnedMap[emp.id][d];
          if (pin && pin.code !== 'N4') return false;
          if (strictNextDay) {
            const nextPin = pinnedMap[emp.id][d + 1];
            if (nextPin && (nextPin.code === 'D12' || nextPin.code === 'N4' || nextPin.code === 'V')) {
              return false;
            }
          }
          return true;
        };

        // Strongest rule: whoever worked D12 yesterday takes N4 today
        const yesterdayDayWorker = members.find(
          (emp) => getPrevDayCode(emp.id, d) === 'D12' && isEligibleForN4(emp, true)
        );
        if (yesterdayDayWorker) {
          chosenN4 = yesterdayDayWorker;
        } else {
          let pool = members.filter((emp) => isEligibleForN4(emp, true));
          if (pool.length === 0) {
            pool = members.filter((emp) => isEligibleForN4(emp, false));
          }
          // Avoid picking someone who is pinned to D12 today
          pool.sort((a, b) => {
            const aWasD12 = getPrevDayCode(a.id, d) === 'D12' ? 0 : 1;
            const bWasD12 = getPrevDayCode(b.id, d) === 'D12' ? 0 : 1;
            if (aWasD12 !== bWasD12) return aWasD12 - bWasD12;
            const diffRest = (lastWorkDay[a.id] ?? -10) - (lastWorkDay[b.id] ?? -10);
            if (diffRest !== 0) return diffRest;
            const diffHrs = (hoursSoFar[a.id] ?? 0) - (hoursSoFar[b.id] ?? 0);
            if (diffHrs !== 0) return diffHrs;
            return members.indexOf(a) - members.indexOf(b);
          });
          chosenN4 = pool[0] ?? null;
        }
      }

      if (chosenN4) {
        const pin = pinnedMap[chosenN4.id][d];
        nextCells[chosenN4.id][d] = {
          code: 'N4',
          pinned: pin?.code === 'N4' ? true : undefined,
          tint: pin?.tint ?? prevTint[chosenN4.id],
        };
      }

      // 3. Assign Day shift (D12)
      let chosenD12: ScheduleEmployee | null = null;
      for (const emp of members) {
        if (hasH8.has(emp.id)) continue;
        if (chosenN4 && emp.id === chosenN4.id) continue;
        if (pinnedMap[emp.id][d]?.code === 'D12') {
          chosenD12 = emp;
          break;
        }
      }

      if (!chosenD12) {
        const candidates = members.filter((emp) => {
          if (isProtectedNonShiftCode(nextCells[emp.id][d].code)) return false;
          if (hasH8.has(emp.id)) return false;
          if (chosenN4 && emp.id === chosenN4.id) return false;
          const pin = pinnedMap[emp.id][d];
          if (pin && pin.code !== 'D12') return false;
          return true;
        });

        candidates.sort((a, b) => {
          // Prefer someone who did NOT just come off H8 yesterday when someone with V/OT is rested
          const aRest = d - (lastWorkDay[a.id] ?? -10);
          const bRest = d - (lastWorkDay[b.id] ?? -10);
          if (aRest !== bRest) return bRest - aRest; // larger rest first!

          // Prefer someone who isn't absent tomorrow so D12 -> N4 chain stays intact
          const aTomorrowFree = isAbsentOn(a.id, d + 1) ? 1 : 0;
          const bTomorrowFree = isAbsentOn(b.id, d + 1) ? 1 : 0;
          if (aTomorrowFree !== bTomorrowFree) return aTomorrowFree - bTomorrowFree;

          const diffHrs = (hoursSoFar[a.id] ?? 0) - (hoursSoFar[b.id] ?? 0);
          if (diffHrs !== 0) return diffHrs;
          return members.indexOf(a) - members.indexOf(b);
        });

        chosenD12 = candidates[0] ?? null;
      }

      if (chosenD12) {
        const pin = pinnedMap[chosenD12.id][d];
        nextCells[chosenD12.id][d] = {
          code: 'D12',
          pinned: pin?.code === 'D12' ? true : undefined,
          tint: pin?.tint ?? prevTint[chosenD12.id],
        };
      }

      // Preserve any pinned V cells
      for (const emp of members) {
        const pin = pinnedMap[emp.id][d];
        if (pin?.code === 'V' && nextCells[emp.id][d].code === 'V') {
          nextCells[emp.id][d] = { ...pin };
        }
      }
    }

    // Update running stats after day d
    for (const emp of members) {
      const c = nextCells[emp.id][d];
      const disp = getCellDisplay(c);
      hoursSoFar[emp.id] += disp.totalHours;
      if (c.code === 'S24' || c.code === 'D12' || c.code === 'N4' || c.code === 'H8') {
        lastWorkDay[emp.id] = d;
      }
    }
  }

  return nextCells;
}

/**
 * Full auto-fill for all groups in a month.
 * If `preserveAbsences` is true, existing OT / B marks are kept and shifts rebalance around them.
 */
export function autoFillMonth(
  monthKey: string,
  groups: ScheduleGroup[],
  employees: ScheduleEmployee[],
  existingMonth: MonthScheduleData | null,
  prevMonth: MonthScheduleData | null,
  preserveAbsences = true
): MonthScheduleData {
  const { year, monthIndex0 } = parseMonthKey(monthKey);
  const daysInMonth = getDaysInMonth(year, monthIndex0);

  let cells: Record<string, ShiftCell[]> = {};
  for (const emp of employees) {
    const oldRow = existingMonth?.cells[emp.id] ?? [];
    cells[emp.id] = Array.from({ length: daysInMonth }, (_, i) => {
      const c = oldRow[i];
      if (preserveAbsences && c && isProtectedNonShiftCode(c.code)) {
        return { ...c, pinned: true };
      }
      return { code: 'V' };
    });
  }

  for (const group of groups) {
    cells = recalculateGroupFromDay(cells, group, employees, daysInMonth, 0, prevMonth, {
      keepNonAbsencePins: false,
    });
  }

  return {
    monthKey,
    cells,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Applies a manual edit (single day or range for OT/B) and, when `autoRecalculate` is true,
 * automatically cascades and rebalances the edited employee's group from the affected day forward.
 */
export function applyManualEdit(params: {
  monthData: MonthScheduleData;
  groups: ScheduleGroup[];
  employees: ScheduleEmployee[];
  employeeId: string;
  startDay0: number;
  endDay0: number;
  code: ShiftCellCode | 'UNPIN';
  tint?: CellTint;
  weekdaysOnly?: boolean;
  autoRecalculate: boolean;
  prevMonth: MonthScheduleData | null;
}): MonthScheduleData {
  const {
    monthData,
    groups,
    employees,
    employeeId,
    startDay0,
    endDay0,
    code,
    tint,
    weekdaysOnly,
    autoRecalculate,
    prevMonth,
  } = params;

  const { year, monthIndex0 } = parseMonthKey(monthData.monthKey);
  const daysInMonth = getDaysInMonth(year, monthIndex0);
  const emp = employees.find((e) => e.id === employeeId);
  if (!emp) return monthData;
  const group = groups.find((g) => g.id === emp.groupId);
  if (!group) return monthData;

  const from = Math.max(0, Math.min(startDay0, endDay0));
  const to = Math.min(daysInMonth - 1, Math.max(startDay0, endDay0));

  let cells = ensureEmployeeRows(monthData, employees);
  const groupMembers = employees.filter((e) => e.groupId === group.id);

  if (code === 'UNPIN') {
    let unpinStart = from;
    let onlyTrainingOrTrainee = true;
    for (let d = from; d <= to; d++) {
      const prevCode = cells[employeeId][d]?.code;
      if (!emp.isTrainee && prevCode !== 'D8') {
        onlyTrainingOrTrainee = false;
      }
      const prevWasFour = prevCode === 'S24' || prevCode === 'N4';
      cells[employeeId][d] = { code: 'V', pinned: false, tint: null };
      if (!autoRecalculate) {
        if (
          d > 0 &&
          (cells[employeeId][d - 1]?.code === 'S24' ||
            cells[employeeId][d - 1]?.code === 'N4')
        ) {
          cells[employeeId][d - 1] = { code: 'V', pinned: false, tint: null };
        }
        if (prevWasFour && d + 1 < daysInMonth && cells[employeeId][d + 1]?.code === 'H8') {
          cells[employeeId][d + 1] = { code: 'V', pinned: false, tint: null };
        }
      } else if (
        d > 0 &&
        (cells[employeeId][d - 1]?.code === 'S24' || cells[employeeId][d - 1]?.code === 'N4')
      ) {
        unpinStart = Math.min(unpinStart, d - 1);
        onlyTrainingOrTrainee = false;
      }
    }
    if (autoRecalculate && !onlyTrainingOrTrainee) {
      cells = recalculateGroupFromDay(cells, group, employees, daysInMonth, unpinStart, prevMonth, {
        keepNonAbsencePins: true,
      });
    }
    for (const peer of groupMembers) {
      const row = cells[peer.id];
      if (!row) continue;
      for (let d = 0; d < daysInMonth - 1; d++) {
        if (row[d]?.code === 'S24' || row[d]?.code === 'N4') {
          if (row[d + 1]?.code !== 'H8') {
            if (row[d + 1] && isProtectedNonShiftCode(row[d + 1].code)) {
              row[d] = { code: 'V', pinned: false, tint: null };
            } else {
              row[d + 1] = { code: 'H8', pinned: false, tint: null };
            }
          }
        }
      }
    }
    return { ...monthData, cells, updatedAt: new Date().toISOString() };
  }

  let recalcStart = from;
  let affectedMainShift = isMainShiftCode(code);
  let replacedOnlyTrainingOrOff = true;

  for (let d = from; d <= to; d++) {
    // When applying multi-day D8 range with weekdaysOnly, skip Saturday & Sunday
    if (weekdaysOnly && from < to && getDayOfWeekRu(year, monthIndex0, d + 1).isWeekend) {
      continue;
    }

    const existingCell = cells[employeeId][d];
    const existingCode = existingCell?.code ?? 'V';
    if (isMainShiftCode(existingCode)) {
      affectedMainShift = true;
      replacedOnlyTrainingOrOff = false;
    } else if (existingCode !== 'D8' && existingCode !== 'V' && existingCode !== 'EMPTY') {
      replacedOnlyTrainingOrOff = false;
    }

    const resolvedTint: CellTint =
      tint !== undefined
        ? tint
        : code === 'OT'
          ? 'green'
          : code === 'B'
            ? 'red'
            : existingCell?.tint && !isAbsenceCode(existingCode)
              ? existingCell.tint ?? null
              : null;

    const prevWasFour = existingCode === 'S24' || existingCode === 'N4';

    // Clear conflicting same-role pins from other colleagues on day d so manual override wins cleanly
    if (autoRecalculate && isMainShiftCode(code)) {
      for (const peer of groupMembers) {
        if (peer.id === employeeId) continue;
        if (cells[peer.id][d]?.code === code && cells[peer.id][d]?.pinned) {
          cells[peer.id][d] = { code: 'V', pinned: false, tint: null };
        }
      }
    }

    // HARD INVARIANT: Whenever day d is set to ANYTHING other than H8,
    // day d-1 CANNOT remain S24 or N4 (otherwise 4 would be left without 8!).
    if (code !== 'H8' && d > 0) {
      const prevDayCode = cells[employeeId][d - 1]?.code;
      if (prevDayCode === 'S24' || prevDayCode === 'N4') {
        cells[employeeId][d - 1] = { code: 'V', pinned: false, tint: null };
        recalcStart = Math.min(recalcStart, d - 1);
        affectedMainShift = true;
        replacedOnlyTrainingOrOff = false;
      }
    }

    cells[employeeId][d] = {
      code,
      pinned: true,
      tint: resolvedTint,
    };

    // HARD INVARIANT: Whenever day d is set to S24 or N4 (a shift ending with "4"),
    // day d+1 MUST ALWAYS be H8 ("8") — in BOTH auto-recalculate and manual modes!
    if ((code === 'S24' || code === 'N4') && d + 1 < daysInMonth) {
      const nextExisting = cells[employeeId][d + 1];
      // If day d+1 itself had started S24/N4, clean up its orphaned H8 on d+2 in manual mode
      if (
        !autoRecalculate &&
        (nextExisting?.code === 'S24' || nextExisting?.code === 'N4') &&
        d + 2 < daysInMonth &&
        cells[employeeId][d + 2]?.code === 'H8'
      ) {
        cells[employeeId][d + 2] = { code: 'V', pinned: false, tint: null };
      }
      cells[employeeId][d + 1] = {
        code: 'H8',
        pinned: false,
        tint: nextExisting?.tint && !isAbsenceCode(nextExisting.code) ? nextExisting.tint : null,
      };
    } else if (!autoRecalculate && prevWasFour && d + 1 < daysInMonth) {
      // Removed S24/N4 on day d in manual mode -> clear its paired H8 on day d+1
      if (cells[employeeId][d + 1]?.code === 'H8') {
        cells[employeeId][d + 1] = { code: 'V', pinned: false, tint: null };
      }
    }
  }

  // Putting additive D8 internship shifts (or clearing D8 -> V, or editing a trainee without touching main shifts)
  // MUST NEVER disturb the main shift schedule!
  const shouldSkipRecalc =
    (code === 'D8' && !affectedMainShift) ||
    (code === 'V' && replacedOnlyTrainingOrOff && !affectedMainShift) ||
    (Boolean(emp.isTrainee) && !affectedMainShift);

  if (autoRecalculate && !shouldSkipRecalc) {
    cells = recalculateGroupFromDay(cells, group, employees, daysInMonth, recalcStart, prevMonth, {
      keepNonAbsencePins: true,
    });
  }

  // Final safety pass: guarantee no employee in the group ever has 4 (S24/N4) without 8 (H8) on d+1
  for (const peer of groupMembers) {
    const row = cells[peer.id];
    if (!row) continue;
    for (let d = 0; d < daysInMonth - 1; d++) {
      if (row[d]?.code === 'S24' || row[d]?.code === 'N4') {
        if (row[d + 1]?.code !== 'H8') {
          if (row[d + 1] && isProtectedNonShiftCode(row[d + 1].code)) {
            row[d] = { code: 'V', pinned: false, tint: null };
          } else {
            row[d + 1] = { code: 'H8', pinned: false, tint: null };
          }
        }
      }
    }
  }

  return {
    ...monthData,
    cells,
    updatedAt: new Date().toISOString(),
  };
}

export function cloneCellsMap(
  cells: Record<string, ShiftCell[]>
): Record<string, ShiftCell[]> {
  const copy: Record<string, ShiftCell[]> = {};
  for (const [k, row] of Object.entries(cells)) {
    copy[k] = row.map((c) => ({ ...c }));
  }
  return copy;
}

export function formatShiftCodeShort(code: ShiftCellCode | undefined): string {
  switch (code) {
    case 'S24':
      return '12/4';
    case 'D12':
      return '12';
    case 'D8':
      return '8 (ст.)';
    case 'N4':
      return '4';
    case 'H8':
      return '8';
    case 'V':
      return 'В';
    case 'OT':
      return 'ОТ';
    case 'B':
      return 'Б';
    default:
      return '—';
  }
}

export function areCellsEqual(
  a: Record<string, ShiftCell[]>,
  b: Record<string, ShiftCell[]>,
  employees: ScheduleEmployee[],
  daysInMonth: number
): boolean {
  for (const emp of employees) {
    const rowA = a[emp.id] ?? [];
    const rowB = b[emp.id] ?? [];
    for (let d = 0; d < daysInMonth; d++) {
      if ((rowA[d]?.code ?? 'V') !== (rowB[d]?.code ?? 'V')) {
        return false;
      }
    }
  }
  return true;
}

export function diffMonthSchedules(
  monthKey: string,
  beforeCells: Record<string, ShiftCell[]>,
  afterCells: Record<string, ShiftCell[]>,
  employees: ScheduleEmployee[]
): import('./types').VersionDiffSummary {
  const { year, monthIndex0 } = parseMonthKey(monthKey);
  const daysInMonth = getDaysInMonth(year, monthIndex0);
  const changes: import('./types').VersionCellChange[] = [];
  const hourDeltas: import('./types').VersionEmployeeHourDelta[] = [];

  for (const emp of employees) {
    const rowBefore = beforeCells[emp.id] ?? [];
    const rowAfter = afterCells[emp.id] ?? [];
    const shortName = emp.fullName.split(/\s+/).slice(0, 2).join(' ');
    let beforeH = 0;
    let afterH = 0;

    for (let d = 0; d < daysInMonth; d++) {
      const cB = rowBefore[d];
      const cA = rowAfter[d];
      beforeH += getCellDisplay(cB).totalHours;
      afterH += getCellDisplay(cA).totalHours;
      const codeB = cB?.code ?? 'V';
      const codeA = cA?.code ?? 'V';
      if (codeB !== codeA) {
        changes.push({
          employeeId: emp.id,
          employeeName: shortName,
          day1: d + 1,
          beforeLabel: formatShiftCodeShort(codeB),
          afterLabel: formatShiftCodeShort(codeA),
        });
      }
    }

    if (beforeH !== afterH) {
      hourDeltas.push({
        employeeId: emp.id,
        employeeName: shortName,
        beforeHours: beforeH,
        afterHours: afterH,
        deltaHours: afterH - beforeH,
      });
    }
  }

  return {
    changedCellsCount: changes.length,
    changes,
    hourDeltas,
  };
}

/**
 * Exact Russian 40-hour workweek production calendar monthly norms for known years,
 * with automatic weekday-minus-holidays computation for any other year.
 */
const OFFICIAL_RU_MONTHLY_NORMS_40H: Record<number, number[]> = {
  2025: [136, 160, 167, 175, 144, 151, 184, 168, 176, 184, 151, 176], // 1972h
  2026: [120, 152, 168, 175, 151, 167, 184, 168, 176, 176, 159, 176], // 1972h
  2027: [120, 151, 176, 176, 152, 167, 176, 176, 176, 168, 167, 183], // 1988h (approx)
};

function isRuPublicHoliday(monthIndex0: number, day1: number): boolean {
  if (monthIndex0 === 0 && day1 >= 1 && day1 <= 8) return true; // Jan 1-8
  if (monthIndex0 === 1 && day1 === 23) return true; // Feb 23
  if (monthIndex0 === 2 && day1 === 8) return true; // Mar 8
  if (monthIndex0 === 4 && (day1 === 1 || day1 === 9)) return true; // May 1, 9
  if (monthIndex0 === 5 && day1 === 12) return true; // Jun 12
  if (monthIndex0 === 10 && day1 === 4) return true; // Nov 4
  return false;
}

export function getDefaultMonthlyNorms(year: number): number[] {
  if (OFFICIAL_RU_MONTHLY_NORMS_40H[year]) {
    return [...OFFICIAL_RU_MONTHLY_NORMS_40H[year]];
  }
  const norms: number[] = [];
  for (let m = 0; m < 12; m++) {
    const days = getDaysInMonth(year, m);
    let hours = 0;
    for (let d = 1; d <= days; d++) {
      const { isWeekend } = getDayOfWeekRu(year, m, d);
      if (!isWeekend && !isRuPublicHoliday(m, d)) {
        hours += 8;
      }
    }
    norms.push(hours);
  }
  return norms;
}

export function getEffectiveMonthlyNorms(
  year: number,
  customAnnualNorm?: number
): { annualNormHours: number; monthlyNorms: number[] } {
  const baseMonthly = getDefaultMonthlyNorms(year);
  const baseSum = baseMonthly.reduce((a, b) => a + b, 0);

  if (
    typeof customAnnualNorm !== 'number' ||
    !Number.isFinite(customAnnualNorm) ||
    customAnnualNorm <= 0 ||
    Math.round(customAnnualNorm) === baseSum
  ) {
    return { annualNormHours: baseSum, monthlyNorms: baseMonthly };
  }

  const target = Math.round(customAnnualNorm);
  const scaled = baseMonthly.map((h) => Math.round((h / baseSum) * target));
  const diff = target - scaled.reduce((a, b) => a + b, 0);
  if (diff !== 0) {
    scaled[11] = Math.max(0, scaled[11] + diff);
  }
  return { annualNormHours: target, monthlyNorms: scaled };
}

export function computeAnnualMetrics(
  year: number,
  doc: import('./types').ShiftScheduleDocument
): import('./types').ComputedAnnualMetrics {
  const customNorm = doc.annualNormByYear?.[String(year)];
  const { annualNormHours, monthlyNorms } = getEffectiveMonthlyNorms(year, customNorm);
  const adjustForAbsence = doc.adjustNormForAbsence ?? true;

  const filledMonthsFlags = Array.from({ length: 12 }, (_, m) => {
    const mk = `${year}-${String(m + 1).padStart(2, '0')}`;
    return Boolean(doc.months[mk]);
  });
  const filledMonthsCount = filledMonthsFlags.filter(Boolean).length;
  const filledMonthsBaseNorm = filledMonthsFlags.reduce(
    (sum, filled, idx) => (filled ? sum + monthlyNorms[idx] : sum),
    0
  );

  const rows: import('./types').AnnualEmployeeSummary[] = doc.employees.map((emp) => {
    const months: import('./types').AnnualMonthCell[] = [];
    let yearTotalHours = 0;
    let yearNightHours = 0;
    let yearVacationDays = 0;
    let yearSickDays = 0;
    let yearTrainingDays = 0;
    let totalAbsenceWeekdayHours = 0;
    let empFilledCount = 0;

    for (let m = 0; m < 12; m++) {
      const mk = `${year}-${String(m + 1).padStart(2, '0')}`;
      const mData = doc.months[mk];
      if (!mData) {
        months.push({
          monthKey: mk,
          filled: false,
          totalHours: 0,
          nightHours: 0,
          vacationDays: 0,
          sickDays: 0,
          trainingDays: 0,
          absenceWeekdayHours: 0,
        });
        continue;
      }

      empFilledCount++;
      const days = getDaysInMonth(year, m);
      const row = mData.cells[emp.id] ?? [];
      let mTotal = 0;
      let mNight = 0;
      let mOt = 0;
      let mB = 0;
      let mTrain = 0;
      let mAbsHours = 0;

      for (let d = 0; d < days; d++) {
        const c = row[d];
        const disp = getCellDisplay(c);
        mTotal += disp.totalHours;
        mNight += disp.nightHours;
        if (c?.code === 'OT') mOt++;
        if (c?.code === 'B') mB++;
        if (c?.code === 'D8') mTrain++;
        if (c && isAbsenceCode(c.code)) {
          const { isWeekend } = getDayOfWeekRu(year, m, d + 1);
          if (!isWeekend && !isRuPublicHoliday(m, d + 1)) {
            mAbsHours += 8;
          }
        }
      }

      yearTotalHours += mTotal;
      yearNightHours += mNight;
      yearVacationDays += mOt;
      yearSickDays += mB;
      yearTrainingDays += mTrain;
      totalAbsenceWeekdayHours += mAbsHours;

      months.push({
        monthKey: mk,
        filled: true,
        totalHours: mTotal,
        nightHours: mNight,
        vacationDays: mOt,
        sickDays: mB,
        trainingDays: mTrain,
        absenceWeekdayHours: mAbsHours,
      });
    }

    const absenceDeduction = adjustForAbsence ? totalAbsenceWeekdayHours : 0;
    const effectiveNormHours = Math.max(0, filledMonthsBaseNorm - absenceDeduction);
    const fullYearIndividualNorm = Math.max(0, annualNormHours - absenceDeduction);

    return {
      employee: emp,
      months,
      filledMonthsCount: empFilledCount,
      yearTotalHours,
      yearNightHours,
      yearVacationDays,
      yearSickDays,
      yearTrainingDays,
      effectiveNormHours,
      fullYearIndividualNorm,
      deviationHours: yearTotalHours - effectiveNormHours,
    };
  });

  return {
    year,
    annualNormHours,
    monthlyNorms,
    filledMonthsFlags,
    filledMonthsCount,
    filledMonthsBaseNorm,
    rows,
  };
}

/**
 * Auto-fills all missing months (or rebuilds all 12 months keeping OT/B) for `year`,
 * chaining each month smoothly from the previous month's last day.
 */
export function autoFillFullYear(
  year: number,
  doc: import('./types').ShiftScheduleDocument,
  mode: 'missing_only' | 'rebuild_all'
): Record<string, MonthScheduleData> {
  const nextMonths: Record<string, MonthScheduleData> = { ...doc.months };

  for (let m = 0; m < 12; m++) {
    const mk = `${year}-${String(m + 1).padStart(2, '0')}`;
    if (mode === 'missing_only' && nextMonths[mk]) {
      continue;
    }
    const prevMk =
      m === 0
        ? `${year - 1}-12`
        : `${year}-${String(m).padStart(2, '0')}`;
    const prevMonth = nextMonths[prevMk] ?? null;
    const existing = nextMonths[mk] ?? null;
    nextMonths[mk] = autoFillMonth(
      mk,
      doc.groups,
      doc.employees,
      existing,
      prevMonth,
      true
    );
  }

  return nextMonths;
}

/**
 * Formats an ISO YYYY-MM-DD date string as DD.MM.YYYY for Russian official forms.
 */
export function formatVacationDateRu(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!m) return '';
  return `${m[3]}.${m[2]}.${m[1]}`;
}

export function getVacationEndDateIso(startDate: string, days: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startDate.trim());
  if (!m || days <= 0) return '';
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days - 1));
  const y = dt.getUTCFullYear();
  const mo = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${mo}-${d}`;
}

export interface VacationOverlapWarning {
  groupId: string;
  empAName: string;
  empBName: string;
  fromRu: string;
  toRu: string;
}

/**
 * Detects overlapping planned vacations between colleagues within the same shift group
 * so the station manager avoids leaving a shift short-staffed.
 */
export function findGroupVacationOverlaps(
  groups: ScheduleGroup[],
  employees: ScheduleEmployee[],
  yearVacations: Record<string, import('./types').EmployeeVacationRecord>
): VacationOverlapWarning[] {
  const warnings: VacationOverlapWarning[] = [];

  const parseUtcMs = (iso: string): number | null => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
    if (!m) return null;
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  };

  const toRu = (ms: number): string => {
    const dt = new Date(ms);
    const d = String(dt.getUTCDate()).padStart(2, '0');
    const mo = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const y = dt.getUTCFullYear();
    return `${d}.${mo}.${y}`;
  };

  for (const group of groups) {
    const members = employees.filter((e) => e.groupId === group.id);
    const intervals: { empId: string; empName: string; startMs: number; endMs: number }[] = [];

    for (const emp of members) {
      const rec = yearVacations[emp.id];
      if (!rec) continue;
      for (const part of [rec.part1, rec.part2]) {
        const startMs = parseUtcMs(part.startDate);
        if (startMs !== null && part.days > 0) {
          const endMs = startMs + (part.days - 1) * 86400000;
          intervals.push({
            empId: emp.id,
            empName: emp.fullName.split(/\s+/)[0],
            startMs,
            endMs,
          });
        }
      }
    }

    for (let i = 0; i < intervals.length; i++) {
      for (let j = i + 1; j < intervals.length; j++) {
        const a = intervals[i];
        const b = intervals[j];
        if (a.empId === b.empId) continue;
        const ovStart = Math.max(a.startMs, b.startMs);
        const ovEnd = Math.min(a.endMs, b.endMs);
        if (ovStart <= ovEnd) {
          warnings.push({
            groupId: group.id,
            empAName: a.empName,
            empBName: b.empName,
            fromRu: toRu(ovStart),
            toRu: toRu(ovEnd),
          });
        }
      }
    }
  }

  return warnings;
}

/**
 * Applies planned vacations for `year` as pinned 'OT' cells into every affected month
 * and automatically rebalances shift groups around those vacations (preserving 4->8 invariant).
 */
export function applyVacationsToShiftMonths(
  year: number,
  doc: import('./types').ShiftScheduleDocument,
  yearVacations: Record<string, import('./types').EmployeeVacationRecord>
): { months: Record<string, MonthScheduleData>; affectedMonthKeys: string[] } {
  const daysByMonth: Record<string, Record<string, number[]>> = {};

  for (const emp of doc.employees) {
    const rec = yearVacations[emp.id];
    if (!rec) continue;
    for (const part of [rec.part1, rec.part2]) {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(part.startDate.trim());
      if (!m || part.days <= 0) continue;
      const startY = Number(m[1]);
      const startM = Number(m[2]) - 1;
      const startD = Number(m[3]);
      for (let offset = 0; offset < part.days; offset++) {
        const dt = new Date(Date.UTC(startY, startM, startD + offset));
        const y = dt.getUTCFullYear();
        const mo = dt.getUTCMonth();
        const day0 = dt.getUTCDate() - 1;
        if (y !== year) continue;
        const mk = `${y}-${String(mo + 1).padStart(2, '0')}`;
        if (!daysByMonth[mk]) daysByMonth[mk] = {};
        if (!daysByMonth[mk][emp.id]) daysByMonth[mk][emp.id] = [];
        daysByMonth[mk][emp.id].push(day0);
      }
    }
  }

  const affectedMonthKeys = Object.keys(daysByMonth).sort();
  const nextMonths: Record<string, MonthScheduleData> = { ...doc.months };

  for (const mk of affectedMonthKeys) {
    const { year: my, monthIndex0 } = parseMonthKey(mk);
    const daysInMonth = getDaysInMonth(my, monthIndex0);
    const prevMk =
      monthIndex0 === 0
        ? `${my - 1}-12`
        : `${my}-${String(monthIndex0).padStart(2, '0')}`;
    const prevMonth = nextMonths[prevMk] ?? null;

    let baseMonth = nextMonths[mk]
      ? {
          ...nextMonths[mk],
          cells: ensureEmployeeRows(nextMonths[mk], doc.employees),
        }
      : autoFillMonth(mk, doc.groups, doc.employees, null, prevMonth, true);

    const empDaysMap = daysByMonth[mk];
    const touchedGroupIds = new Set<string>();

    for (const [empId, dayIndices] of Object.entries(empDaysMap)) {
      const emp = doc.employees.find((e) => e.id === empId);
      if (!emp) continue;
      touchedGroupIds.add(emp.groupId);
      const row = baseMonth.cells[empId];
      if (!row) continue;
      for (const d0 of dayIndices) {
        if (d0 >= 0 && d0 < daysInMonth) {
          row[d0] = { code: 'OT', pinned: true, tint: 'green' };
        }
      }
    }

    let nextCells = baseMonth.cells;
    for (const group of doc.groups) {
      if (!touchedGroupIds.has(group.id)) continue;
      nextCells = recalculateGroupFromDay(
        nextCells,
        group,
        doc.employees,
        daysInMonth,
        0,
        prevMonth,
        { keepNonAbsencePins: true }
      );
    }

    nextMonths[mk] = {
      monthKey: mk,
      cells: nextCells,
      updatedAt: new Date().toISOString(),
    };
  }

  return { months: nextMonths, affectedMonthKeys };
}
