import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  Check,
  CheckCircle2,
  ClipboardCheck,
  CloudDownload,
  Cpu,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  EquipmentJournalDocument,
  EquipmentShiftEntry,
  EquipmentShiftKind,
  OperatorEditWindow,
} from '../types';
import {
  formatDurationHMS,
  formatMeterHM,
  formatRuNum,
  formatRuPercent,
  isoToRuDate,
  parseHoursMinutes,
  parseLocalizedNumber,
  shiftKindLabel,
  sortEntries,
} from '../formulaEngine';
import {
  fetchShelfShiftRealizationFromServer,
  getShiftWindowBounds,
  parseShelfShiftBundles,
  summarizeShelfBundleDiagnostics,
} from '../shelfRealization';
import {
  getOperatorEditRangeClient,
  pollSkuCompressorsOnServer,
} from '../storageClient';
import { authFetch, UserRole } from '../../../lib/authClient';
import { PersonnelCombobox } from './PersonnelCombobox';

interface ShiftHandoffPanelProps {
  doc: EquipmentJournalDocument;
  operatorWindow: OperatorEditWindow;
  userRole: UserRole;
  shelfConfigured: boolean;
  onSaveShift: (entry: EquipmentShiftEntry) => Promise<boolean>;
  onOpenFullShelfModal: (preset: { isoDate: string; shiftKind: EquipmentShiftKind }) => void;
  onOpenFullSkuModal: (preset: { isoDate: string; shiftKind: EquipmentShiftKind }) => void;
  onClose: () => void;
}

interface ShiftPresetOption {
  id: string;
  isoDate: string;
  shiftKind: EquipmentShiftKind;
  label: string;
  sublabel: string;
}

function getDefaultTargetShift(win: OperatorEditWindow): {
  isoDate: string;
  shiftKind: EquipmentShiftKind;
} {
  // Right after night shift ends (00:00..09:59), default to yesterday's night shift
  if (win.allowPrevNight) {
    return { isoDate: win.yesterdayIso, shiftKind: 'night' };
  }
  if (win.serverHour >= 21) {
    return { isoDate: win.todayIso, shiftKind: 'night' };
  }
  return { isoDate: win.todayIso, shiftKind: 'day' };
}

export const ShiftHandoffPanel: React.FC<ShiftHandoffPanelProps> = ({
  doc,
  operatorWindow,
  userRole,
  shelfConfigured,
  onSaveShift,
  onOpenFullShelfModal,
  onOpenFullSkuModal,
  onClose,
}) => {
  const canEditAllDays = userRole === 'admin' || userRole === 'manager';
  const initialTarget = useMemo(() => getDefaultTargetShift(operatorWindow), [operatorWindow]);

  const [isoDate, setIsoDate] = useState<string>(initialTarget.isoDate);
  const [shiftKind, setShiftKind] = useState<EquipmentShiftKind>(initialTarget.shiftKind);

  // Draft input strings so operator can type freely (e.g. "13472:11" or "1245,5")
  const [machinist, setMachinist] = useState('');
  const [filler, setFiller] = useState('');
  const [ku1Raw, setKu1Raw] = useState('');
  const [ku2Raw, setKu2Raw] = useState('');
  const [ku3Raw, setKu3Raw] = useState('');
  const [elecRaw, setElecRaw] = useState('');
  const [uzgRaw, setUzgRaw] = useState('');
  const [vehiclesRaw, setVehiclesRaw] = useState('');
  const [cashRaw, setCashRaw] = useState('');
  const [bankRaw, setBankRaw] = useState('');
  const [fuelRaw, setFuelRaw] = useState('');
  const [stmtRaw, setStmtRaw] = useState('');
  const [realizationSource, setRealizationSource] = useState<'manual' | 'shelf'>('manual');
  const [realizationSyncedAt, setRealizationSyncedAt] = useState<string | undefined>(undefined);
  const [kuSource, setKuSource] = useState<'manual' | 'sku_live' | 'sku_csv'>('manual');
  const [kuSyncedAt, setKuSyncedAt] = useState<string | undefined>(undefined);

  const [isSyncingShelf, setIsSyncingShelf] = useState(false);
  const [shelfMsg, setShelfMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [isSyncingSku, setIsSyncingSku] = useState(false);
  const [skuMsg, setSkuMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [plannedCrew, setPlannedCrew] = useState<{
    hasSchedule: boolean;
    plannedMachinist: string;
    plannedFiller: string;
  } | null>(null);

  const operatorRange = useMemo(
    () => getOperatorEditRangeClient(operatorWindow),
    [operatorWindow]
  );

  const presetOptions = useMemo<ShiftPresetOption[]>(() => {
    const opts: ShiftPresetOption[] = [];
    opts.push({
      id: `${operatorWindow.yesterdayIso}_night`,
      isoDate: operatorWindow.yesterdayIso,
      shiftKind: 'night',
      label: `Ночь ${isoToRuDate(operatorWindow.yesterdayIso)}`,
      sublabel: '20:00 – 08:00',
    });
    if (operatorWindow.todayIso.endsWith('-01')) {
      opts.push({
        id: `${operatorWindow.todayIso}_00-08`,
        isoDate: operatorWindow.todayIso,
        shiftKind: '00:00 - 08:00',
        label: `00:00–08:00 (${isoToRuDate(operatorWindow.todayIso)})`,
        sublabel: '1-е число',
      });
    }
    opts.push({
      id: `${operatorWindow.todayIso}_day`,
      isoDate: operatorWindow.todayIso,
      shiftKind: 'day',
      label: `День ${isoToRuDate(operatorWindow.todayIso)}`,
      sublabel: '08:00 – 20:00',
    });
    opts.push({
      id: `${operatorWindow.todayIso}_night`,
      isoDate: operatorWindow.todayIso,
      shiftKind: 'night',
      label: `Ночь ${isoToRuDate(operatorWindow.todayIso)}`,
      sublabel: '20:00 – 08:00',
    });
    return opts;
  }, [canEditAllDays, operatorWindow]);

  const sortedEntries = useMemo(() => sortEntries(doc.entries), [doc.entries]);

  const existingEntry = useMemo(
    () => sortedEntries.find((e) => e.isoDate === isoDate && e.shiftKind === shiftKind) || null,
    [isoDate, shiftKind, sortedEntries]
  );

  // Previous physical meter readings immediately preceding the selected shift
  const prevMeters = useMemo(() => {
    const order: Record<EquipmentShiftKind, number> = {
      '00:00 - 08:00': 0,
      day: 1,
      night: 2,
    };
    let ku1 = doc.baseline?.prevKu1ReadingMin ?? null;
    let ku2 = doc.baseline?.prevKu2ReadingMin ?? null;
    let ku3 = doc.baseline?.prevKu3ReadingMin ?? null;
    let elec = doc.baseline?.prevElecReading ?? null;
    let uzg = doc.baseline?.prevUzgDirectM3 ?? null;
    let lastMachinist = '';
    let lastFiller = '';

    for (const e of sortedEntries) {
      const isBefore =
        e.isoDate < isoDate || (e.isoDate === isoDate && order[e.shiftKind] < order[shiftKind]);
      if (!isBefore) break;
      if (e.ku1ReadingMin !== null && e.ku1ReadingMin > 0) ku1 = e.ku1ReadingMin;
      if (e.ku2ReadingMin !== null && e.ku2ReadingMin > 0) ku2 = e.ku2ReadingMin;
      if (e.ku3ReadingMin !== null && e.ku3ReadingMin > 0) ku3 = e.ku3ReadingMin;
      if (e.elecReading !== null && e.elecReading >= 0.001) elec = e.elecReading;
      if (e.uzgDirectM3 !== null && e.uzgDirectM3 > 0) uzg = e.uzgDirectM3;
      if (e.machinist) lastMachinist = e.machinist;
      if (e.filler) lastFiller = e.filler;
    }

    return { ku1, ku2, ku3, elec, uzg, lastMachinist, lastFiller };
  }, [doc.baseline, isoDate, shiftKind, sortedEntries]);

  // Populate form whenever target shift changes
  useEffect(() => {
    setShelfMsg(null);
    setSkuMsg(null);
    if (existingEntry) {
      setMachinist(existingEntry.machinist || '');
      setFiller(existingEntry.filler || '');
      setKu1Raw(formatMeterHM(existingEntry.ku1ReadingMin));
      setKu2Raw(formatMeterHM(existingEntry.ku2ReadingMin));
      setKu3Raw(formatMeterHM(existingEntry.ku3ReadingMin));
      setElecRaw(
        existingEntry.elecReading !== null ? formatRuNum(existingEntry.elecReading, 3, true) : ''
      );
      setUzgRaw(
        existingEntry.uzgDirectM3 !== null ? formatRuNum(existingEntry.uzgDirectM3, 1, true) : ''
      );
      setVehiclesRaw(
        existingEntry.vehiclesCount !== null ? String(existingEntry.vehiclesCount) : ''
      );
      setCashRaw(
        existingEntry.soldCashM3 !== null ? formatRuNum(existingEntry.soldCashM3, 2, true) : ''
      );
      setBankRaw(
        existingEntry.soldBankM3 !== null ? formatRuNum(existingEntry.soldBankM3, 2, true) : ''
      );
      setFuelRaw(
        existingEntry.soldFuelCardM3 !== null
          ? formatRuNum(existingEntry.soldFuelCardM3, 2, true)
          : ''
      );
      setStmtRaw(
        existingEntry.soldStatementM3 !== null
          ? formatRuNum(existingEntry.soldStatementM3, 2, true)
          : ''
      );
      setRealizationSource(existingEntry.realizationSource || 'manual');
      setRealizationSyncedAt(existingEntry.realizationSyncedAt);
      setKuSource(existingEntry.kuSource || 'manual');
      setKuSyncedAt(existingEntry.kuSyncedAt);
    } else {
      setMachinist('');
      setFiller('');
      setKu1Raw('');
      setKu2Raw('');
      setKu3Raw('');
      setElecRaw('');
      setUzgRaw('');
      setVehiclesRaw('');
      setCashRaw('');
      setBankRaw('');
      setFuelRaw('');
      setStmtRaw('');
      setRealizationSource('manual');
      setRealizationSyncedAt(undefined);
      setKuSource('manual');
      setKuSyncedAt(undefined);
    }
  }, [existingEntry, isoDate, shiftKind]);

  // Fetch planned crew from Shift Schedule for the selected date & shift
  useEffect(() => {
    let cancelled = false;
    setPlannedCrew(null);
    (async () => {
      try {
        const res = await authFetch(
          `/api/schedule/shift-crew?date=${encodeURIComponent(isoDate)}&shift=${encodeURIComponent(shiftKind)}`,
          { cache: 'no-store' }
        );
        if (!res.ok || cancelled) return;
        const json = (await res.json()) as {
          hasSchedule?: boolean;
          plannedMachinist?: string;
          plannedFiller?: string;
        };
        if (cancelled) return;
        const crew = {
          hasSchedule: Boolean(json.hasSchedule),
          plannedMachinist: (json.plannedMachinist || '').trim(),
          plannedFiller: (json.plannedFiller || '').trim(),
        };
        setPlannedCrew(crew);
        if (crew.hasSchedule) {
          if (!existingEntry?.machinist && crew.plannedMachinist) {
            setMachinist((curr) => (curr.trim() ? curr : crew.plannedMachinist));
          }
          if (!existingEntry?.filler && crew.plannedFiller) {
            setFiller((curr) => (curr.trim() ? curr : crew.plannedFiller));
          }
        }
      } catch {
        // Non-blocking: schedule may not be configured for this month
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [existingEntry?.filler, existingEntry?.machinist, isoDate, shiftKind]);

  // Live parsed values & calculations
  const live = useMemo(() => {
    const ku1 = parseHoursMinutes(ku1Raw);
    const ku2 = parseHoursMinutes(ku2Raw);
    const ku3 = parseHoursMinutes(ku3Raw);
    const elec = parseLocalizedNumber(elecRaw);
    const uzg = parseLocalizedNumber(uzgRaw);
    const vehicles = parseLocalizedNumber(vehiclesRaw);
    const cash = parseLocalizedNumber(cashRaw);
    const bank = parseLocalizedNumber(bankRaw);
    const fuel = parseLocalizedNumber(fuelRaw);
    const stmt = parseLocalizedNumber(stmtRaw);

    const warnings: string[] = [];
    const deltaMeter = (curr: number | null, prev: number | null, label: string): number | null => {
      if (curr === null || curr <= 0) return null;
      if (prev === null) return 0;
      const diff = curr - prev;
      if (diff < 0) {
        warnings.push(`${label}: показание (${formatMeterHM(curr)}) меньше предыдущего (${formatMeterHM(prev)})`);
        return 0;
      }
      return diff;
    };

    const ku1Delta = deltaMeter(ku1, prevMeters.ku1, 'КУ 1');
    const ku2Delta = deltaMeter(ku2, prevMeters.ku2, 'КУ 2');
    const ku3Delta = deltaMeter(ku3, prevMeters.ku3, 'КУ 3');
    const kuTotalMin = (ku1Delta ?? 0) + (ku2Delta ?? 0) + (ku3Delta ?? 0);

    const mult = doc.settings.elecMultiplier > 0 ? doc.settings.elecMultiplier : 200;
    let elecKwh = 0;
    if (elec !== null && elec >= 0.001 && prevMeters.elec !== null) {
      const diff = elec - prevMeters.elec;
      if (diff < 0) {
        warnings.push(
          `Эл.счётчик: показание (${formatRuNum(elec, 3)}) меньше предыдущего (${formatRuNum(prevMeters.elec, 3)})`
        );
      } else {
        elecKwh = Math.round(diff * mult * 100) / 100;
      }
    }

    let gasInM3 = 0;
    if (uzg !== null && uzg > 0 && prevMeters.uzg !== null) {
      const diff = uzg - prevMeters.uzg;
      if (diff < 0) {
        warnings.push(
          `УЗГ: показание (${formatRuNum(uzg, 1)}) меньше предыдущего (${formatRuNum(prevMeters.uzg, 1)})`
        );
      } else if (diff >= 1) {
        gasInM3 = Math.round(diff * 100) / 100;
      }
    }

    const soldTotalM3 =
      Math.round(((cash ?? 0) + (bank ?? 0) + (fuel ?? 0) + (stmt ?? 0)) * 100) / 100;
    const ure = soldTotalM3 > 0 ? Math.round((elecKwh / soldTotalM3) * 1000) / 1000 : 0;
    const prod = kuTotalMin > 0 ? Math.round(soldTotalM3 / (kuTotalMin / 60)) : 0;
    const imbalanceM3 = Math.round((gasInM3 - soldTotalM3) * 100) / 100;
    const imbalancePct = soldTotalM3 > 0 ? imbalanceM3 / soldTotalM3 : 0;
    const imbalanceSignal: 'green' | 'red' =
      imbalanceM3 <= doc.settings.imbalanceGreenMaxM3 ? 'green' : 'red';

    return {
      ku1,
      ku2,
      ku3,
      elec,
      uzg,
      vehicles: vehicles !== null ? Math.max(0, Math.round(vehicles)) : null,
      cash,
      bank,
      fuel,
      stmt,
      ku1Delta,
      ku2Delta,
      ku3Delta,
      kuTotalMin,
      elecKwh,
      gasInM3,
      soldTotalM3,
      ure,
      prod,
      imbalanceM3,
      imbalancePct,
      imbalanceSignal,
      warnings,
    };
  }, [
    bankRaw,
    cashRaw,
    doc.settings.elecMultiplier,
    doc.settings.imbalanceGreenMaxM3,
    elecRaw,
    fuelRaw,
    ku1Raw,
    ku2Raw,
    ku3Raw,
    prevMeters,
    stmtRaw,
    uzgRaw,
    vehiclesRaw,
  ]);

  const handleOneClickShelfSync = async () => {
    setIsSyncingShelf(true);
    setShelfMsg(null);
    try {
      const cfg = doc.settings.shelfConfig;
      const reportCode =
        cfg.reportCode && cfg.reportCode !== 'ReportSale' ? cfg.reportCode : 'ReportSaleReturn';
      const shiftWindow = getShiftWindowBounds(isoDate, shiftKind, cfg);

      const bundle = await fetchShelfShiftRealizationFromServer({
        window: shiftWindow,
        reportCode,
        product: cfg.productCode || '-1',
        payment: cfg.paymentCode || '-1',
      });

      const parsed = parseShelfShiftBundles([bundle], cfg);
      const matched =
        parsed.shifts.find((s) => s.isoDate === isoDate && s.shiftKind === shiftKind) ||
        parsed.shifts[0];

      if (!matched) {
        const diag = summarizeShelfBundleDiagnostics(bundle);
        setShelfMsg({
          type: 'err',
          text: `В Shelf не найдено заправок за смену (${diag}).`,
        });
        return;
      }

      setVehiclesRaw(String(matched.vehiclesCount));
      setCashRaw(formatRuNum(matched.soldCashM3, 2, true));
      setBankRaw(formatRuNum(matched.soldBankM3, 2, true));
      setFuelRaw(formatRuNum(matched.soldFuelCardM3, 2, true));
      setStmtRaw(formatRuNum(matched.soldStatementM3, 2, true));
      setRealizationSource('shelf');
      setRealizationSyncedAt(new Date().toISOString());

      const totalPulled =
        matched.soldCashM3 + matched.soldBankM3 + matched.soldFuelCardM3 + matched.soldStatementM3;
      if (parsed.unmatchedLabels.length > 0) {
        const extraM3 = Object.values(matched.unmatchedPayments).reduce(
          (acc, item) => acc + item.volumeM3,
          0
        );
        setShelfMsg({
          type: 'err',
          text: `Подтянуто ${matched.vehiclesCount} авто (${formatRuNum(totalPulled, 2)} м³), прочие оплаты (${formatRuNum(extraM3, 2)} м³): ${parsed.unmatchedLabels.join(', ')}. При необходимости откройте расширенное окно Shelf.`,
        });
      } else {
        setShelfMsg({
          type: 'ok',
          text: `Подтянуто из Shelf: ${matched.vehiclesCount} авто · ${formatRuNum(totalPulled, 2)} м³. Нажмите «Сохранить смену».`,
        });
      }
    } catch (err) {
      setShelfMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Не удалось загрузить реализацию из Shelf.',
      });
    } finally {
      setIsSyncingShelf(false);
    }
  };

  const handleOneClickSkuSync = async () => {
    setIsSyncingSku(true);
    setSkuMsg(null);
    try {
      const res = await pollSkuCompressorsOnServer();
      const onlineParts: string[] = [];
      const offlineParts: string[] = [];

      for (const snap of res.results) {
        const label = snap.unitId === 'ku1' ? 'КУ 1' : snap.unitId === 'ku2' ? 'КУ 2' : 'КУ 3';
        if (snap.online && snap.readingMin !== null) {
          const formatted = formatMeterHM(snap.readingMin);
          if (snap.unitId === 'ku1') setKu1Raw(formatted);
          if (snap.unitId === 'ku2') setKu2Raw(formatted);
          if (snap.unitId === 'ku3') setKu3Raw(formatted);
          onlineParts.push(`${label}: ${formatted}`);
        } else {
          offlineParts.push(`${label} (${snap.error || 'нет ответа'})`);
        }
      }

      if (onlineParts.length > 0) {
        setKuSource('sku_live');
        setKuSyncedAt(res.polledAt || new Date().toISOString());
        setSkuMsg({
          type: offlineParts.length > 0 ? 'err' : 'ok',
          text:
            offlineParts.length > 0
              ? `Снято: ${onlineParts.join(', ')}. Без ответа: ${offlineParts.join('; ')}.`
              : `Снято с СКУ: ${onlineParts.join(' · ')}. Нажмите «Сохранить смену».`,
        });
      } else {
        setSkuMsg({
          type: 'err',
          text: `СКУ не ответили по TCP :1966 (${offlineParts.join('; ') || 'проверьте сеть 192.168.3.0/24'}). Можно загрузить kompressor_watch.csv через «Окно СКУ».`,
        });
      }
    } catch (err) {
      setSkuMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Ошибка опроса компрессоров СКУ.',
      });
    } finally {
      setIsSyncingSku(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    try {
      const entry: EquipmentShiftEntry = {
        id:
          existingEntry?.id ||
          `${isoDate}_${shiftKind === '00:00 - 08:00' ? '00-08' : shiftKind}`,
        isoDate,
        shiftKind,
        machinist: machinist.trim(),
        filler: filler.trim(),
        ku1ReadingMin: live.ku1,
        ku2ReadingMin: live.ku2,
        ku3ReadingMin: live.ku3,
        elecReading: live.elec,
        vehiclesCount: live.vehicles,
        soldCashM3: live.cash,
        soldBankM3: live.bank,
        soldFuelCardM3: live.fuel,
        soldStatementM3: live.stmt,
        uzgDirectM3: live.uzg,
        realizationSource,
        realizationSyncedAt,
        kuSource,
        kuSyncedAt,
      };
      const ok = await onSaveShift(entry);
      if (ok) {
        onClose();
      }
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="bg-white dark:bg-[#1B1F24] border-2 border-[#E6C800] rounded-xl overflow-hidden shadow-sm">
      {/* Header */}
      <div className="px-4 sm:px-5 py-3 bg-[#FDF8D6] dark:bg-[#2E2B14] border-b border-[#E6C800]/60 dark:border-[#E6C800]/30 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <ClipboardCheck className="w-4 h-4 text-[#9A7B00] dark:text-[#E6C800] shrink-0" />
          <div>
            <h2 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
              Сдать смену — быстрый ввод показаний
            </h2>
            <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
              Все поля текущей смены на одном экране · Автоподтяжка реализации из Shelf в 1 клик
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] bg-white/80 dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md"
        >
          <X className="w-3.5 h-3.5" />
          Свернуть к таблице
        </button>
      </div>

      <form onSubmit={handleSubmit} className="p-4 sm:p-5 space-y-4">
        {/* Step 1: Shift Selector */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#D4DAE1] dark:border-[#2B313A]">
          <div className="flex flex-wrap items-center gap-2">
            {presetOptions.map((opt) => {
              const active = opt.isoDate === isoDate && opt.shiftKind === shiftKind;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setIsoDate(opt.isoDate);
                    setShiftKind(opt.shiftKind);
                  }}
                  className={`px-3 py-1.5 rounded-md border text-xs transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#E6C800] text-[#121417] font-semibold border-[#E6C800]'
                      : 'bg-[#F4F5F7] dark:bg-[#23282F] text-[#5B6470] dark:text-[#A7B0BA] border-[#D4DAE1] dark:border-[#3A414B] hover:text-[#121417] dark:hover:text-[#F3F5F7]'
                  }`}
                >
                  <span>{opt.label}</span>
                  <span className="ml-1.5 text-[10px] opacity-75 font-mono">{opt.sublabel}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            <input
              type="date"
              aria-label="Дата смены"
              value={isoDate}
              min={canEditAllDays ? undefined : operatorRange.minIso}
              max={canEditAllDays ? undefined : operatorRange.maxIso}
              onChange={(e) => setIsoDate(e.target.value)}
              className="px-2.5 py-1.5 text-xs font-mono bg-[#F4F5F7] dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md"
            />
            <select
              aria-label="Тип смены"
              value={shiftKind}
              onChange={(e) => setShiftKind(e.target.value as EquipmentShiftKind)}
              className="px-2.5 py-1.5 text-xs bg-[#F4F5F7] dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md"
            >
              <option value="day">день</option>
              <option value="night">ночь</option>
              <option value="00:00 - 08:00">00:00 - 08:00</option>
            </select>
          </div>
        </div>

        {/* Personnel + Meters Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left column: Staff & Counters */}
          <div className="lg:col-span-7 space-y-4">
            {/* Staff */}
            {plannedCrew?.hasSchedule && (plannedCrew.plannedMachinist || plannedCrew.plannedFiller) && (() => {
              const machDiff =
                Boolean(plannedCrew.plannedMachinist) &&
                Boolean(machinist.trim()) &&
                machinist.trim().toLowerCase() !== plannedCrew.plannedMachinist.toLowerCase();
              const fillDiff =
                Boolean(plannedCrew.plannedFiller) &&
                Boolean(filler.trim()) &&
                filler.trim().toLowerCase() !== plannedCrew.plannedFiller.toLowerCase();
              const isSubstitution = machDiff || fillDiff;
              return (
                <div
                  className={`rounded-md px-3 py-2 border text-[11px] flex flex-wrap items-center justify-between gap-2 ${
                    isSubstitution
                      ? 'bg-[#FFFBEB] dark:bg-[#2B2412] border-[#D97706]/45 text-[#92400E] dark:text-[#FCD34D]'
                      : 'bg-[#F4F5F7] dark:bg-[#23282F] border-[#D4DAE1] dark:border-[#3A414B] text-[#5B6470] dark:text-[#A7B0BA]'
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <CalendarClock className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      По графику:{' '}
                      <strong className="text-[#121417] dark:text-[#F3F5F7]">
                        {plannedCrew.plannedMachinist || '—'}
                      </strong>
                      {' / '}
                      <strong className="text-[#121417] dark:text-[#F3F5F7]">
                        {plannedCrew.plannedFiller || '—'}
                      </strong>
                      {isSubstitution && ' · Замена по графику'}
                    </span>
                  </div>
                  {(isSubstitution || !machinist.trim() || !filler.trim()) && (
                    <button
                      type="button"
                      onClick={() => {
                        if (plannedCrew.plannedMachinist) setMachinist(plannedCrew.plannedMachinist);
                        if (plannedCrew.plannedFiller) setFiller(plannedCrew.plannedFiller);
                      }}
                      className="text-[11px] font-semibold text-[#121417] dark:text-[#E6C800] hover:underline whitespace-nowrap shrink-0"
                    >
                      Подставить по графику
                    </button>
                  )}
                </div>
              );
            })()}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1 text-xs">
                <span className="block font-medium text-[#5B6470] dark:text-[#A7B0BA]">
                  Фамилия машиниста
                </span>
                <PersonnelCombobox
                  value={machinist}
                  options={doc.settings.machinists}
                  dismissedOptions={doc.settings.dismissedMachinists}
                  placeholder="Выберите или введите"
                  variant="form"
                  onCommit={setMachinist}
                />
              </div>

              <div className="space-y-1 text-xs">
                <span className="block font-medium text-[#5B6470] dark:text-[#A7B0BA]">
                  Фамилия наполнителя
                </span>
                <PersonnelCombobox
                  value={filler}
                  options={doc.settings.fillers}
                  dismissedOptions={doc.settings.dismissedFillers}
                  placeholder="Выберите или введите"
                  variant="form"
                  onCommit={setFiller}
                />
              </div>
            </div>

            {/* Compressor meters KU 1, 2, 3 */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-semibold text-[#121417] dark:text-[#F3F5F7]">
                    Счётчики компрессоров (КУ)
                  </span>
                  {(kuSource === 'sku_live' || kuSource === 'sku_csv') && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0369A1] dark:text-[#38BDF8]">
                      <CheckCircle2 className="w-3 h-3" />
                      {kuSource === 'sku_live' ? 'из СКУ' : 'из CSV СКУ'}
                    </span>
                  )}
                </div>
                <div className="inline-flex items-center gap-2">
                  <button
                    type="button"
                    disabled={isSyncingSku}
                    onClick={() => void handleOneClickSkuSync()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold bg-[#E0F2FE] dark:bg-[#162A40] text-[#0369A1] dark:text-[#7DD3FC] border border-[#93C5FD] dark:border-[#264B73] hover:bg-[#BAE6FD] dark:hover:bg-[#1E3A5F] rounded-md transition-colors disabled:opacity-50"
                  >
                    {isSyncingSku ? (
                      <RefreshCw className="w-3 h-3 animate-spin" />
                    ) : (
                      <Cpu className="w-3 h-3" />
                    )}
                    {isSyncingSku ? 'Опрос СКУ...' : 'Снять с СКУ'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenFullSkuModal({ isoDate, shiftKind })}
                    className="text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] underline-offset-2 hover:underline"
                  >
                    Окно СКУ / CSV
                  </button>
                </div>
              </div>

              {skuMsg && (
                <div
                  className={`rounded-md px-2.5 py-1.5 text-[11px] border ${
                    skuMsg.type === 'ok'
                      ? 'bg-[#E0F2FE]/70 dark:bg-[#13263A] border-[#7DD3FC]/70 dark:border-[#1E446B] text-[#0C4A6E] dark:text-[#BAE6FD]'
                      : 'bg-[#FFFBEB] dark:bg-[#2B2412] border-[#D97706]/45 text-[#92400E] dark:text-[#FCD34D]'
                  }`}
                >
                  {skuMsg.text}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {[
                  {
                    label: 'КУ 1 (ЧЧЧЧЧ:ММ)',
                    val: ku1Raw,
                    setVal: (v: string) => {
                      setKu1Raw(v);
                      setKuSource('manual');
                    },
                    prev: prevMeters.ku1,
                    delta: live.ku1Delta,
                  },
                  {
                    label: 'КУ 2 (ЧЧЧЧЧ:ММ)',
                    val: ku2Raw,
                    setVal: (v: string) => {
                      setKu2Raw(v);
                      setKuSource('manual');
                    },
                    prev: prevMeters.ku2,
                    delta: live.ku2Delta,
                  },
                  {
                    label: 'КУ 3 (ЧЧЧЧЧ:ММ)',
                    val: ku3Raw,
                    setVal: (v: string) => {
                      setKu3Raw(v);
                      setKuSource('manual');
                    },
                    prev: prevMeters.ku3,
                    delta: live.ku3Delta,
                  },
                ].map((ku) => (
                  <label key={ku.label} className="space-y-1 text-xs">
                    <span className="font-medium text-[#5B6470] dark:text-[#A7B0BA]">{ku.label}</span>
                    <input
                      type="text"
                      value={ku.val}
                      onChange={(e) => ku.setVal(e.target.value)}
                      placeholder={ku.prev !== null ? formatMeterHM(ku.prev) : '0:00'}
                      className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-[#FDF8D6]/60 dark:bg-[#2E2B14]/70 text-[#121417] dark:text-[#F3F5F7] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md outline-none focus:border-[#E6C800]"
                    />
                    <span className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                      <span>Пред: {ku.prev !== null ? formatMeterHM(ku.prev) : '—'}</span>
                      {ku.delta !== null && (
                        <span className="text-[#2E8B3C] dark:text-[#46B958] font-medium">
                          +{formatDurationHMS(ku.delta)}
                        </span>
                      )}
                    </span>
                  </label>
                ))}
              </div>
            </div>

            {/* Electricity & UZG */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1 text-xs">
                <span className="font-medium text-[#5B6470] dark:text-[#A7B0BA]">
                  Счётчик эл.энергии (кВт·ч ×{doc.settings.elecMultiplier})
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={elecRaw}
                  onChange={(e) => setElecRaw(e.target.value)}
                  placeholder={prevMeters.elec !== null ? formatRuNum(prevMeters.elec, 3, true) : '0,000'}
                  className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-[#FDF8D6]/60 dark:bg-[#2E2B14]/70 text-[#121417] dark:text-[#F3F5F7] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md outline-none focus:border-[#E6C800]"
                />
                <span className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                  <span>
                    Пред: {prevMeters.elec !== null ? formatRuNum(prevMeters.elec, 3, true) : '—'}
                  </span>
                  <span className="text-[#121417] dark:text-[#F3F5F7] font-medium">
                    Расход: {formatRuNum(live.elecKwh, 1)} кВт·ч
                  </span>
                </span>
              </label>

              <label className="space-y-1 text-xs">
                <span className="font-medium text-[#5B6470] dark:text-[#A7B0BA]">
                  УЗГ прямой, м³ (вход газа)
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={uzgRaw}
                  onChange={(e) => setUzgRaw(e.target.value)}
                  placeholder={prevMeters.uzg !== null ? formatRuNum(prevMeters.uzg, 1, true) : '0,0'}
                  className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-[#FDF8D6]/60 dark:bg-[#2E2B14]/70 text-[#121417] dark:text-[#F3F5F7] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md outline-none focus:border-[#E6C800]"
                />
                <span className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                  <span>
                    Пред: {prevMeters.uzg !== null ? formatRuNum(prevMeters.uzg, 1, true) : '—'}
                  </span>
                  <span className="text-[#121417] dark:text-[#F3F5F7] font-medium">
                    Приход: {formatRuNum(live.gasInM3, 1)} м³
                  </span>
                </span>
              </label>
            </div>
          </div>

          {/* Right column: Realization + 1-click Shelf Sync */}
          <div className="lg:col-span-5 bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                  Реализация за смену
                </h3>
                <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                  {isoToRuDate(isoDate)} · {shiftKindLabel(shiftKind)}
                </p>
              </div>
              <button
                type="button"
                disabled={!shelfConfigured || isSyncingShelf}
                onClick={() => void handleOneClickShelfSync()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#2E8B3C] hover:bg-[#257331] rounded-md disabled:opacity-50 transition-colors whitespace-nowrap"
                title={
                  shelfConfigured
                    ? 'Сразу загрузить заправки и м³ из Shelf за эту смену'
                    : 'Настройте SHELF_LOGIN и SHELF_PASSWORD в .env'
                }
              >
                {isSyncingShelf ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CloudDownload className="w-3.5 h-3.5" />
                )}
                {isSyncingShelf ? 'Загрузка...' : 'Из Shelf в 1 клик'}
              </button>
            </div>

            {shelfMsg && (
              <div
                className={`text-[11px] rounded-md px-2.5 py-2 border flex items-start justify-between gap-2 ${
                  shelfMsg.type === 'err'
                    ? 'bg-[#FEF2F2] dark:bg-[#2A1519] border-[#DC2626]/50 text-[#DC2626] dark:text-[#FCA5A5]'
                    : 'bg-[#EDF7EF] dark:bg-[#16291A] border-[#2E8B3C]/50 text-[#2E8B3C] dark:text-[#46B958]'
                }`}
              >
                <span>{shelfMsg.text}</span>
                {shelfMsg.type === 'err' && (
                  <button
                    type="button"
                    onClick={() => onOpenFullShelfModal({ isoDate, shiftKind })}
                    className="underline font-semibold shrink-0"
                  >
                    Открыть Shelf
                  </button>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              <label className="space-y-1 text-xs">
                <span className="text-[#5B6470] dark:text-[#A7B0BA] text-[11px]">Авто, ед.</span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={vehiclesRaw}
                  onChange={(e) => {
                    setVehiclesRaw(e.target.value);
                    setRealizationSource('manual');
                  }}
                  placeholder="0"
                  className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md outline-none focus:border-[#E6C800]"
                />
              </label>

              <label className="space-y-1 text-xs">
                <span className="text-[#5B6470] dark:text-[#A7B0BA] text-[11px]">Наличка, м³</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={cashRaw}
                  onChange={(e) => {
                    setCashRaw(e.target.value);
                    setRealizationSource('manual');
                  }}
                  placeholder="0,00"
                  className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md outline-none focus:border-[#E6C800]"
                />
              </label>

              <label className="space-y-1 text-xs">
                <span className="text-[#5B6470] dark:text-[#A7B0BA] text-[11px]">Банковская, м³</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={bankRaw}
                  onChange={(e) => {
                    setBankRaw(e.target.value);
                    setRealizationSource('manual');
                  }}
                  placeholder="0,00"
                  className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md outline-none focus:border-[#E6C800]"
                />
              </label>

              <label className="space-y-1 text-xs">
                <span className="text-[#5B6470] dark:text-[#A7B0BA] text-[11px]">Топливная, м³</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={fuelRaw}
                  onChange={(e) => {
                    setFuelRaw(e.target.value);
                    setRealizationSource('manual');
                  }}
                  placeholder="0,00"
                  className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md outline-none focus:border-[#E6C800]"
                />
              </label>

              <label className="space-y-1 text-xs">
                <span className="text-[#5B6470] dark:text-[#A7B0BA] text-[11px]">Ведомость, м³</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={stmtRaw}
                  onChange={(e) => {
                    setStmtRaw(e.target.value);
                    setRealizationSource('manual');
                  }}
                  placeholder="0,00"
                  className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md outline-none focus:border-[#E6C800]"
                />
              </label>

              <div className="space-y-1 text-xs">
                <span className="text-[#5B6470] dark:text-[#A7B0BA] text-[11px]">Итого м³</span>
                <div className="px-2.5 py-1.5 text-xs font-mono tabular-nums font-bold text-[#121417] dark:text-[#F3F5F7] bg-[#ECEFF2] dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md">
                  {formatRuNum(live.soldTotalM3, 2, true)}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Live Warnings */}
        {live.warnings.length > 0 && (
          <div className="bg-[#FEF2F2] dark:bg-[#2A1519] border border-[#DC2626]/60 rounded-lg px-3.5 py-2.5 space-y-1">
            {live.warnings.map((w) => (
              <div
                key={w}
                className="flex items-center gap-2 text-xs text-[#DC2626] dark:text-[#FCA5A5] font-medium"
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>{w}</span>
              </div>
            ))}
          </div>
        )}

        {/* Calculated Preview Bar + Save CTA */}
        <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-[#D4DAE1] dark:border-[#2B313A]">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
            <div>
              <span className="text-[#5B6470] dark:text-[#A7B0BA] mr-1.5">СКУ всего:</span>
              <strong className="font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                {formatDurationHMS(live.kuTotalMin)}
              </strong>
            </div>
            <div>
              <span className="text-[#5B6470] dark:text-[#A7B0BA] mr-1.5">УРЭ:</span>
              <strong className="font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                {formatRuNum(live.ure, 3)}
              </strong>
            </div>
            <div>
              <span className="text-[#5B6470] dark:text-[#A7B0BA] mr-1.5">Произв.:</span>
              <strong className="font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                {live.prod} м³/ч
              </strong>
            </div>
            <div className="inline-flex items-center gap-1.5">
              <span className="text-[#5B6470] dark:text-[#A7B0BA]">Расбаланс:</span>
              <strong
                className={`font-mono tabular-nums ${
                  live.imbalanceSignal === 'green'
                    ? 'text-[#2E8B3C] dark:text-[#46B958]'
                    : 'text-[#DC2626] dark:text-[#F87171]'
                }`}
              >
                {Math.round(live.imbalanceM3)} м³ ({formatRuPercent(live.imbalancePct)})
              </strong>
              <CheckCircle2
                className={`w-3.5 h-3.5 ${
                  live.imbalanceSignal === 'green'
                    ? 'text-[#2E8B3C] dark:text-[#46B958]'
                    : 'text-[#DC2626] dark:text-[#F87171]'
                }`}
              />
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA] bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md hover:text-[#121417] dark:hover:text-[#F3F5F7] whitespace-nowrap"
            >
              Отмена
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#E6C800] text-[#121417] hover:bg-[#F2D829] rounded-md disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <Check className="w-4 h-4" />
              {isSaving ? 'Сохранение...' : 'Сохранить смену'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
