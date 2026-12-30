import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StationScene3D } from './StationScene3D';
import { LimonBrandLogo } from './LimonBrandLogo';

interface LaunchSplashOverlayProps {
  onFinish: () => void;
}

const SPLASH_DURATION_MS = 2600;
const FADE_OUT_MS = 460;

export const LaunchSplashOverlay: React.FC<LaunchSplashOverlayProps> = ({ onFinish }) => {
  const [progress, setProgress] = useState(8);
  const [fadingOut, setFadingOut] = useState(false);
  const finishedRef = useRef(false);

  const triggerExit = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    setProgress(100);
    setFadingOut(true);
    window.setTimeout(() => {
      onFinish();
    }, FADE_OUT_MS);
  }, [onFinish]);

  useEffect(() => {
    const start = performance.now();
    let rafId = 0;

    const updateProgress = (now: number) => {
      const elapsed = now - start;
      const ratio = Math.min(1, elapsed / SPLASH_DURATION_MS);
      // Ease-out progress progression
      const eased = 1 - Math.pow(1 - ratio, 2.4);
      setProgress(Math.round(8 + eased * 92));
      if (ratio < 1 && !finishedRef.current) {
        rafId = window.requestAnimationFrame(updateProgress);
      } else if (!finishedRef.current) {
        triggerExit();
      }
    };

    rafId = window.requestAnimationFrame(updateProgress);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        triggerExit();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [triggerExit]);

  return (
    <div
      role="dialog"
      aria-label="Запуск CRM-системы АГНКС «Лимон»"
      onClick={triggerExit}
      className={`fixed inset-0 z-[90] print:hidden bg-[#12161B] text-[#F3F5F7] select-none cursor-pointer transition-opacity duration-[460ms] ease-out ${
        fadingOut ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      {/* Live 2.5D + WebGL Station Scene */}
      <StationScene3D mode="splash" />

      {/* Top & bottom subtle gradient scrims so text always reads clearly */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-36 bg-gradient-to-b from-[#12161B]/85 via-[#12161B]/35 to-transparent"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-56 bg-gradient-to-t from-[#12161B]/95 via-[#12161B]/65 to-transparent"
      />

      {/* Top-Left Brand Lockup */}
      <div className="relative z-10 h-full flex flex-col justify-between p-6 sm:p-10">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <LimonBrandLogo height={52} />
            <div className="leading-tight">
              <div className="text-[11px] font-semibold tracking-[0.14em] uppercase text-[#A7B0BA]">
                АГНКС · Метан CNG
              </div>
              <div className="text-lg sm:text-xl font-bold tracking-tight text-[#F3F5F7]">
                АГНКС «Лимон»
              </div>
              <div className="text-xs text-[#9AA4B0]">г. Георгиевск</div>
            </div>
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              triggerExit();
            }}
            className="px-3 py-1.5 text-xs font-medium text-[#C2CBD5] hover:text-[#F3F5F7] bg-[#161B22]/85 hover:bg-[#1E252F] border border-white/10 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            Пропустить
          </button>
        </div>

        {/* Bottom Progress & System Identity */}
        <div className="max-w-lg w-full mx-auto text-center space-y-3 pb-2">
          <div className="space-y-1">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#F3F5F7]">
              CRM-СИСТЕМА
            </h1>
            <p className="text-xs sm:text-sm text-[#A7B0BA]">
              Управление, учёт оборудования и аналитика АГНКС
            </p>
          </div>

          <div className="w-full h-1.5 bg-[#232A33] rounded-full overflow-hidden border border-white/8">
            <div
              style={{ transform: `scaleX(${progress / 100})` }}
              className="h-full origin-left bg-gradient-to-r from-[#2E8B3C] via-[#E6C800] to-[#FFF07C] transition-transform duration-100 ease-out"
            />
          </div>

          <div className="flex items-center justify-between text-[11px] text-[#8E99A7] font-mono tabular-nums">
            <span>Загрузка рабочего пространства...</span>
            <span>{progress}%</span>
          </div>
        </div>
      </div>
    </div>
  );
};
