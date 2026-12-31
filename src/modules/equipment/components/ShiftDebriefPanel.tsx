import React from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Minus,
} from 'lucide-react';
import { EquipmentDensityControlState } from '../types';
import { ShiftDebrief } from '../analyticsEngine';
import {
  computeDensityMetrics,
  createDefaultDensityControlState,
  DEFAULT_DENSITY_CONTROL_SETTINGS,
  resolveDispenserDensityAt,
} from '../densityEngine';
import { formatMeterHM, formatRuNum } from '../formulaEngine';
import { useTheme } from '../../../lib/theme';
import { SpeedometerGauge } from './SpeedometerGauge';

interface ShiftDebriefPanelProps {
  debrief: ShiftDebrief;
  imbalanceGreenMaxM3: number;
  densityControl?: EquipmentDensityControlState;
  onSelectShift: (shiftId: string) => void;
  onOpenJournal?: () => void;
  onOpenDensity?: () => void;
}

function fmtInt(n: number): string {
  if (!Number.isFinite(n)) return '0';
  return Math.round(n).toLocaleString('ru-RU');
}

function fmtSignedInt(n: number): string {
  const r = Math.round(n);
  return `${r > 0 ? '+' : ''}${r.toLocaleString('ru-RU')}`;
}

function fmtSignedPct(n: number, decimals = 1): string {
  return `${n > 0 ? '+' : ''}${n.toFixed(decimals).replace('.', ',')}%`;
}

const MiniDelta: React.FC<{ pct: number | null; higherIsBetter: boolean }> = ({
  pct,
  higherIsBetter,
}) => {
  if (pct === null) return null;
  const neutral = Math.abs(pct) < 0.5;
  const good = neutral ? null : higherIsBetter ? pct > 0 : pct < 0;
  const tone = neutral
    ? 'text-[#5B6470] dark:text-[#A7B0BA]'
    : good
      ? 'text-[#2E8B3C] dark:text-[#46B958]'
      : 'text-[#DC2626] dark:text-[#F87171]';
  const Icon = neutral ? Minus : pct > 0 ? ArrowUpRight : ArrowDownRight;

  return (
    <span className={`inline-flex items-center gap-0.5 text-[11px] font-mono tabular-nums font-semibold ${tone}`}>
      <Icon className="w-3 h-3 shrink-0" aria-hidden="true" />
      {fmtSignedPct(pct, 1)}
    </span>
  );
};

export const ShiftDebriefPanel: React.FC<ShiftDebriefPanelProps> = ({
  debrief,
  imbalanceGreenMaxM3,
  densityControl,
  onSelectShift,
  onOpenJournal,
  onOpenDensity,
}) => {
  const { isDark } = useTheme();
  const { shift, baseline, deltas } = debrief;
  const vehicles = shift.entry.vehiclesCount ?? 0;
  const avgFill = vehicles > 0 ? shift.soldTotalM3 / vehicles : 0;
  const imbPct = shift.imbalancePct * 100;
  const imbGood = shift.imbalanceSignal === 'green';

  const densityState = densityControl || createDefaultDensityControlState();
  const dSettings = densityState.settings || DEFAULT_DENSITY_CONTROL_SETTINGS;
  const shiftTime = shift.entry.shiftKind === 'day' ? '08:10' : '20:10';
  const resolvedDisp = resolveDispenserDensityAt(
    shift.isoDate,
    shiftTime,
    densityState.dispenserHistory || [],
    densityState.currentDispenserDensity
  );
  const serverOverride = densityState.serverShiftComputed?.[shift.id];
  const shiftDensity = computeDensityMetrics(
    {
      uzgStartM3: shift.gasInShiftM3 > 0 ? 0 : null,
      uzgEndM3: shift.gasInShiftM3 > 0 ? shift.gasInShiftM3 : null,
      soldM3: shift.soldTotalM3 > 0 ? shift.soldTotalM3 : null,
      dispenserDensity: resolvedDisp.density,
    },
    dSettings,
    serverOverride
  );

  // Speedometer scales
  const imbMin = -12;
  const imbMax = 4;
  const greenMin = Math.min(dSettings.greenMinPct, dSettings.greenMaxPct);
  const greenMax = Math.max(dSettings.greenMinPct, dSettings.greenMaxPct);
  const yellowMargin = Math.max(1, dSettings.yellowMarginPct);

  const imbZones = [
    { from: imbMin, to: greenMin - yellowMargin, colorLight: '#DC2626', colorDark: '#F87171' },
    { from: greenMin - yellowMargin, to: greenMin, colorLight: '#D97706', colorDark: '#E6C800' },
    { from: greenMin, to: greenMax, colorLight: '#2E8B3C', colorDark: '#46B958' },
    { from: greenMax, to: greenMax + yellowMargin, colorLight: '#D97706', colorDark: '#E6C800' },
    { from: greenMax + yellowMargin, to: imbMax, colorLight: '#DC2626', colorDark: '#F87171' },
  ];

  // URE speedometer range centered around comparable baseline or 0.23
  const ureBase = baseline && baseline.avgUre > 0 ? baseline.avgUre : 0.23;
  const ureMin = Math.max(0.08, Number((ureBase * 0.65).toFixed(2)));
  const ureMax = Math.max(
    Number((ureBase * 1.4).toFixed(2)),
    shift.ureKwhPerM3 > 0 ? Number((shift.ureKwhPerM3 * 1.15).toFixed(2)) : 0.34
  );
  const ureGreenEnd = Number((ureBase * 1.03).toFixed(3));
  const ureWarnEnd = Number((ureBase * 1.12).toFixed(3));
  const ureZones = [
    { from: ureMin, to: ureGreenEnd, colorLight: '#2E8B3C', colorDark: '#46B958' },
    { from: ureGreenEnd, to: ureWarnEnd, colorLight: '#D97706', colorDark: '#E6C800' },
    { from: ureWarnEnd, to: ureMax, colorLight: '#DC2626', colorDark: '#F87171' },
  ];

  const ureTone: 'good' | 'warn' | 'bad' | 'neutral' =
    shift.ureKwhPerM3 <= 0
      ? 'neutral'
      : shift.ureKwhPerM3 <= ureGreenEnd
        ? 'good'
        : shift.ureKwhPerM3 <= ureWarnEnd
          ? 'warn'
          : 'bad';
  const ureStatusLabel =
    ureTone === 'neutral'
      ? 'Нет данных'
      : ureTone === 'good'
        ? deltas.urePct !== null && deltas.urePct <= -2
          ? 'Экономичнее ср.'
          : 'В норме'
        : ureTone === 'warn'
          ? 'Выше среднего'
          : 'Перерасход';

  const densityTone =
    shiftDensity.trafficLight === 'green'
      ? 'text-[#2E8B3C] dark:text-[#46B958]'
      : shiftDensity.trafficLight === 'yellow'
        ? 'text-[#B8860B] dark:text-[#E6C800]'
        : shiftDensity.trafficLight === 'red'
          ? 'text-[#DC2626] dark:text-[#F87171]'
          : 'text-[#5B6470] dark:text-[#A7B0BA]';

  const densityStatusText =
    shiftDensity.trafficLight === 'green'
      ? 'В коридоре'
      : shiftDensity.trafficLight === 'yellow'
        ? 'На границе'
        : shiftDensity.trafficLight === 'red'
          ? 'Вне нормы'
          : 'Нет расчёта';

  const verdictTone =
    debrief.verdict === 'ok'
      ? 'text-[#2E8B3C] dark:text-[#46B958]'
      : debrief.verdict === 'warn'
        ? 'text-[#B8860B] dark:text-[#E6C800]'
        : 'text-[#DC2626] dark:text-[#F87171]';

  const kuMeters = [
    shift.entry.ku1ReadingMin,
    shift.entry.ku2ReadingMin,
    shift.entry.ku3ReadingMin,
  ];

  const verdictBannerClass =
    debrief.verdict === 'ok'
      ? 'glass-banner-ok'
      : debrief.verdict === 'warn'
        ? 'glass-banner-warn'
        : 'glass-banner-danger';

  const verdictIconBg =
    debrief.verdict === 'ok'
      ? 'bg-[#2E8B3C]/12 dark:bg-[#46B958]/16'
      : debrief.verdict === 'warn'
        ? 'bg-[#D97706]/14 dark:bg-[#E6C800]/16'
        : 'bg-[#DC2626]/12 dark:bg-[#F87171]/16';

  return (
    <div className="space-y-3.5">
      {/* Compact 1-Line Shift Verdict Strip (Tinted Glass Banner) */}
      <section className={`${verdictBannerClass} rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3`}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className={`w-7 h-7 rounded-xl inline-flex items-center justify-center shrink-0 ${verdictIconBg}`}>
              {debrief.verdict === 'ok' ? (
                <CheckCircle2 className={`w-4 h-4 shrink-0 ${verdictTone}`} aria-hidden="true" />
              ) : (
                <AlertTriangle className={`w-4 h-4 shrink-0 ${verdictTone}`} aria-hidden="true" />
              )}
            </span>
            <span className="text-xs font-bold text-[#121417] dark:text-[#F3F5F7]">
              {debrief.verdictTitle}
            </span>
          </div>

          <span className="text-[#1E293B]/15 dark:text-white/15 hidden sm:inline" aria-hidden="true">
            |
          </span>

          <div className="text-xs text-[#5B6470] dark:text-[#A7B0BA] truncate">
            <span>
              Машинист:{' '}
              <strong className="font-medium text-[#121417] dark:text-[#F3F5F7]">
                {shift.entry.machinist.trim() || '—'}
              </strong>
            </span>
            <span aria-hidden="true"> · </span>
            <span>
              Наполнитель:{' '}
              <strong className="font-medium text-[#121417] dark:text-[#F3F5F7]">
                {shift.entry.filler.trim() || '—'}
              </strong>
            </span>
            {baseline && (
              <>
                <span aria-hidden="true"> · </span>
                <span>база: {baseline.label}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {debrief.attentionPoints.length > 0 && (
            <span className="text-xs font-medium text-[#DC2626] dark:text-[#F87171] hidden md:inline truncate max-w-[300px]">
              {debrief.attentionPoints[0].title}
            </span>
          )}
          {onOpenJournal && (
            <button
              type="button"
              onClick={onOpenJournal}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#121417] dark:text-[#E6C800] hover:underline whitespace-nowrap shrink-0"
            >
              В журнал
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </section>

      {/* SINGLE-SCREEN COCKPIT: Left 7 cols (КУ 3-col + Speedometers 2-col + УЗГ/Плотность 2-col) | Right 5 cols (Реализация) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 items-stretch">
        {/* LEFT 7 COLS */}
        <div className="xl:col-span-7 flex flex-col gap-3.5">
          {/* 1. Block on 3 columns: Compressors КУ-1, КУ-2, КУ-3 */}
          <section className="glass-card rounded-2xl">
            <div className="px-4 py-2.5 border-b border-[#1E293B]/[0.06] dark:border-white/[0.07] flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-[#121417] dark:text-[#F3F5F7]">
                Компрессоры КУ 1–3
              </span>
              <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                <span>
                  Всего:{' '}
                  <strong className="text-[#121417] dark:text-[#F3F5F7]">
                    {formatRuNum(debrief.kuTotalHours, 1)} ч
                  </strong>
                </span>
                <span>
                  Произв.:{' '}
                  <strong className="text-[#121417] dark:text-[#F3F5F7]">
                    {fmtInt(shift.productivityM3PerH)} м³/ч
                  </strong>
                </span>
                <span
                  className={
                    debrief.kuSpreadPct > 35
                      ? 'text-[#B8860B] dark:text-[#E6C800] font-semibold'
                      : 'text-[#2E8B3C] dark:text-[#46B958]'
                  }
                >
                  разброс {Math.round(debrief.kuSpreadPct)}%
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#1E293B]/[0.06] dark:divide-white/[0.07]">
              {debrief.kuShares.map((k, idx) => {
                const meter = kuMeters[idx];
                const barColor = isDark ? k.colorDark : k.colorLight;
                const isIdle = k.hours <= 0.01;
                return (
                  <div key={k.name} className="px-4 py-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: barColor }}
                          aria-hidden="true"
                        />
                        {k.name.replace('СКУ', 'КУ')}
                      </span>
                      <span className="text-xs font-mono tabular-nums font-semibold text-[#5B6470] dark:text-[#A7B0BA]">
                        {Math.round(k.sharePct)}%
                      </span>
                    </div>

                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-lg font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                        {formatRuNum(k.hours, 1)}{' '}
                        <span className="text-[11px] font-normal text-[#5B6470] dark:text-[#A7B0BA]">
                          ч
                        </span>
                      </span>
                      <span
                        className={`text-[11px] font-medium ${
                          isIdle
                            ? 'text-[#5B6470] dark:text-[#A7B0BA]'
                            : 'text-[#2E8B3C] dark:text-[#46B958]'
                        }`}
                      >
                        {isIdle ? 'Не работал' : 'В работе'}
                      </span>
                    </div>

                    <div className="relative h-2 w-full rounded-full bg-[#1E293B]/[0.07] dark:bg-white/[0.08] overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{ width: `${Math.min(100, k.sharePct)}%`, backgroundColor: barColor }}
                      />
                    </div>

                    <div className="text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA] flex items-center justify-between">
                      <span>Счётчик:</span>
                      <span className="text-[#121417] dark:text-[#F3F5F7]">
                        {meter !== null ? formatMeterHM(meter, true) : '—'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* 2. Block on 2 columns: Speedometer Gauges — Расбаланс газа | Расход энергии (УРЭ) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {/* Speedometer 1: Gas Imbalance */}
            <section className="glass-card rounded-2xl px-4 py-3.5 flex flex-col justify-between">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[#121417] dark:text-[#F3F5F7]">
                  Расбаланс газа
                </span>
                <span className="text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                  порог ≤ {fmtInt(imbalanceGreenMaxM3)} м³
                </span>
              </div>

              <div className="py-1">
                <SpeedometerGauge
                  value={shift.soldTotalM3 > 0 ? imbPct : null}
                  min={imbMin}
                  max={imbMax}
                  zones={imbZones}
                  formattedValue={shift.soldTotalM3 > 0 ? `${formatRuNum(imbPct, 1)}%` : '—'}
                  secondaryValue={`${fmtSignedInt(shift.imbalanceM3)} м³`}
                  statusLabel={
                    shift.soldTotalM3 <= 0
                      ? 'Нет данных'
                      : imbGood
                        ? 'В норме'
                        : 'Превышение'
                  }
                  statusTone={shift.soldTotalM3 <= 0 ? 'neutral' : imbGood ? 'good' : 'bad'}
                  referenceValue={baseline ? baseline.avgImbalancePct : null}
                  referenceLabel={
                    baseline
                      ? `Средняя смена: ${formatRuNum(baseline.avgImbalancePct, 1)}%`
                      : undefined
                  }
                  minLabel="−12%"
                  midLabel="−4%"
                  maxLabel="+4%"
                  size="sm"
                />
              </div>

              <div className="pt-2 border-t border-[#1E293B]/[0.06] dark:border-white/[0.07] flex items-center justify-between text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                <span>Ср. смена: {baseline ? `${fmtSignedInt(baseline.avgImbalanceM3)} м³` : '—'}</span>
                <span>Коридор: {formatRuNum(greenMin, 0)}…{formatRuNum(greenMax, 0)}%</span>
              </div>
            </section>

            {/* Speedometer 2: URE */}
            <section className="glass-card rounded-2xl px-4 py-3.5 flex flex-col justify-between">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[#121417] dark:text-[#F3F5F7]">
                  Расход энергии (УРЭ)
                </span>
                <MiniDelta pct={deltas.urePct} higherIsBetter={false} />
              </div>

              <div className="py-1">
                <SpeedometerGauge
                  value={shift.ureKwhPerM3 > 0 ? shift.ureKwhPerM3 : null}
                  min={ureMin}
                  max={ureMax}
                  zones={ureZones}
                  formattedValue={shift.ureKwhPerM3 > 0 ? formatRuNum(shift.ureKwhPerM3, 3) : '—'}
                  unit="кВт·ч/м³"
                  statusLabel={ureStatusLabel}
                  statusTone={ureTone}
                  referenceValue={baseline && baseline.avgUre > 0 ? baseline.avgUre : null}
                  referenceLabel={
                    baseline && baseline.avgUre > 0
                      ? `Средняя смена: ${formatRuNum(baseline.avgUre, 3)} кВт·ч/м³`
                      : undefined
                  }
                  minLabel={formatRuNum(ureMin, 2)}
                  midLabel={formatRuNum((ureMin + ureMax) / 2, 2)}
                  maxLabel={formatRuNum(ureMax, 2)}
                  size="sm"
                />
              </div>

              <div className="pt-2 border-t border-[#1E293B]/[0.06] dark:border-white/[0.07] flex items-center justify-between text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                <span>Эл.эн.: {fmtInt(shift.elecConsumedKwh)} кВт·ч</span>
                <span>Ср.: {baseline && baseline.avgUre > 0 ? formatRuNum(baseline.avgUre, 3) : '—'}</span>
              </div>
            </section>
          </div>

          {/* 3. Block on 2 columns: Входной газ (УЗГ) | Контроль плотности */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 flex-1">
            {/* Col 1: Input Gas UZG */}
            <section className="glass-card rounded-2xl px-4 py-3.5 flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[#121417] dark:text-[#F3F5F7]">
                  Входной газ (УЗГ)
                </span>
                <span className="text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                  Счётчик: {shift.entry.uzgDirectM3 !== null ? fmtInt(shift.entry.uzgDirectM3) : '—'}
                </span>
              </div>

              <div>
                <div className="text-xl font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                  {fmtInt(shift.gasInShiftM3)}{' '}
                  <span className="text-xs font-normal text-[#5B6470] dark:text-[#A7B0BA]">м³</span>
                </div>
                <div className="mt-1 text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                  УЗГ {fmtInt(shift.gasInShiftM3)} − Реал. {fmtInt(shift.soldTotalM3)} ={' '}
                  <span
                    className={`font-semibold ${
                      imbGood
                        ? 'text-[#2E8B3C] dark:text-[#46B958]'
                        : 'text-[#DC2626] dark:text-[#F87171]'
                    }`}
                  >
                    {fmtSignedInt(shift.imbalanceM3)} м³
                  </span>
                </div>
              </div>
            </section>

            {/* Col 2: Density Control */}
            <section className="glass-card rounded-2xl px-4 py-3.5 flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[#121417] dark:text-[#F3F5F7]">
                  Плотность газа
                </span>
                {onOpenDensity ? (
                  <button
                    type="button"
                    onClick={onOpenDensity}
                    className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#121417] dark:text-[#E6C800] hover:underline whitespace-nowrap"
                  >
                    Контроль
                    <ArrowRight className="w-3 h-3" />
                  </button>
                ) : (
                  <span className={`text-[11px] font-semibold ${densityTone}`}>
                    {densityStatusText}
                  </span>
                )}
              </div>

              <div className="flex items-baseline justify-between gap-2">
                <div>
                  <div className="text-xl font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                    {formatRuNum(resolvedDisp.density, 3)}{' '}
                    <span className="text-xs font-normal text-[#5B6470] dark:text-[#A7B0BA]">
                      кг/м³
                    </span>
                  </div>
                  <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                    На колонках ·{' '}
                    <span className={`font-semibold ${densityTone}`}>{densityStatusText}</span>
                  </div>
                </div>

                <div className="text-right font-mono tabular-nums text-[11px] space-y-0.5">
                  <div className="text-[#5B6470] dark:text-[#A7B0BA]">
                    Факт:{' '}
                    <strong className="text-[#121417] dark:text-[#F3F5F7]">
                      {shiftDensity.realDensity !== null
                        ? formatRuNum(shiftDensity.realDensity, 3)
                        : '—'}
                    </strong>
                  </div>
                  {shiftDensity.recommendedDensity !== null && (
                    <div className="text-[#5B6470] dark:text-[#A7B0BA]">
                      Рек.:{' '}
                      <strong className="text-[#2E8B3C] dark:text-[#46B958]">
                        {formatRuNum(shiftDensity.recommendedDensity, 3)}
                      </strong>
                    </div>
                  )}
                </div>
              </div>
            </section>
          </div>
        </div>

        {/* RIGHT 5 COLS: Реализация и выводы смены */}
        <section className="xl:col-span-5 glass-card rounded-2xl p-4 flex flex-col justify-between gap-3">
          {/* Header + Main Realization Numbers */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                Реализация за смену
              </h3>
              <MiniDelta pct={deltas.soldPct} higherIsBetter={true} />
            </div>

            <div className="grid grid-cols-2 gap-3 pb-3 border-b border-[#1E293B]/[0.06] dark:border-white/[0.07]">
              <div>
                <div className="text-2xl font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                  {fmtInt(shift.soldTotalM3)}{' '}
                  <span className="text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA]">м³</span>
                </div>
                <div className="text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                  {baseline ? `ср. смена ${fmtInt(baseline.avgSoldM3)} м³` : 'Итого за смену'}
                </div>
              </div>

              <div className="text-right">
                <div className="text-2xl font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                  {fmtInt(vehicles)}{' '}
                  <span className="text-xs font-medium text-[#5B6470] dark:text-[#A7B0BA]">
                    авто
                  </span>
                </div>
                <div className="text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                  ср. чек {formatRuNum(avgFill, 1)} м³
                </div>
              </div>
            </div>

            {/* Payments Breakdown */}
            <div className="space-y-2">
              <div className="h-2.5 w-full rounded-full overflow-hidden flex bg-[#1E293B]/[0.07] dark:bg-white/[0.08]">
                {debrief.payments.map((p) =>
                  p.sharePct > 0.2 ? (
                    <div
                      key={p.key}
                      style={{
                        width: `${p.sharePct}%`,
                        backgroundColor: isDark ? p.colorDark : p.colorLight,
                      }}
                      title={`${p.label}: ${fmtInt(p.soldM3)} м³ (${formatRuNum(p.sharePct, 1)}%)`}
                    />
                  ) : null
                )}
              </div>

              <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
                {debrief.payments.map((p) => (
                  <div key={p.key} className="flex items-center justify-between gap-1.5">
                    <span className="inline-flex items-center gap-1.5 min-w-0">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: isDark ? p.colorDark : p.colorLight }}
                        aria-hidden="true"
                      />
                      <span className="text-[#5B6470] dark:text-[#A7B0BA] truncate text-[11px]">
                        {p.label}
                      </span>
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7] text-[11px] shrink-0">
                      {fmtInt(p.soldM3)}{' '}
                      <span className="font-normal text-[#5B6470] dark:text-[#A7B0BA]">
                        ({Math.round(p.sharePct)}%)
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Concise Good / Attention Takeaways for Machinist */}
          <div className="pt-3 border-t border-[#1E293B]/[0.06] dark:border-white/[0.07] space-y-2.5 flex-1">
            {debrief.attentionPoints.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-[#B91C1C] dark:text-[#F87171]">
                  На что обратить внимание
                </div>
                {debrief.attentionPoints.slice(0, 3).map((item) => (
                  <div key={item.id} className="flex items-start gap-2 text-xs">
                    <AlertTriangle
                      className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                        item.severity === 'issue'
                          ? 'text-[#DC2626] dark:text-[#F87171]'
                          : 'text-[#B8860B] dark:text-[#E6C800]'
                      }`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="font-semibold text-[#121417] dark:text-[#F3F5F7] leading-snug">
                        {item.title}
                      </div>
                      <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] leading-snug">
                        {item.detail}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-[#2E8B3C] dark:text-[#46B958]">
                Что прошло хорошо
              </div>
              {debrief.goodPoints.slice(0, 3).map((item) => (
                <div key={item.id} className="flex items-start gap-2 text-xs">
                  <CheckCircle2
                    className="w-3.5 h-3.5 text-[#2E8B3C] dark:text-[#46B958] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <div className="font-semibold text-[#121417] dark:text-[#F3F5F7] leading-snug">
                      {item.title}
                    </div>
                    <div className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] leading-snug">
                      {item.detail}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Quick Nearby Shifts Switcher Strip */}
          <div className="pt-2.5 border-t border-[#1E293B]/[0.06] dark:border-white/[0.07]">
            <div className="flex items-center justify-between text-[11px] text-[#5B6470] dark:text-[#A7B0BA] mb-1.5">
              <span>Последние смены (клик — разбор)</span>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {debrief.nearbyShifts.slice(-4).map((s) => {
                const isCurr = s.id === shift.id;
                const ok = s.imbalanceSignal === 'green' && s.warnings.length === 0;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => onSelectShift(s.id)}
                    className={`px-2.5 py-1.5 rounded-xl border text-left transition-all duration-150 ${
                      isCurr
                        ? 'bg-[#FEF9C3]/80 dark:bg-[#E6C800]/15 border-[#E6C800]/80 shadow-[0_4px_12px_-4px_rgba(230,200,0,0.35)]'
                        : 'bg-white/55 dark:bg-white/[0.04] border-white/80 dark:border-white/[0.08] hover:bg-white/90 dark:hover:bg-white/[0.09] shadow-[0_2px_8px_-4px_rgba(30,41,59,0.08)]'
                    }`}
                  >
                    <div className="text-[10px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA] truncate">
                      {s.dateRu.slice(0, 5)} · {s.entry.shiftKind === 'day' ? 'Д' : 'Н'}
                    </div>
                    <div className="text-xs font-mono tabular-nums font-bold text-[#121417] dark:text-[#F3F5F7]">
                      {fmtInt(s.soldTotalM3)}
                    </div>
                    <div
                      className={`text-[10px] font-medium ${
                        ok
                          ? 'text-[#2E8B3C] dark:text-[#46B958]'
                          : 'text-[#DC2626] dark:text-[#F87171]'
                      }`}
                    >
                      {ok ? 'норма' : 'откл.'}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
