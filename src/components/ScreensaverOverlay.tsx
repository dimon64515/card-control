import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MapPin, Wifi, Zap } from 'lucide-react';
import { StationScene3D } from './StationScene3D';
import { LimonBrandLogo } from './LimonBrandLogo';

interface ScreensaverOverlayProps {
  shelfConnected: boolean;
  userLabel: string;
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

export const ScreensaverOverlay: React.FC<ScreensaverOverlayProps> = ({
  shelfConnected,
  userLabel,
  onWake,
}) => {
  const [now, setNow] = useState<Date>(() => new Date());
  const [visible, setVisible] = useState(false);
  const [waking, setWaking] = useState(false);

  const armedRef = useRef(false);
  const wokeRef = useRef(false);
  const anchorPosRef = useRef<{ x: number; y: number } | null>(null);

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
      aria-label="Скринсейвер АГНКС «Лимон»"
      className={`fixed inset-0 z-[85] print:hidden bg-[#12161B] text-[#F3F5F7] select-none transition-opacity duration-300 ease-out ${
        visible && !waking ? 'opacity-100' : 'opacity-0'
      }`}
    >
      {/* Full-viewport live 2.5D + WebGL station */}
      <StationScene3D mode="screensaver" />

      {/* Measured contrast scrims at top and bottom edges only — center 3D viewport stays 100% clear */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-40 bg-gradient-to-b from-[#12161B]/85 via-[#12161B]/35 to-transparent"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-36 bg-gradient-to-t from-[#12161B]/90 via-[#12161B]/45 to-transparent"
      />

      {/* Non-obstructive Corner HUD */}
      <div className="relative z-10 h-full flex flex-col justify-between p-6 sm:p-10 pointer-events-none">
        {/* Top Row: Official Brand Left, Live Tabular Clock Right */}
        <div className="flex flex-wrap items-start justify-between gap-6">
          <div className="flex items-center gap-4">
            <LimonBrandLogo height={58} />
            <div className="leading-tight">
              <div className="text-xl sm:text-2xl font-bold tracking-tight text-[#F3F5F7]">
                АГНКС «Лимон»
              </div>
              <div className="text-xs sm:text-sm text-[#A7B0BA]">
                CRM-система · г. Георгиевск
              </div>
            </div>
          </div>

          <div className="text-right">
            <div className="font-mono tabular-nums text-3xl sm:text-5xl font-semibold tracking-tight text-[#F3F5F7] leading-none">
              {RU_TIME_FORMATTER.format(now)}
            </div>
            <div className="mt-1.5 text-xs sm:text-sm text-[#A7B0BA]">
              {formatCapitalizedDate(now)}
            </div>
          </div>
        </div>

        {/* Bottom Bar: Clean unboxed metadata + quiet wake hint */}
        <div className="flex flex-wrap items-end justify-between gap-4 border-t border-white/10 pt-4">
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
            <span className="inline-flex items-center gap-1.5 text-[#A7B0BA]">
              <MapPin className="w-3.5 h-3.5 text-[#E6C800] shrink-0" />
              Георгиевск, пер. Минераловодский, 6/8
            </span>
            <span aria-hidden="true" className="text-white/25 hidden md:inline">
              ·
            </span>
            <span className="text-[#8F9AA7] hidden md:inline">{userLabel}</span>
          </div>

          <div className="text-xs text-[#8E99A7]">
            Двиньте мышью или нажмите любую клавишу для возврата
          </div>
        </div>
      </div>
    </div>
  );
};
