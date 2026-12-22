export function formatMoney(value: number): string {
  return new Intl.NumberFormat('ru-RU', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value) + ' ₽';
}

export function formatMoneyCompact(value: number): string {
  return new Intl.NumberFormat('ru-RU', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(Math.round(value)) + ' ₽';
}

export function formatInt(value: number): string {
  return new Intl.NumberFormat('ru-RU', {
    maximumFractionDigits: 0,
  }).format(value);
}

export function formatDecimal(value: number, digits = 2): string {
  return new Intl.NumberFormat('ru-RU', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

export function formatPct(value: number, digits = 1): string {
  return new Intl.NumberFormat('ru-RU', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value) + '%';
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

export function formatDateFromUtcMs(ms: number): string {
  const d = new Date(ms);
  return `${pad2(d.getUTCDate())}.${pad2(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}`;
}

export function formatShortDateFromUtcMs(ms: number): string {
  const d = new Date(ms);
  return `${pad2(d.getUTCDate())}.${pad2(d.getUTCMonth() + 1)}`;
}

export function formatTimeFromUtcMs(ms: number): string {
  const d = new Date(ms);
  return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`;
}

export function formatDateTimeFromUtcMs(ms: number): string {
  return `${formatDateFromUtcMs(ms)} ${formatTimeFromUtcMs(ms)}`;
}

export function formatShortDateTimeFromUtcMs(ms: number): string {
  return `${formatShortDateFromUtcMs(ms)} ${formatTimeFromUtcMs(ms)}`;
}

export function toIsoDateFromUtcMs(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

export function isoToRuDate(iso: string): string {
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}.${parts[1]}.${parts[0]}`;
}

export function formatDurationSec(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return '—';
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s} сек`;
  const mins = Math.floor(s / 60);
  const remSec = s % 60;
  if (mins < 60) {
    return remSec > 0 ? `${mins} мин ${remSec} сек` : `${mins} мин`;
  }
  const hrs = Math.floor(mins / 60);
  const remMin = mins % 60;
  if (hrs < 24) {
    return remMin > 0 ? `${hrs} ч ${remMin} мин` : `${hrs} ч`;
  }
  const days = Math.floor(hrs / 24);
  const remHrs = hrs % 24;
  return remHrs > 0 ? `${days} д ${remHrs} ч` : `${days} д`;
}

export function parseTimeToMinutes(timeStr: string, fallbackMinutes: number): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(timeStr.trim());
  if (!match) return fallbackMinutes;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return fallbackMinutes;
  return h * 60 + m;
}

export function parseShelfDateTimeToUtcMs(str: string): number | null {
  // Supports "2026.12.15 01:30:18", "15.12.2026 01:30:18", "2026-12-15 01:30:18"
  const clean = str.trim();
  let match = /^(\d{4})[.\-/](\d{2})[.\-/](\d{2})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(clean);
  if (match) {
    const [, y, mo, d, h = '0', mi = '0', s = '0'] = match;
    return Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
  }
  match = /^(\d{2})[.\-/](\d{2})[.\-/](\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(clean);
  if (match) {
    const [, d, mo, y, h = '0', mi = '0', s = '0'] = match;
    return Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
  }
  return null;
}
