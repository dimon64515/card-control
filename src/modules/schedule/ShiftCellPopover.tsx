import { useEffect, useRef, useState } from 'react';
import { RotateCcw, X } from 'lucide-react';
import { CellTint, ScheduleEmployee, ScheduleGroup, ShiftCell, ShiftCellCode } from './types';

interface ShiftCellPopoverProps {
  employee: ScheduleEmployee;
  group: ScheduleGroup;
  day1: number;
  daysInMonth: number;
  cell: ShiftCell;
  anchorRect: DOMRect;
  autoRecalculate: boolean;
  onApply: (
    code: ShiftCellCode | 'UNPIN',
    endDay1: number,
    tint?: CellTint
  ) => void;
  onToggleRedMark: () => void;
  onClose: () => void;
}

export function ShiftCellPopover({
  employee,
  group,
  day1,
  daysInMonth,
  cell,
  anchorRect,
  autoRecalculate,
  onApply,
  onToggleRedMark,
  onClose,
}: ShiftCellPopoverProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [rangeMode, setRangeMode] = useState<'OT' | 'B' | null>(null);
  const [endDay1, setEndDay1] = useState<number>(Math.min(daysInMonth, day1 + 6));

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onMouseDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onMouseDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onMouseDown);
    };
  }, [onClose]);

  // Keep popover cleanly inside viewport bounds
  const popWidth = 264;
  const popHeight = rangeMode ? 280 : 250;
  let left = anchorRect.left + anchorRect.width / 2 - popWidth / 2;
  left = Math.max(12, Math.min(window.innerWidth - popWidth - 12, left));

  let top = anchorRect.bottom + 6;
  if (top + popHeight > window.innerHeight - 12) {
    top = Math.max(12, anchorRect.top - popHeight - 6);
  }

  const shortName = employee.fullName.split(/\s+/).slice(0, 2).join(' ');

  const shiftOptions: { code: ShiftCellCode; badge: string; label: string }[] =
    group.pattern === '24h'
      ? [
          { code: 'S24', badge: '12 / 4', label: 'Сутки (24ч)' },
          { code: 'H8', badge: '8', label: 'Сдача (00–08)' },
          { code: 'V', badge: 'В', label: 'Выходной' },
        ]
      : [
          { code: 'D12', badge: '12', label: 'День (08–20)' },
          { code: 'N4', badge: '4', label: 'Ночь (20–08)' },
          { code: 'H8', badge: '8', label: 'Сдача (00–08)' },
          { code: 'V', badge: 'В', label: 'Выходной' },
        ];

  return (
    <div
      ref={ref}
      style={{ top, left, width: popWidth }}
      className="fixed z-50 bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg shadow-xl p-3 text-xs select-none"
    >
      <div className="flex items-start justify-between gap-2 pb-2 mb-2 border-b border-[#ECEFF2] dark:border-[#2C333C]">
        <div className="min-w-0">
          <div className="font-semibold text-[#121417] dark:text-[#F3F5F7] truncate">
            {shortName}
          </div>
          <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
            {day1} число · {autoRecalculate ? 'с пересчётом' : 'только ячейка'}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] rounded"
          aria-label="Закрыть"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Direct shift options */}
      <div className="grid grid-cols-2 gap-1.5 mb-2">
        {shiftOptions.map((opt) => {
          const isCurrent = cell.code === opt.code;
          return (
            <button
              key={opt.code}
              type="button"
              onClick={() => onApply(opt.code, day1)}
              className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-md border text-left transition-colors ${
                isCurrent
                  ? 'bg-[#121417] dark:bg-[#E6C800] text-white dark:text-[#121417] border-[#121417] dark:border-[#E6C800]'
                  : 'bg-[#F4F5F7] dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] border-[#D4DAE1] dark:border-[#3A414B] hover:border-[#121417] dark:hover:border-[#E6C800]'
              }`}
            >
              <span className="truncate font-medium">{opt.label}</span>
              <span className="font-mono tabular-nums font-semibold shrink-0">{opt.badge}</span>
            </button>
          );
        })}
      </div>

      {/* Absences (OT / B) with single-day or quick date range */}
      <div className="grid grid-cols-2 gap-1.5 mb-2">
        <button
          type="button"
          onClick={() => {
            if (rangeMode === 'OT') {
              onApply('OT', day1, 'green');
            } else {
              setRangeMode('OT');
              setEndDay1(Math.min(daysInMonth, day1 + 6));
            }
          }}
          className={`flex items-center justify-between px-2.5 py-1.5 rounded-md border font-medium transition-colors ${
            rangeMode === 'OT' || cell.code === 'OT'
              ? 'bg-[#2E8B3C] text-white border-[#2E8B3C]'
              : 'bg-[#EDF7EF] dark:bg-[#16291A] text-[#1E6B2B] dark:text-[#78D887] border-[#B9DFC0] dark:border-[#2E5935] hover:border-[#2E8B3C]'
          }`}
        >
          <span>Отпуск</span>
          <span className="font-mono font-semibold">ОТ</span>
        </button>

        <button
          type="button"
          onClick={() => {
            if (rangeMode === 'B') {
              onApply('B', day1, 'red');
            } else {
              setRangeMode('B');
              setEndDay1(Math.min(daysInMonth, day1 + 4));
            }
          }}
          className={`flex items-center justify-between px-2.5 py-1.5 rounded-md border font-medium transition-colors ${
            rangeMode === 'B' || cell.code === 'B'
              ? 'bg-[#DC2626] text-white border-[#DC2626]'
              : 'bg-[#FEF2F2] dark:bg-[#2F191C] text-[#B91C1C] dark:text-[#FCA5A5] border-[#FECACA] dark:border-[#5E262B] hover:border-[#DC2626]'
          }`}
        >
          <span>Больничн.</span>
          <span className="font-mono font-semibold">Б</span>
        </button>
      </div>

      {rangeMode && (
        <div className="p-2 mb-2 rounded-md bg-[#F4F5F7] dark:bg-[#121417] border border-[#D4DAE1] dark:border-[#3A414B] space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
              {rangeMode === 'OT' ? 'Отпуск' : 'Больничный'} с{' '}
              <strong className="font-mono text-[#121417] dark:text-[#F3F5F7]">{day1}</strong> по
            </span>
            <input
              type="number"
              min={day1}
              max={daysInMonth}
              value={endDay1}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v)) {
                  setEndDay1(Math.max(day1, Math.min(daysInMonth, Math.round(v))));
                }
              }}
              className="w-16 px-2 py-1 text-right font-mono tabular-nums text-xs bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded text-[#121417] dark:text-[#F3F5F7]"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onApply(rangeMode, day1, rangeMode === 'OT' ? 'green' : 'red')}
              className="flex-1 px-2 py-1 text-[11px] font-medium bg-white dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded text-[#121417] dark:text-[#F3F5F7] hover:bg-[#ECEFF2] dark:hover:bg-[#2C333C]"
            >
              Только {day1}-е
            </button>
            <button
              type="button"
              onClick={() => onApply(rangeMode, endDay1, rangeMode === 'OT' ? 'green' : 'red')}
              className="flex-1 px-2 py-1 text-[11px] font-semibold bg-[#E6C800] hover:bg-[#F2D829] text-[#121417] rounded"
            >
              Применить ({endDay1 - day1 + 1} дн.)
            </button>
          </div>
        </div>
      )}

      {/* Utility row: mark red / unpin */}
      <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#ECEFF2] dark:border-[#2C333C]">
        <button
          type="button"
          onClick={onToggleRedMark}
          className={`text-[11px] font-medium px-2 py-1 rounded transition-colors ${
            cell.tint === 'red'
              ? 'bg-[#FEE2E2] dark:bg-[#3A1E22] text-[#DC2626] dark:text-[#FCA5A5]'
              : 'text-[#5B6470] dark:text-[#A7B0BA] hover:bg-[#ECEFF2] dark:hover:bg-[#23282F]'
          }`}
        >
          {cell.tint === 'red' ? 'Убрать выделение' : 'Выделить красным'}
        </button>

        {cell.pinned && (
          <button
            type="button"
            onClick={() => onApply('UNPIN', day1)}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] px-2 py-1 rounded hover:bg-[#ECEFF2] dark:hover:bg-[#23282F]"
          >
            <RotateCcw className="w-3 h-3" />
            Сбросить
          </button>
        )}
      </div>
    </div>
  );
}
