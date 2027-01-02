import React from 'react';
import {
  computeReceiptTotals,
  computeZReportsSummary,
  DENOMINATION_DEFS,
  formatExcelDecimal2,
  formatRuMoneyInt,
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

  const cellTextCls = forPrint
    ? 'text-[10.5pt] [&_td]:py-[3px]! [&_th]:py-[3.5px]!'
    : 'text-[10.5px] [&_td]:py-[2px]! [&_th]:py-[2.5px]!';

  return (
    <div
      className={`cashier-receipt-sheet bg-white text-black select-text ${
        forPrint ? 'cashier-print-sheet' : ''
      }`}
    >
      {/* Unified container: 83% main receipt box + 17% borderless right annotation column */}
      <div className={forPrint ? 'w-[138mm] mx-0' : 'w-full max-w-[348px] mx-auto'}>
        {/* Unified 5-column table guarantees pixel-exact alignment across title, meta, denominations, and margin labels */}
        <table className={`cashier-receipt-table w-full table-fixed ${cellTextCls}`}>
          <colgroup>
            <col style={{ width: '15%' }} />
            <col style={{ width: '14%' }} />
            <col style={{ width: '26%' }} />
            <col style={{ width: '28%' }} />
            <col style={{ width: '17%' }} />
          </colgroup>

          <tbody>
            {/* Receipt Title — centered strictly over the 4 main receipt columns */}
            <tr>
              <td
                colSpan={4}
                className={`border-0 text-center font-bold tracking-tight text-black pb-1.5! ${
                  forPrint ? 'text-[13pt]' : 'text-[13px]'
                }`}
              >
                Квитанция
              </td>
              <td className="border-0" />
            </tr>

            {/* ФИО row */}
            <tr>
              <td colSpan={2} className="cr-cell text-center font-normal bg-white">
                ФИО
              </td>
              <td
                colSpan={2}
                className="border-b border-black text-center font-bold italic text-black break-words"
              >
                {receipt.cashierName.trim() || '\u00A0'}
              </td>
              <td className="border-0" />
            </tr>

            {/* Spacer row */}
            <tr className={forPrint ? 'h-[6px]' : 'h-[4px]'}>
              <td colSpan={5} className="p-0! border-0" />
            </tr>

            {/* № сейфпакета row */}
            <tr>
              <td colSpan={2} className="cr-cell text-center font-normal whitespace-nowrap">
                № сейфпакета
              </td>
              <td className="cr-cell text-center font-bold text-[#DC2626] tabular-nums">
                {receipt.safeBagNumber.trim() || '\u00A0'}
              </td>
              <td className="cr-cell text-center">{'\u00A0'}</td>
              <td className="border-0" />
            </tr>

            {/* Дата сдачи row */}
            <tr>
              <td colSpan={2} className="cr-cell text-center font-normal whitespace-nowrap">
                Дата сдачи
              </td>
              <td className="cr-cell text-center font-bold text-black tabular-nums">
                {dateRu || '\u00A0'}
              </td>
              <td className="cr-cell text-center">{'\u00A0'}</td>
              <td className="border-0" />
            </tr>

            {/* Spacer before denomination table */}
            <tr className={forPrint ? 'h-[9px]' : 'h-[6px]'}>
              <td colSpan={5} className="p-0! border-0" />
            </tr>

            {/* Denomination Table Header */}
            <tr>
              <th
                colSpan={2}
                className="cr-cell cr-outer-top cr-outer-left cr-outer-bottom text-center font-semibold bg-[#F8F8F8]"
              >
                Номинал
              </th>
              <th className="cr-cell cr-outer-top cr-outer-bottom text-center font-semibold bg-[#F8F8F8]">
                Штук
              </th>
              <th className="cr-cell cr-outer-top cr-outer-right cr-outer-bottom text-center font-semibold bg-[#F8F8F8]">
                Сумма
              </th>
              <th className="border-0 p-0!" />
            </tr>

            {/* Denomination Rows */}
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
                <tr key={def.key}>
                  {/* Nominal value right-aligned next to "руб." */}
                  <td
                    className={`border-y border-black cr-outer-left text-right tabular-nums pr-1! pl-1! ${bottomClass} ${nominalStyle}`}
                  >
                    {def.value}
                  </td>
                  {/* "руб." unit left-aligned right beside value */}
                  <td
                    className={`border-y border-r border-black text-left pl-0.5! pr-1! ${bottomClass} ${unitStyle}`}
                  >
                    руб.
                  </td>
                  {/* Quantity */}
                  <td className={`cr-cell text-center tabular-nums ${bottomClass} ${qtyStyle}`}>
                    {qty}
                  </td>
                  {/* Row Sum */}
                  <td
                    className={`cr-cell cr-outer-right text-center tabular-nums ${bottomClass} ${sumStyle}`}
                  >
                    {formatRuMoneyInt(rowSum)}
                  </td>
                  {/* Borderless 5th column: "купюра" / "МОНЕТЫ" — immune to print clipping */}
                  <td
                    className={`border-0 pl-2! pr-0! text-left text-[#DC2626] font-bold whitespace-nowrap select-none ${
                      forPrint ? 'text-[9pt]' : 'text-[9.5px]'
                    }`}
                  >
                    {def.marginLabel ?? ''}
                  </td>
                </tr>
              );
            })}

            {/* Total Row right below "Сумма" (Green Bold, matching station template) */}
            <tr>
              <td colSpan={2} className="border-0" />
              <td
                className={`border-0 text-right pr-2! font-bold text-black pt-1.5! pb-0.5! ${
                  forPrint ? 'text-[10.5pt]' : 'text-[11px]'
                }`}
              >
                Итого:
              </td>
              <td
                className={`border-b-2 border-black text-center font-bold text-[#008A2E] tabular-nums pt-1.5! pb-0.5! ${
                  forPrint ? 'text-[12pt]' : 'text-[12.5px]'
                }`}
              >
                {formatRuMoneyInt(totals.totalAmount)}
              </td>
              <td className="border-0" />
            </tr>
          </tbody>
        </table>

        {/* Optional Z-Reports Reconciliation Block — aligned flush to the exact 83% receipt width */}
        {hasZReports && (
          <div className={forPrint ? 'mt-3.5 w-[83%]' : 'mt-2.5 w-[83%]'}>
            <table
              className={`cashier-receipt-table w-full table-fixed ${
                forPrint
                  ? 'text-[9pt] [&_td]:py-[2.5px]! [&_td]:px-[3px]!'
                  : 'text-[9.5px] [&_td]:py-[1.5px]! [&_td]:px-[2px]!'
              }`}
            >
              <colgroup>
                <col style={{ width: '23%' }} />
                <col style={{ width: '13%' }} />
                <col style={{ width: '22%' }} />
                <col style={{ width: '25%' }} />
                <col style={{ width: '17%' }} />
              </colgroup>
              <tbody>
                {zSummary.activeRows.map((row, idx) => (
                  <tr key={`${row.number}_${idx}`}>
                    <td className="cr-cell text-center whitespace-nowrap">Z-ОТЧЕТ</td>
                    <td className="cr-cell text-center font-bold bg-[#FFF200] text-black tabular-nums">
                      {row.number || idx + 1}
                    </td>
                    <td className="cr-cell text-center font-bold text-[#008A2E] tabular-nums">
                      {formatRuMoneyInt(row.roundedAmount)}
                    </td>
                    <td className="cr-cell text-center font-semibold bg-[#FFC000] text-black tabular-nums">
                      {formatExcelDecimal2(row.exactAmount)}
                    </td>
                    <td className="cr-cell text-center text-[#2563EB] tabular-nums">
                      {formatExcelDecimal2(row.diff)}
                    </td>
                  </tr>
                ))}

                {/* Summary row: инкассация в банк */}
                <tr>
                  <td
                    colSpan={2}
                    className="cr-cell cr-outer-top cr-outer-bottom cr-outer-left text-center font-bold leading-tight"
                  >
                    инкассация в банк
                  </td>
                  <td className="cr-cell cr-outer-top cr-outer-bottom text-center font-bold text-[#008A2E] tabular-nums">
                    {formatRuMoneyInt(zSummary.roundedTotal)}
                  </td>
                  <td className="cr-cell cr-outer-top cr-outer-bottom text-center font-bold bg-[#FFC000] text-black tabular-nums">
                    {formatExcelDecimal2(zSummary.exactTotal)}
                  </td>
                  <td className="cr-cell cr-outer-top cr-outer-bottom cr-outer-right text-center font-semibold text-[#2563EB] tabular-nums">
                    {formatExcelDecimal2(zSummary.diffTotal)}
                  </td>
                </tr>

                {/* Discrepancy row: расхождения */}
                <tr>
                  <td colSpan={2} className="border-0" />
                  <td className="border-b border-black text-right font-bold pr-1.5! whitespace-nowrap">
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
