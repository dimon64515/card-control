import { ShelfPeriodPreset, ShelfServerStatus, ShelfSyncSettings } from '../types/audit';
import { authFetch } from './authClient';

function toLocalIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function resolveShelfDateRange(settings: ShelfSyncSettings): {
  dateBegin: string;
  timeBegin: string;
  dateEnd: string;
  timeEnd: string;
} {
  const now = new Date();
  const todayStr = toLocalIsoDate(now);

  const shiftDays = (days: number): string => {
    const d = new Date(now);
    d.setDate(d.getDate() + days);
    return toLocalIsoDate(d);
  };

  switch (settings.preset) {
    case 'today':
      return { dateBegin: todayStr, timeBegin: '00:00', dateEnd: todayStr, timeEnd: '23:59' };
    case 'yesterday': {
      const yest = shiftDays(-1);
      return { dateBegin: yest, timeBegin: '00:00', dateEnd: yest, timeEnd: '23:59' };
    }
    case '7d':
      return { dateBegin: shiftDays(-6), timeBegin: '00:00', dateEnd: todayStr, timeEnd: '23:59' };
    case '14d':
      return { dateBegin: shiftDays(-13), timeBegin: '00:00', dateEnd: todayStr, timeEnd: '23:59' };
    case 'month': {
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
      return {
        dateBegin: toLocalIsoDate(monthStart),
        timeBegin: '00:00',
        dateEnd: todayStr,
        timeEnd: '23:59',
      };
    }
    case 'custom':
    default:
      return {
        dateBegin: settings.customDateBegin || shiftDays(-6),
        timeBegin: settings.customTimeBegin || '00:00',
        dateEnd: settings.customDateEnd || todayStr,
        timeEnd: settings.customTimeEnd || '23:59',
      };
  }
}

export function presetRangeSummary(preset: ShelfPeriodPreset): string {
  switch (preset) {
    case 'today':
      return 'Сегодня';
    case 'yesterday':
      return 'Вчера';
    case '7d':
      return '7 дней';
    case '14d':
      return '14 дней';
    case 'month':
      return 'Текущий месяц';
    case 'custom':
      return 'Свой период';
  }
}

export async function fetchShelfStatus(): Promise<ShelfServerStatus | null> {
  try {
    const res = await fetch('/api/shelf/status', { cache: 'no-store' });
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!res.ok || !ct.includes('application/json')) return null;
    return (await res.json()) as ShelfServerStatus;
  } catch {
    return null;
  }
}

export async function fetchShelfReportFromServer(params: {
  dateBegin: string;
  timeBegin: string;
  dateEnd: string;
  timeEnd: string;
}): Promise<{ buffer: ArrayBuffer; fileName: string }> {
  const res = await authFetch('/api/shelf/report', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      dateBegin: params.dateBegin,
      timeBegin: params.timeBegin,
      dateEnd: params.dateEnd,
      timeEnd: params.timeEnd,
      product: '-1',
      document: '-1',
      payment: '-1',
    }),
  });

  if (!res.ok) {
    let errText = `Ошибка сервера (HTTP ${res.status})`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data?.error) errText = data.error;
    } catch {
      // ignore non-JSON error
    }
    throw new Error(errText);
  }

  const rawHeaderName = res.headers.get('x-shelf-filename');
  const fileName = rawHeaderName
    ? decodeURIComponent(rawHeaderName)
    : `ReportDocumentDiscard-${params.dateBegin}_${params.dateEnd}.csv`;
  const buffer = await res.arrayBuffer();
  return { buffer, fileName };
}

export async function fetchLocalTimesheetFromServer(): Promise<{
  buffer: ArrayBuffer;
  fileName: string;
  mtime: string | null;
}> {
  const res = await authFetch('/api/timesheet/local', { cache: 'no-store' });
  if (!res.ok) {
    let errText = `Не удалось прочитать табель с диска (HTTP ${res.status})`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data?.error) errText = data.error;
    } catch {
      // ignore
    }
    throw new Error(errText);
  }
  const rawName = res.headers.get('x-timesheet-filename');
  const fileName = rawName ? decodeURIComponent(rawName) : 'timesheet.xlsm';
  const mtime = res.headers.get('x-timesheet-mtime');
  const buffer = await res.arrayBuffer();
  return { buffer, fileName, mtime };
}
