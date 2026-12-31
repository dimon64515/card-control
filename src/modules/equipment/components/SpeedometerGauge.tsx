import React from 'react';
import { useTheme } from '../../../lib/theme';

export interface GaugeZone {
  from: number;
  to: number;
  colorLight: string;
  colorDark: string;
}

export interface SpeedometerGaugeProps {
  value: number | null;
  min: number;
  max: number;
  zones: GaugeZone[];
  formattedValue: string;
  unit?: string;
  secondaryValue?: string;
  statusLabel: string;
  statusTone: 'good' | 'warn' | 'bad' | 'neutral';
  referenceValue?: number | null;
  referenceLabel?: string;
  minLabel: string;
  midLabel?: string;
  maxLabel: string;
  size?: 'sm' | 'md';
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

/**
 * Builds an SVG arc path along the upper semicircle:
 * angle 180° = far left (min), 270° = top center (mid), 360° = far right (max).
 */
function describeArc(
  cx: number,
  cy: number,
  r: number,
  startAngle: number,
  endAngle: number
): string {
  const start = polarToCartesian(cx, cy, r, startAngle);
  const end = polarToCartesian(cx, cy, r, endAngle);
  const largeArc = endAngle - startAngle > 180 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

export const SpeedometerGauge: React.FC<SpeedometerGaugeProps> = ({
  value,
  min,
  max,
  zones,
  formattedValue,
  unit,
  secondaryValue,
  statusLabel,
  statusTone,
  referenceValue,
  referenceLabel,
  minLabel,
  midLabel,
  maxLabel,
  size = 'md',
}) => {
  const { isDark } = useTheme();

  const cx = 110;
  const cy = 104;
  const radius = 78;
  const strokeWidth = 13;
  const span = max - min || 1;

  const valueToAngle = (v: number): number => {
    const ratio = (clamp(v, min, max) - min) / span;
    return 180 + ratio * 180; // 180 (left) -> 360 (right)
  };

  const hasValue = value !== null && Number.isFinite(value);
  const needleAngle = hasValue ? valueToAngle(value!) : 180;
  // Rotation relative to pointing straight up (270°): -90° = left, 0° = top, +90° = right
  const needleRotDeg = needleAngle - 270;

  const refAngle =
    referenceValue !== null && referenceValue !== undefined && Number.isFinite(referenceValue)
      ? valueToAngle(referenceValue)
      : null;

  const toneText =
    statusTone === 'good'
      ? 'text-[#2E8B3C] dark:text-[#46B958]'
      : statusTone === 'warn'
        ? 'text-[#B8860B] dark:text-[#E6C800]'
        : statusTone === 'bad'
          ? 'text-[#DC2626] dark:text-[#F87171]'
          : 'text-[#5B6470] dark:text-[#A7B0BA]';

  const needleColor = isDark ? '#F3F5F7' : '#121417';
  const trackBg = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.07)';
  const tickColor = isDark ? 'rgba(255, 255, 255, 0.22)' : 'rgba(15, 23, 42, 0.22)';
  const labelColor = isDark ? '#9BA5B1' : '#5B6470';

  // Subtle tick marks at 0%, 25%, 50%, 75%, 100%
  const tickAngles = [180, 225, 270, 315, 360];

  const refTip = refAngle !== null ? polarToCartesian(cx, cy, radius + 11, refAngle) : null;
  const refBaseA = refAngle !== null ? polarToCartesian(cx, cy, radius + 16, refAngle - 3) : null;
  const refBaseB = refAngle !== null ? polarToCartesian(cx, cy, radius + 16, refAngle + 3) : null;

  return (
    <div className="flex flex-col items-center select-none">
      <div className={`w-full ${size === 'sm' ? 'max-w-[196px]' : 'max-w-[228px]'}`}>
        <svg
          viewBox="0 0 220 124"
          className="w-full h-auto overflow-visible"
          role="img"
          aria-label={`${formattedValue} ${unit || ''} — ${statusLabel}`}
        >
          {/* Base background track */}
          <path
            d={describeArc(cx, cy, radius, 180, 360)}
            fill="none"
            stroke={trackBg}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />

          {/* Semantic zone segments */}
          {zones.map((z, idx) => {
            const zFrom = clamp(z.from, min, max);
            const zTo = clamp(z.to, min, max);
            if (zTo <= zFrom) return null;
            const startA = valueToAngle(zFrom);
            const endA = valueToAngle(zTo);
            // Tiny visual gap between adjacent zones for crisp instrument look
            const gapStart = idx === 0 ? startA : Math.min(endA, startA + 1.1);
            const gapEnd = idx === zones.length - 1 ? endA : Math.max(gapStart, endA - 1.1);
            if (gapEnd <= gapStart) return null;
            return (
              <path
                key={idx}
                d={describeArc(cx, cy, radius, gapStart, gapEnd)}
                fill="none"
                stroke={isDark ? z.colorDark : z.colorLight}
                strokeWidth={strokeWidth}
                strokeLinecap="butt"
              />
            );
          })}

          {/* Inner precision tick marks */}
          {tickAngles.map((ang) => {
            const p1 = polarToCartesian(cx, cy, radius - strokeWidth / 2 - 2, ang);
            const p2 = polarToCartesian(cx, cy, radius - strokeWidth / 2 - 7, ang);
            return (
              <line
                key={ang}
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                stroke={tickColor}
                strokeWidth="1.25"
              />
            );
          })}

          {/* Previous / Baseline reference pointer on outer rim */}
          {refTip && refBaseA && refBaseB && (
            <polygon
              points={`${refTip.x.toFixed(1)},${refTip.y.toFixed(1)} ${refBaseA.x.toFixed(1)},${refBaseA.y.toFixed(1)} ${refBaseB.x.toFixed(1)},${refBaseB.y.toFixed(1)}`}
              fill={isDark ? '#94A3B8' : '#475569'}
            >
              {referenceLabel && <title>{referenceLabel}</title>}
            </polygon>
          )}

          {/* Animated Instrument Needle */}
          {hasValue && (
            <g
              style={{
                transformOrigin: `${cx}px ${cy}px`,
                transform: `rotate(${needleRotDeg.toFixed(1)}deg)`,
                transition: 'transform 320ms cubic-bezier(0.16, 1, 0.3, 1)',
                filter: isDark
                  ? 'drop-shadow(0 2px 4px rgba(0,0,0,0.5))'
                  : 'drop-shadow(0 2px 3px rgba(15,23,42,0.18))',
              }}
            >
              <polygon
                points={`${cx - 2.6},${cy} ${cx + 2.6},${cy} ${cx},${cy - (radius - 6)}`}
                fill={needleColor}
              />
              <circle cx={cx} cy={cy} r="5.5" fill={needleColor} />
              <circle cx={cx} cy={cy} r="2.2" fill={isDark ? '#1A1F29' : '#FFFFFF'} />
            </g>
          )}

          {/* Scale Labels: Min, Mid, Max */}
          <text
            x={cx - radius - 4}
            y={cy + 16}
            textAnchor="start"
            fontSize="10"
            fontFamily="var(--font-mono)"
            fill={labelColor}
          >
            {minLabel}
          </text>
          {midLabel && (
            <text
              x={cx}
              y={cy - radius - 11}
              textAnchor="middle"
              fontSize="10"
              fontFamily="var(--font-mono)"
              fill={labelColor}
            >
              {midLabel}
            </text>
          )}
          <text
            x={cx + radius + 4}
            y={cy + 16}
            textAnchor="end"
            fontSize="10"
            fontFamily="var(--font-mono)"
            fill={labelColor}
          >
            {maxLabel}
          </text>
        </svg>
      </div>

      {/* Center Digital Instrument Readout */}
      <div className="-mt-1 text-center leading-tight">
        <div className="flex items-baseline justify-center gap-1">
          <span
            className={`font-bold font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] ${
              size === 'sm' ? 'text-lg' : 'text-xl'
            }`}
          >
            {formattedValue}
          </span>
          {unit && (
            <span className="text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA]">
              {unit}
            </span>
          )}
        </div>
        <div className="mt-0.5 flex items-center justify-center gap-1.5 text-[11px]">
          <span className={`font-semibold ${toneText}`}>{statusLabel}</span>
          {secondaryValue && (
            <>
              <span className="text-[#BFC7D1] dark:text-[#3A414B]" aria-hidden="true">
                ·
              </span>
              <span className="font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                {secondaryValue}
              </span>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
