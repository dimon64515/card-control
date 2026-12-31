import React from 'react';
import {
  computeReceiptTotals,
  computeZReportsSummary,
  DENOMINATION_DEFS,
  formatExcelDecimal2,
  isoDateToRu,
} from './cashierEngine';
import { CashierReceiptDraft } from './types';

interface CashierReceiptSheetProps {
  receipt: CashierReceiptDraft;
  /** Render slightly larger for dedicated print output vs compact preview */
  forPrint?: boolean;
}

export const CashierReceiptSheet: React.FC<CashierReceiptSheetProps> = ({
  receipt,
  forPrint = false,
}) => {
  const totals = computeReceiptTotals(receipt.counts);
  const zSummary = computeZReportsSummary(receipt.zReports || [], totals.totalAmount);
  const hasZReports = zSummary.activeRows.length > 0;
  const dateRu = isoDateToRu(receipt.handoverDate);

  return (
    <div
      className={`cashier-receipt-sheet bg-white text-black select-text ${
        forPrint ? 'cashier-print-sheet' : ''
      }`}
    >
      <div className={forPrint ? 'w-[106mm] mx-0' : 'w-full max-w-[340px] mx-auto'}>
        {/* Top Receipt Title */}
        <div
          className={`text-center font-normal tracking-tight text-black ${
            forPrint ? 'text-[15px] mb-1.5' : 'text-[13px] mb-0.5'
          }`}
        >
          Квитанция
        </div>

        {/* Header Meta Table (ФИО, № сейфпакета, Дата сдачи) */}
        <table
          className={`cashier-receipt-table w-full ${
            forPrint ? 'text-[12.5px]' : 'text-[11px] [&_td]:py-[1.5px]!'
          }`}
        >
          <colgroup>
            <col className="w-[33%]" />
            <col className="w-[33%]" />
            <col className="w-[34%]" />
          </colgroup>
          <tbody>
            {/* ФИО row */}
            <tr>
              <td className="cr-cell text-center font-normal bg-white">ФИО</td>
              <td
                colSpan={2}
                className="border-b border-black text-center font-bold italic text-black"
              >
                {receipt.cashierName.trim() || '\u00A0'}
              </td>
            </tr>

            {/* Spacer row */}
            <tr className={forPrint ? 'h-[6px]' : 'h-[4px]'}>
              <td colSpan={3} className="p-0! border-0" />
            </tr>

            {/* № сейфпакета row */}
            <tr>
              <td className="cr-cell text-center font-normal whitespace-nowrap">№ сейфпакета</td>
              <td className="cr-cell text-center font-bold text-[#DC2626] tabular-nums">
                {receipt.safeBagNumber.trim() || '\u00A0'}
              </td>
              <td className="cr-cell text-center">{'\u00A0'}</td>
            </tr>

            {/* Дата сдачи row */}
            <tr>
              <td className="cr-cell text-center font-normal whitespace-nowrap">Дата сдачи</td>
              <td className="cr-cell text-center font-bold text-black tabular-nums">
                {dateRu || '\u00A0'}
              </td>
              <td className="cr-cell text-center">{'\u00A0'}</td>
            </tr>
          </tbody>
        </table>

        {/* Spacer before denomination table */}
        <div className={forPrint ? 'h-2.5' : 'h-1.5'} />

        {/* Main Denomination Table + Right-Side Margin Labels ("купюра" / "МОНЕТЫ") */}
        <div className="relative flex items-stretch">
          <table
            className={`cashier-receipt-table w-full ${
              forPrint ? 'text-[12.5px]' : 'text-[11px] [&_td]:py-[1.5px]! [&_th]:py-[2px]!'
            }`}
          >
            <colgroup>
              <col className="w-[19%]" />
              <col className="w-[14%]" />
              <col className="w-[33%]" />
              <col className="w-[34%]" />
            </colgroup>
            <thead>
              <tr>
                <th
                  colSpan={2}
                  className="cr-cell cr-outer-top cr-outer-left cr-outer-bottom text-center font-normal"
                >
                  Номинал
                </th>
                <th className="cr-cell cr-outer-top cr-outer-bottom text-center font-normal">
                  Штук
                </th>
                <th className="cr-cell cr-outer-top cr-outer-right cr-outer-bottom text-center font-normal">
                  Сумма
                </th>
              </tr>
            </thead>
            <tbody>
              {DENOMINATION_DEFS.map((def, idx) => {
                const qty = Number.isFinite(receipt.counts[def.key])
                  ? Math.max(0, Math.floor(receipt.counts[def.key]))
                  : 0;
                const rowSum = qty * def.value;
                const isLast = idx === DENOMINATION_DEFS.length - 1;
                const bottomClass = isLast ? 'cr-outer-bottom' : '';

                const isRed10 = def.key === 'b10';
                const isRed5 = def.key === 'b5';
                const isCoin10 = def.key === 'c10';
                const isCoin5 = def.key === 'c5';

                const nominalStyle = def.isRedBanknote
                  ? 'text-[#DC2626] font-bold italic'
                  : def.isBoldCoin
                    ? 'text-black font-bold'
                    : 'text-black italic';

                const unitStyle = def.isBoldCoin ? 'text-black font-bold' : 'text-black italic';

                const qtyStyle = isRed10
                  ? 'text-[#DC2626] font-bold italic'
                  : isRed5
                    ? 'text-[#DC2626] italic'
                    : isCoin10
                      ? 'text-black font-bold'
                      : 'text-black';

                const sumStyle = isRed10
                  ? 'text-[#DC2626] font-bold italic'
                  : isCoin10 && qty > 0
                    ? 'text-[#DC2626] font-bold'
                    : isCoin5
                      ? 'text-black font-bold'
                      : 'text-black';

                return (
                  <tr key={def.key} className="relative">
                    {/* Nominal value (left half of Номинал column, no divider before руб.) */}
                    <td
                      className={`border-y border-black cr-outer-left text-center tabular-nums pr-1! ${bottomClass} ${nominalStyle}`}
                    >
                      {def.value}
                    </td>
                    {/* "руб." unit (right half of Номинал column) */}
                    <td
                      className={`border-y border-r border-black text-left pl-1! ${bottomClass} ${unitStyle}`}
                    >
                      руб.
                    </td>
                    {/* Quantity */}
                    <td className={`cr-cell text-center tabular-nums ${bottomClass} ${qtyStyle}`}>
                      {qty}
                    </td>
                    {/* Row Sum + side margin marker outside the right border */}
                    <td
                      className={`cr-cell cr-outer-right text-center tabular-nums relative ${bottomClass} ${sumStyle}`}
                    >
                      {rowSum}
                      {def.marginLabel && (
                        <span
                          className={`absolute left-[calc(100%+5px)] top-1/2 -translate-y-1/2 text-[#DC2626] font-bold whitespace-nowrap select-none ${
                            forPrint ? 'text-[11px]' : 'text-[10px]'
                          }`}
                        >
                          {def.marginLabel}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}

              {/* Total Row right below "Сумма" (Green Bold, matching screenshot) */}
              <tr>
                <td colSpan={3} className="border-0" />
                <td
                  className={`border-b-2 border-black text-center font-bold text-[#008A2E] tabular-nums pt-1! pb-0.5! ${
                    forPrint ? 'text-[14px]' : 'text-[13px]'
                  }`}
                >
                  {totals.totalAmount}
                </td>
              </tr>
            </tbody>
          </table>

          {/* Reserve right margin space so "купюра" / "МОНЕТЫ" labels never clip */}
          <div className={forPrint ? 'w-[17mm] shrink-0' : 'w-[54px] shrink-0'} aria-hidden="true" />
        </div>

        {/* Optional Z-Reports Reconciliation Block (only rendered if cashier filled Z-reports) */}
        {hasZReports && (
          <div className="mt-3 pr-[54px]">
            <table
              className={`cashier-receipt-table w-full ${
                forPrint ? 'text-[11px]' : 'text-[10.5px]'
              }`}
            >
              <colgroup>
                <col className="w-[24%]" />
                <col className="w-[14%]" />
                <col className="w-[24%]" />
                <col className="w-[24%]" />
                <col className="w-[14%]" />
              </colgroup>
              <tbody>
                {zSummary.activeRows.map((row, idx) => (
                  <tr key={`${row.number}_${idx}`}>
                    <td className="border-y border-l border-black text-center text-[10px] whitespace-nowrap">
                      Z- ОТЧЕТ
                    </td>
                    <td className="cr-cell text-center font-bold bg-[#FFF200] text-black tabular-nums">
                      {row.number || idx + 1}
                    </td>
                    <td className="cr-cell text-center font-bold text-[#008A2E] tabular-nums">
                      {row.roundedAmount}
                    </td>
                    <td className="cr-cell text-center font-semibold bg-[#FFC000] text-black tabular-nums">
                      {formatExcelDecimal2(row.exactAmount)}
                    </td>
                    <td className="border-y border-black text-center text-[#2563EB] tabular-nums">
                      {formatExcelDecimal2(row.diff)}
                    </td>
                  </tr>
                ))}

                {/* Summary row: инкассация в банк */}
                <tr>
                  <td
                    colSpan={2}
                    className="cr-cell cr-outer-top cr-outer-bottom cr-outer-left text-center font-bold leading-tight text-[9.5px]"
                  >
                    инкассация в банк
                  </td>
                  <td className="cr-cell cr-outer-top cr-outer-bottom text-center font-bold text-[#008A2E] tabular-nums">
                    {zSummary.roundedTotal}
                  </td>
                  <td className="cr-cell cr-outer-top cr-outer-bottom text-center font-bold bg-[#FFC000] text-black tabular-nums">
                    {formatExcelDecimal2(zSummary.exactTotal)}
                  </td>
                  <td className="border-y border-black text-center font-semibold text-[#2563EB] tabular-nums">
                    {formatExcelDecimal2(zSummary.diffTotal)}
                  </td>
                </tr>

                {/* Discrepancy row: расхождения */}
                <tr>
                  <td colSpan={2} className="border-0" />
                  <td className="border-b border-black text-right font-bold text-[10.5px] pr-2!">
                    расхождения
                  </td>
                  <td
                    className={`cr-cell text-center font-bold tabular-nums ${
                      Math.abs(zSummary.discrepancy) < 0.01
                        ? 'bg-[#D9EAD3] text-[#008A2E]'
                        : 'bg-[#FEE2E2] text-[#DC2626]'
                    }`}
                  >
                    {formatExcelDecimal2(zSummary.discrepancy)}
                  </td>
                  <td className="border-0" />
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
