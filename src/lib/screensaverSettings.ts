export type ScreensaverTimeoutMinutes = 0 | 1 | 2 | 3 | 5 | 10;
export type ScreensaverTheme = 'newyear' | 'standard';

export const SCREENSAVER_TIMEOUT_OPTIONS: {
  value: ScreensaverTimeoutMinutes;
  label: string;
}[] = [
  { value: 0, label: 'Выкл' },
  { value: 1, label: '1 мин' },
  { value: 2, label: '2 мин' },
  { value: 3, label: '3 мин' },
  { value: 5, label: '5 мин' },
  { value: 10, label: '10 мин' },
];

const SCREENSAVER_TIMEOUT_KEY = 'limon_screensaver_timeout_min_v1';
const SCREENSAVER_THEME_KEY = 'limon_screensaver_theme_v1';
const VALID_VALUES = new Set<number>([0, 1, 2, 3, 5, 10]);

export function loadScreensaverTimeoutMinutes(): ScreensaverTimeoutMinutes {
  try {
    const raw = window.localStorage.getItem(SCREENSAVER_TIMEOUT_KEY);
    if (raw === null) return 5;
    const parsed = Number(raw);
    if (VALID_VALUES.has(parsed)) {
      return parsed as ScreensaverTimeoutMinutes;
    }
    return 5;
  } catch {
    return 5;
  }
}

export function saveScreensaverTimeoutMinutes(minutes: ScreensaverTimeoutMinutes): void {
  try {
    window.localStorage.setItem(SCREENSAVER_TIMEOUT_KEY, String(minutes));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function loadScreensaverTheme(): ScreensaverTheme {
  try {
    const raw = window.localStorage.getItem(SCREENSAVER_THEME_KEY);
    if (raw === 'standard' || raw === 'newyear') {
      return raw;
    }
    return 'newyear';
  } catch {
    return 'newyear';
  }
}

export function saveScreensaverTheme(theme: ScreensaverTheme): void {
  try {
    window.localStorage.setItem(SCREENSAVER_THEME_KEY, theme);
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}
