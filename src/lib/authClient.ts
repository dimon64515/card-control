export type UserRole = 'admin' | 'manager' | 'operator';

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string | null;
  isEnvAdmin?: boolean;
  isDefaultOperator?: boolean;
}

export const DEFAULT_OPERATOR_USER: AuthUser = {
  id: 'default_operator',
  username: 'operator',
  displayName: 'Оператор',
  role: 'operator',
  active: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  lastLoginAt: null,
  isDefaultOperator: true,
};

export type ActivityModule = 'auth' | 'equipment' | 'cards' | 'cashier' | 'users' | 'system';

export interface ActivityLogEntry {
  id: string;
  timestamp: string;
  userId: string;
  username: string;
  displayName: string;
  role: UserRole | 'system';
  module: ActivityModule;
  action: string;
  summary: string;
  details?: string;
  ip?: string;
}

export const ROLE_LABELS_RU: Record<UserRole, string> = {
  admin: 'Админ',
  manager: 'Начальник',
  operator: 'Оператор',
};

export const ROLE_DESCRIPTIONS_RU: Record<UserRole, string> = {
  admin: 'Полный доступ: управление пользователями и ролями, контроль карт, все дни журнала, бэкапы, журнал действий',
  manager: 'Контроль карт, редактирование всех дней в журнале показателей, импорт Excel, бэкапы, журнал действий',
  operator: 'Активен по умолчанию без входа: редактирование смен в журнале показателей в пределах ±3 дней от текущей даты (без доступа к разделу «Карты»)',
};

// Keep session Bearer token strictly in JS memory; server also sets HttpOnly cookie for F5 persistence
let inMemoryToken: string | null = null;
let isAuthenticatedSession = false;
let onUnauthorizedHandler: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
  if (token) {
    isAuthenticatedSession = true;
  }
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorizedHandler = handler;
}

// Per-tab client identifier so SSE live sync avoids echoing this tab's own mutations back to itself
const LIMON_CLIENT_ID = `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

export function getLimonClientId(): string {
  return LIMON_CLIENT_ID;
}

export function getAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'fetch',
    'X-Limon-Client-Id': LIMON_CLIENT_ID,
    ...(extra || {}),
  };
  if (inMemoryToken) {
    headers.Authorization = `Bearer ${inMemoryToken}`;
  }
  return headers;
}

export async function authFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const incomingHeaders = new Headers(init?.headers || {});
  if (!incomingHeaders.has('X-Requested-With')) {
    incomingHeaders.set('X-Requested-With', 'fetch');
  }
  if (!incomingHeaders.has('X-Limon-Client-Id')) {
    incomingHeaders.set('X-Limon-Client-Id', LIMON_CLIENT_ID);
  }
  if (inMemoryToken && !incomingHeaders.has('Authorization')) {
    incomingHeaders.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  const res = await fetch(input, {
    ...init,
    credentials: 'same-origin',
    headers: incomingHeaders,
  });
  if (res.status === 401 && (inMemoryToken || isAuthenticatedSession)) {
    inMemoryToken = null;
    isAuthenticatedSession = false;
    if (onUnauthorizedHandler) onUnauthorizedHandler();
  }
  return res;
}

export async function restoreSession(): Promise<AuthUser | null> {
  try {
    const res = await fetch('/api/auth/me', {
      cache: 'no-store',
      credentials: 'same-origin',
      headers: getAuthHeaders(),
    });
    if (!res.ok) {
      isAuthenticatedSession = false;
      return null;
    }
    const json = await res.json().catch(() => ({}));
    if (json?.user && typeof json.user === 'object' && !json.user.isDefaultOperator) {
      isAuthenticatedSession = true;
      return json.user as AuthUser;
    }
    isAuthenticatedSession = false;
    return null;
  } catch {
    return null;
  }
}

export async function fetchAuthStatus(): Promise<{
  needsBootstrap: boolean;
  hasEnvAdmin: boolean;
}> {
  const res = await fetch('/api/auth/status', {
    cache: 'no-store',
    credentials: 'same-origin',
  });
  if (!res.ok) {
    throw new Error('Сервер авторизации недоступен.');
  }
  return (await res.json()) as { needsBootstrap: boolean; hasEnvAdmin: boolean };
}

export async function bootstrapAdminAccount(input: {
  username: string;
  displayName: string;
  password: string;
}): Promise<{ token: string; user: AuthUser }> {
  const res = await fetch('/api/auth/bootstrap', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'fetch',
    },
    body: JSON.stringify(input),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.token || !json.user) {
    throw new Error(json.error || 'Не удалось создать администратора.');
  }
  setAuthToken(json.token);
  return { token: json.token as string, user: json.user as AuthUser };
}

export async function loginWithPassword(
  username: string,
  password: string
): Promise<{ token: string; user: AuthUser }> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'fetch',
    },
    body: JSON.stringify({ username, password }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.token || !json.user) {
    throw new Error(json.error || 'Неверный логин или пароль.');
  }
  setAuthToken(json.token);
  return { token: json.token as string, user: json.user as AuthUser };
}

export async function logoutSession(): Promise<void> {
  try {
    if (inMemoryToken || isAuthenticatedSession) {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
        headers: getAuthHeaders(),
      });
    }
  } catch {
    // Ignore network error on logout
  } finally {
    inMemoryToken = null;
    isAuthenticatedSession = false;
  }
}

export async function changeOwnPassword(
  currentPassword: string,
  newPassword: string
): Promise<void> {
  const res = await authFetch('/api/auth/change-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ currentPassword, newPassword }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json.error || 'Не удалось изменить пароль.');
  }
  if (typeof json.token === 'string' && json.token) {
    setAuthToken(json.token);
  }
}

export async function fetchUsersList(): Promise<AuthUser[]> {
  const res = await authFetch('/api/users', { cache: 'no-store' });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json.error || 'Не удалось загрузить список пользователей.');
  }
  return Array.isArray(json.users) ? (json.users as AuthUser[]) : [];
}

export async function createUserAccount(input: {
  username: string;
  displayName: string;
  role: UserRole;
  password: string;
}): Promise<AuthUser> {
  const res = await authFetch('/api/users', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.user) {
    throw new Error(json.error || 'Не удалось создать пользователя.');
  }
  return json.user as AuthUser;
}

export async function updateUserAccount(
  id: string,
  patch: {
    displayName?: string;
    role?: UserRole;
    active?: boolean;
    password?: string;
  }
): Promise<AuthUser> {
  const res = await authFetch(`/api/users/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.user) {
    throw new Error(json.error || 'Не удалось обновить данные пользователя.');
  }
  return json.user as AuthUser;
}

export async function deleteUserAccount(id: string): Promise<void> {
  const res = await authFetch(`/api/users/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json.error || 'Не удалось удалить пользователя.');
  }
}

export async function fetchActivityLog(params?: {
  module?: string;
  role?: string;
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
}): Promise<{ entries: ActivityLogEntry[]; total: number; scope: 'all' | 'own' }> {
  const qs = new URLSearchParams();
  if (params?.module && params.module !== 'all') qs.set('module', params.module);
  if (params?.role && params.role !== 'all') qs.set('role', params.role);
  if (params?.search?.trim()) qs.set('search', params.search.trim());
  if (params?.dateFrom) qs.set('dateFrom', params.dateFrom);
  if (params?.dateTo) qs.set('dateTo', params.dateTo);
  if (params?.limit) qs.set('limit', String(params.limit));

  const res = await authFetch(`/api/audit-log?${qs.toString()}`, { cache: 'no-store' });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json.error || 'Не удалось загрузить журнал действий.');
  }
  return {
    entries: Array.isArray(json.entries) ? (json.entries as ActivityLogEntry[]) : [],
    total: typeof json.total === 'number' ? json.total : 0,
    scope: json.scope === 'own' ? 'own' : 'all',
  };
}

export function recordActivityEvent(payload: {
  module: 'cards' | 'equipment' | 'system';
  action: string;
  summary: string;
  details?: string;
}): void {
  if (!inMemoryToken) return;
  void authFetch('/api/audit-log/event', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }).catch(() => {
    // Non-blocking audit telemetry
  });
}
