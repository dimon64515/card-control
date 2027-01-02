import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Clock, Droplets, Gauge, MapPin, Snowflake, Users, Wifi, Wrench, Zap } from 'lucide-react';
import { StationScene3D } from './StationScene3D';
import { NewYearStationScene3D } from './NewYearStationScene3D';
import { LimonBrandLogo } from './LimonBrandLogo';
import { ScreensaverTheme } from '../lib/screensaverSettings';
import { formatRuNum } from '../modules/equipment/formulaEngine';

export interface ScreensaverTelemetry {
  last24hSoldM3: number;
  last24hVehicles: number;
  last24hImbalanceM3: number;
  imbalanceSignal: 'green' | 'red';
  dispenserDensity: number | null;
  latestShiftLabel: string | null;
  currentMachinist: string | null;
  currentFiller: string | null;
  maintenanceUnits: {
    unit: 'KU1' | 'KU2' | 'KU3';
    label: string;
    remainingHours: number | null;
    status: 'ok' | 'soon' | 'overdue' | 'unknown';
  }[];
}

interface ScreensaverOverlayProps {
  shelfConnected: boolean;
  userLabel: string;
  theme?: ScreensaverTheme;
  telemetry?: ScreensaverTelemetry | null;
  onWake: () => void;
}

const ARM_DELAY_MS = 480;
const POINTER_WAKE_DISTANCE_PX = 16;

const RU_TIME_FORMATTER = new Intl.DateTimeFormat('ru-RU', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

const RU_DATE_FORMATTER = new Intl.DateTimeFormat('ru-RU', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

function formatCapitalizedDate(date: Date): string {
  const raw = RU_DATE_FORMATTER.format(date);
  return raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : '';
}

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

function getNewYearStatus(now: Date): {
  title: string;
  countdown: string | null;
} {
  const year = now.getFullYear();
  if (now.getMonth() === 0 && now.getDate() <= 14) {
    return {
      title: `С Новым ${year} годом!`,
      countdown: null,
    };
  }

  const nextYear = year + 1;
  const targetMs = new Date(nextYear, 0, 1, 0, 0, 0).getTime();
  const diffSec = Math.max(0, Math.floor((targetMs - now.getTime()) / 1000));
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const minutes = Math.floor((diffSec % 3600) / 60);
  const seconds = diffSec % 60;

  const hms = `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
  return {
    title: `До Нового ${nextYear} года`,
    countdown: days > 0 ? `${days} дн · ${hms}` : hms,
  };
}

function getShiftHandoverCountdown(now: Date): {
  nextBoundaryLabel: string;
  countdown: string;
} {
  const h = now.getHours();
  const target = new Date(now);
  let nextBoundaryLabel = '20:00';
  if (h < 8) {
    target.setHours(8, 0, 0, 0);
    nextBoundaryLabel = '08:00';
  } else if (h < 20) {
    target.setHours(20, 0, 0, 0);
    nextBoundaryLabel = '20:00';
  } else {
    target.setDate(target.getDate() + 1);
    target.setHours(8, 0, 0, 0);
    nextBoundaryLabel = '08:00';
  }
  const diffSec = Math.max(0, Math.floor((target.getTime() - now.getTime()) / 1000));
  const hours = Math.floor(diffSec / 3600);
  const minutes = Math.floor((diffSec % 3600) / 60);
  const seconds = diffSec % 60;
  return {
    nextBoundaryLabel,
    countdown: `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`,
  };
}

export const ScreensaverOverlay: React.FC<ScreensaverOverlayProps> = ({
  shelfConnected,
  userLabel,
  theme = 'newyear',
  telemetry,
  onWake,
}) => {
  const [now, setNow] = useState<Date>(() => new Date());
  const [visible, setVisible] = useState(false);
  const [waking, setWaking] = useState(false);

  const armedRef = useRef(false);
  const wokeRef = useRef(false);
  const anchorPosRef = useRef<{ x: number; y: number } | null>(null);

  const isNewYear = theme === 'newyear';
  const nyStatus = isNewYear ? getNewYearStatus(now) : null;
  const shiftCountdown = getShiftHandoverCountdown(now);

  const triggerWake = useCallback(() => {
    if (wokeRef.current) return;
    wokeRef.current = true;
    setWaking(true);
    window.setTimeout(() => {
      onWake();
    }, 260);
  }, [onWake]);

  // Smooth fade-in and short arming delay so clicking the "Screensaver" button doesn't instantly dismiss it
  useEffect(() => {
    const enterRaf = window.requestAnimationFrame(() => setVisible(true));
    const armTimer = window.setTimeout(() => {
      armedRef.current = true;
    }, ARM_DELAY_MS);

    const clockId = window.setInterval(() => {
      setNow(new Date());
    }, 1000);

    return () => {
      window.cancelAnimationFrame(enterRaf);
      window.clearTimeout(armTimer);
      window.clearInterval(clockId);
    };
  }, []);

  // Wake on deliberate pointer movement, click, touch, wheel, or key press
  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      if (!armedRef.current || wokeRef.current) return;
      if (!anchorPosRef.current) {
        anchorPosRef.current = { x: e.clientX, y: e.clientY };
        return;
      }
      const dx = e.clientX - anchorPosRef.current.x;
      const dy = e.clientY - anchorPosRef.current.y;
      if (Math.hypot(dx, dy) >= POINTER_WAKE_DISTANCE_PX) {
        triggerWake();
      }
    };

    const handleImmediateWake = (e: Event) => {
      if (!armedRef.current || wokeRef.current) return;
      if (e.type === 'keydown' || e.type === 'mousedown' || e.type === 'touchstart') {
        e.preventDefault();
        e.stopPropagation();
      }
      triggerWake();
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('mousedown', handleImmediateWake, { capture: true });
    window.addEventListener('touchstart', handleImmediateWake, { capture: true });
    window.addEventListener('keydown', handleImmediateWake, { capture: true });
    window.addEventListener('wheel', handleImmediateWake, { passive: true });

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('mousedown', handleImmediateWake, { capture: true });
      window.removeEventListener('touchstart', handleImmediateWake, { capture: true });
      window.removeEventListener('keydown', handleImmediateWake, { capture: true });
      window.removeEventListener('wheel', handleImmediateWake);
    };
  }, [triggerWake]);

  return (
    <div
      role="dialog"
      aria-label={isNewYear ? 'Новогодний скринсейвер АГНКС «Лимон»' : 'Скринсейвер АГНКС «Лимон»'}
      className={`fixed inset-0 z-[85] print:hidden text-[#F3F5F7] select-none transition-opacity duration-300 ease-out ${
        isNewYear ? 'bg-[#0B1219]' : 'bg-[#12161B]'
      } ${visible && !waking ? 'opacity-100' : 'opacity-0'}`}
    >
      {/* Full-viewport live 2.5D + WebGL station */}
      {isNewYear ? <NewYearStationScene3D /> : <StationScene3D mode="screensaver" />}

      {/* Measured contrast scrims at top and bottom edges only — center 3D viewport stays 100% clear */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-x-0 top-0 h-44 bg-gradient-to-b ${
          isNewYear
            ? 'from-[#070E16]/85 via-[#070E16]/32 to-transparent'
            : 'from-[#12161B]/85 via-[#12161B]/35 to-transparent'
        }`}
      />
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-x-0 bottom-0 h-36 bg-gradient-to-t ${
          isNewYear
            ? 'from-[#070E16]/90 via-[#070E16]/45 to-transparent'
            : 'from-[#12161B]/90 via-[#12161B]/45 to-transparent'
        }`}
      />

      {/* Non-obstructive Corner HUD */}
      <div className="relative z-10 h-full flex flex-col justify-between p-6 sm:p-10 pointer-events-none">
        {/* Top Row: Official Brand Left, Live Tabular Clock & Festive Countdown Right */}
        <div className="flex flex-wrap items-start justify-between gap-6">
          <div className="flex items-center gap-4">
            <LimonBrandLogo height={58} />
            <div className="leading-tight">
              <div className="text-xl sm:text-2xl font-bold tracking-tight text-[#F3F5F7]">
                АГНКС «Лимон»
              </div>
              {isNewYear ? (
                <div className="mt-0.5 flex items-center gap-1.5 text-xs sm:text-sm text-[#D6E4F0]">
                  <Snowflake className="w-3.5 h-3.5 text-[#7DD3FC] shrink-0" />
                  <span className="text-[#F8DC5B] font-medium">
                    {nyStatus?.countdown ? 'С наступающим Новым годом' : 'С Новым годом'}
                  </span>
                  <span aria-hidden="true" className="text-white/30">
                    ·
                  </span>
                  <span className="text-[#B8C7D6]">г. Георгиевск</span>
                </div>
              ) : (
                <div className="text-xs sm:text-sm text-[#A7B0BA]">
                  CRM-система · г. Георгиевск
                </div>
              )}
            </div>
          </div>

          <div className="text-right">
            <div className="font-mono tabular-nums text-3xl sm:text-5xl font-semibold tracking-tight text-[#F3F5F7] leading-none">
              {RU_TIME_FORMATTER.format(now)}
            </div>
            <div className="mt-1.5 text-xs sm:text-sm text-[#B8C7D6]">
              {formatCapitalizedDate(now)}
            </div>
            {nyStatus && (
              <div className="mt-1.5 flex items-center justify-end gap-2 text-xs sm:text-sm">
                <span className="text-[#F8DC5B] font-medium">{nyStatus.title}</span>
                {nyStatus.countdown && (
                  <>
                    <span aria-hidden="true" className="text-white/30">
                      ·
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-[#7DD3FC]">
                      {nyStatus.countdown}
                    </span>
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Bottom Live SCADA Telemetry Strip + Quiet Footer */}
        <div className="space-y-3">
          {telemetry && (
            <div className="bg-[#0B111A]/65 backdrop-blur-md border border-white/12 rounded-2xl px-4 py-3 grid grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-[#94A4B6]">
                  <Gauge className="w-3 h-3 text-[#E6C800] shrink-0" />
                  <span>Отпуск (24 ч)</span>
                </div>
                <div className="mt-1 font-mono tabular-nums text-base sm:text-lg font-bold text-[#F3F5F7] truncate">
                  {formatRuNum(telemetry.last24hSoldM3, 0)}{' '}
                  <span className="text-xs font-normal text-[#94A4B6]">м³</span>
                </div>
                <div className="text-[11px] font-mono tabular-nums text-[#B4C2D0]">
                  {telemetry.last24hVehicles} авто
                </div>
              </div>

              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-[#94A4B6]">
                  <Droplets className="w-3 h-3 text-[#7DD3FC] shrink-0" />
                  <span>Баланс / ТРК</span>
                </div>
                <div
                  className={`mt-1 font-mono tabular-nums text-base sm:text-lg font-bold truncate ${
                    telemetry.imbalanceSignal === 'red' ? 'text-[#F87171]' : 'text-[#46B958]'
                  }`}
                >
                  {telemetry.last24hImbalanceM3 > 0 ? '+' : ''}
                  {formatRuNum(telemetry.last24hImbalanceM3, 0)}{' '}
                  <span className="text-xs font-normal">м³</span>
                </div>
                <div className="text-[11px] font-mono tabular-nums text-[#B4C2D0]">
                  ТРК:{' '}
                  {telemetry.dispenserDensity !== null
                    ? formatRuNum(telemetry.dispenserDensity, 3)
                    : '—'}
                </div>
              </div>

              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-[#94A4B6]">
                  <Wrench className="w-3 h-3 text-[#E6C800] shrink-0" />
                  <span>Ресурс до ТО</span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono tabular-nums text-xs font-semibold">
                  {telemetry.maintenanceUnits.map((u) => (
                    <span
                      key={u.unit}
                      className={
                        u.status === 'overdue'
                          ? 'text-[#F87171]'
                          : u.status === 'soon'
                            ? 'text-[#FBBF24]'
                            : u.status === 'ok'
                              ? 'text-[#46B958]'
                              : 'text-[#94A4B6]'
                      }
                    >
                      {u.label}:{' '}
                      {u.remainingHours !== null
                        ? `${u.remainingHours < 0 ? '' : '+'}${u.remainingHours}ч`
                        : '—'}
                    </span>
                  ))}
                </div>
                <div className="mt-0.5 text-[11px] text-[#94A4B6]">КУ-1 · КУ-2 · КУ-3</div>
              </div>

              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-[#94A4B6]">
                  <Users className="w-3 h-3 text-[#46B958] shrink-0" />
                  <span>Крайняя смена</span>
                </div>
                <div className="mt-1 text-xs sm:text-sm font-semibold text-[#F3F5F7] truncate">
                  {telemetry.currentMachinist || '—'} / {telemetry.currentFiller || '—'}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-[#B4C2D0] truncate">
                  {telemetry.latestShiftLabel || 'Смена не выбрана'}
                </div>
              </div>

              <div className="min-w-0 col-span-2 lg:col-span-1">
                <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-[#94A4B6]">
                  <Clock className="w-3 h-3 text-[#E6C800] shrink-0" />
                  <span>До пересменки ({shiftCountdown.nextBoundaryLabel})</span>
                </div>
                <div className="mt-1 font-mono tabular-nums text-base sm:text-lg font-bold text-[#F8DC5B]">
                  {shiftCountdown.countdown}
                </div>
                <div className="text-[11px] text-[#94A4B6]">08:00 / 20:00</div>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-end justify-between gap-4 border-t border-white/10 pt-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[#C4CDD7]">
              <span className="inline-flex items-center gap-1.5 text-[#F5D428] font-medium">
                <Zap className="w-3.5 h-3.5 shrink-0" />
                Метан CNG
              </span>
              <span aria-hidden="true" className="text-white/25">
                ·
              </span>
              <span className="inline-flex items-center gap-1.5 text-[#46B958] font-medium">
                <Wifi className="w-3.5 h-3.5 shrink-0" />
                {shelfConnected ? 'Shelf Онлайн' : 'Система Онлайн'}
              </span>
              <span aria-hidden="true" className="text-white/25">
                ·
              </span>
              <span className="inline-flex items-center gap-1.5 text-[#B4C2D0]">
                <MapPin className="w-3.5 h-3.5 text-[#E6C800] shrink-0" />
                Георгиевск, пер. Минераловодский, 6/8
              </span>
              <span aria-hidden="true" className="text-white/25 hidden md:inline">
                ·
              </span>
              <span className="text-[#8F9AA7] hidden md:inline">{userLabel}</span>
            </div>

            <div className="text-xs text-[#94A4B6]">
              Двиньте мышью или нажмите любую клавишу для возврата
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
