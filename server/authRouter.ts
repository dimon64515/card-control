import express from 'express';
import type { NextFunction, Request, Response, Router } from 'express';
import {
  AuthStore,
  PublicUser,
  ROLE_LABELS_RU,
  UserRole,
  getEnvAdminConfig,
  isValidRole,
} from './authStore.ts';
import { ActivityLogStore, ActivityModule } from './activityLog.ts';
import { isSameOriginOrFetchHeader } from './shelfSession.ts';

export interface AuthenticatedRequest extends Request {
  authUser?: PublicUser;
  authToken?: string;
}

export const DEFAULT_OPERATOR_USER: PublicUser = {
  id: 'default_operator',
  username: 'operator',
  displayName: 'Оператор (по умолчанию)',
  role: 'operator',
  active: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  lastLoginAt: null,
};

const VALID_CLIENT_MODULES = new Set<ActivityModule>(['cards', 'equipment', 'system']);
const SESSION_COOKIE_NAME = 'limon_session';
const SESSION_COOKIE_MAX_AGE_SEC = 12 * 60 * 60;

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const match = /^Bearer\s+([A-Za-z0-9._-]+)$/i.exec(header.trim());
  return match ? match[1] : null;
}

export function extractSessionCookie(req: Request): string | null {
  const raw = req.headers.cookie;
  if (!raw || typeof raw !== 'string') return null;
  const parts = raw.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    if (name !== SESSION_COOKIE_NAME) continue;
    const val = part.slice(idx + 1).trim();
    if (/^[A-Za-z0-9._-]{16,512}$/.test(val)) {
      return val;
    }
  }
  return null;
}

export function extractSessionToken(req: Request): string | null {
  return extractBearerToken(req) || extractSessionCookie(req);
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const fwdProto = req.headers['x-forwarded-proto'];
  if (typeof fwdProto === 'string' && fwdProto.split(',')[0].trim().toLowerCase() === 'https') {
    return true;
  }
  return false;
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const attrs = [
    `${SESSION_COOKIE_NAME}=${token}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${SESSION_COOKIE_MAX_AGE_SEC}`,
  ];
  if (isHttpsRequest(req)) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
  ];
  if (isHttpsRequest(req)) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

export function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim().slice(0, 64);
  }
  return (req.socket?.remoteAddress || '').slice(0, 64);
}

export function createAuthMiddleware(authStore: AuthStore) {
  const requireAuth = (req: Request, res: Response, next: NextFunction): void => {
    const token = extractSessionToken(req);
    if (!token) {
      res.status(401).json({ error: 'Требуется авторизация в системе.' });
      return;
    }
    const verified = authStore.verifySessionToken(token);
    if (!verified) {
      if (extractSessionCookie(req)) {
        clearSessionCookie(req, res);
      }
      res.status(401).json({ error: 'Сессия недействительна или истекла. Выполните вход снова.' });
      return;
    }
    const authReq = req as AuthenticatedRequest;
    authReq.authUser = verified.user;
    authReq.authToken = token;
    next();
  };

  const requireRole =
    (...allowedRoles: UserRole[]) =>
    (req: Request, res: Response, next: NextFunction): void => {
      const authReq = req as AuthenticatedRequest;
      const user = authReq.authUser;
      if (!user) {
        res.status(401).json({ error: 'Требуется авторизация в системе.' });
        return;
      }
      if (!allowedRoles.includes(user.role)) {
        res.status(403).json({
          error: `Недостаточно прав для роли «${ROLE_LABELS_RU[user.role]}».`,
        });
        return;
      }
      next();
    };

  // Resolves signed-in user from Bearer header or HttpOnly session cookie; otherwise defaults to station Operator.
  // If an explicit invalid Bearer token IS sent, returns 401 so the client transitions cleanly back to Operator.
  // If a stale session cookie is present (e.g. after server restart), clears it and falls back cleanly to Operator.
  const resolveActorOrOperator = (req: Request, res: Response, next: NextFunction): void => {
    const authHeader = req.headers.authorization;
    const authReq = req as AuthenticatedRequest;

    if (authHeader && typeof authHeader === 'string' && authHeader.trim()) {
      const bearer = extractBearerToken(req);
      if (!bearer) {
        res.status(401).json({ error: 'Некорректный формат токена авторизации.' });
        return;
      }
      const verified = authStore.verifySessionToken(bearer);
      if (!verified) {
        clearSessionCookie(req, res);
        res.status(401).json({ error: 'Сессия истекла. Переключение в режим Оператора.' });
        return;
      }
      authReq.authUser = verified.user;
      authReq.authToken = bearer;
      next();
      return;
    }

    const cookieToken = extractSessionCookie(req);
    if (cookieToken) {
      const verified = authStore.verifySessionToken(cookieToken);
      if (verified) {
        authReq.authUser = verified.user;
        authReq.authToken = cookieToken;
        next();
        return;
      }
      clearSessionCookie(req, res);
    }

    authReq.authUser = DEFAULT_OPERATOR_USER;
    authReq.authToken = undefined;
    next();
  };

  return { requireAuth, resolveActorOrOperator, requireRole };
}

export function createAuthAndAdminRouter(
  authStore: AuthStore,
  activityLog: ActivityLogStore
): Router {
  const router = express.Router();
  const { requireAuth, resolveActorOrOperator, requireRole } = createAuthMiddleware(authStore);

  // Simple in-memory login rate limiter per IP (protects local login from brute force)
  const failedAttempts = new Map<string, { count: number; resetAt: number }>();
  const checkRateLimit = (ip: string): boolean => {
    const now = Date.now();
    const rec = failedAttempts.get(ip);
    if (!rec || rec.resetAt <= now) return true;
    return rec.count < 15;
  };
  const recordFailure = (ip: string): void => {
    const now = Date.now();
    const rec = failedAttempts.get(ip);
    if (!rec || rec.resetAt <= now) {
      failedAttempts.set(ip, { count: 1, resetAt: now + 5 * 60_000 });
    } else {
      rec.count += 1;
    }
  };
  const clearFailure = (ip: string): void => {
    failedAttempts.delete(ip);
  };

  // Public auth status (only reveals whether first-run admin setup is needed)
  router.get('/auth/status', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      needsBootstrap: authStore.needsBootstrap(),
      hasEnvAdmin: Boolean(getEnvAdminConfig()),
    });
  });

  // One-time first-run Admin bootstrap (atomically locks once an admin is created)
  router.post('/auth/bootstrap', (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }
    try {
      const user = authStore.bootstrapAdmin({
        username: req.body?.username,
        displayName: req.body?.displayName,
        password: req.body?.password,
      });
      const token = authStore.issueSessionToken(user);
      setSessionCookie(req, res, token);
      activityLog.append({
        userId: user.id,
        username: user.username,
        displayName: user.displayName,
        role: user.role,
        module: 'auth',
        action: 'bootstrap_admin',
        summary: `Первичная настройка: создан администратор «${user.displayName}» (${user.username})`,
        ip: getClientIp(req),
      });
      res.setHeader('Cache-Control', 'no-store');
      res.status(201).json({ token, user });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Не удалось создать администратора.',
      });
    }
  });

  // Login with username & password -> sets HttpOnly cookie and returns Bearer token
  router.post('/auth/login', (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }
    const ip = getClientIp(req);
    if (!checkRateLimit(ip)) {
      res.status(429).json({
        error: 'Слишком много неудачных попыток входа. Повторите через 5 минут.',
      });
      return;
    }

    const username = typeof req.body?.username === 'string' ? req.body.username : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const user = authStore.authenticate(username, password);
    if (!user) {
      recordFailure(ip);
      activityLog.append({
        userId: 'anonymous',
        username: username.trim().slice(0, 40) || '—',
        displayName: 'Неизвестный пользователь',
        role: 'system',
        module: 'auth',
        action: 'login_failed',
        summary: `Неудачная попытка входа под логином «${username.trim().slice(0, 40) || '—'}»`,
        ip,
      });
      res.status(401).json({ error: 'Неверный логин или пароль, либо учётная запись отключена.' });
      return;
    }

    clearFailure(ip);
    const token = authStore.issueSessionToken(user);
    setSessionCookie(req, res, token);
    activityLog.append({
      userId: user.id,
      username: user.username,
      displayName: user.displayName,
      role: user.role,
      module: 'auth',
      action: 'login',
      summary: `Вход в систему (${ROLE_LABELS_RU[user.role]})`,
      ip,
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ token, user });
  });

  // Validate active session (works via HttpOnly cookie or Bearer token)
  router.get('/auth/me', requireAuth, (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    res.setHeader('Cache-Control', 'no-store');
    res.json({ user: authReq.authUser });
  });

  // Logout & revoke current token + clear HttpOnly cookie
  router.post('/auth/logout', (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }
    const token = extractSessionToken(req);
    const verified = token ? authStore.verifySessionToken(token) : null;
    if (token) {
      authStore.revokeToken(token);
    }
    clearSessionCookie(req, res);
    if (verified?.user) {
      activityLog.append({
        userId: verified.user.id,
        username: verified.user.username,
        displayName: verified.user.displayName,
        role: verified.user.role,
        module: 'auth',
        action: 'logout',
        summary: 'Выход из системы',
        ip: getClientIp(req),
      });
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true });
  });

  // Self password change
  router.post('/auth/change-password', requireAuth, (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }
    const authReq = req as AuthenticatedRequest;
    const user = authReq.authUser!;
    try {
      authStore.changeOwnPassword(
        user.id,
        typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '',
        typeof req.body?.newPassword === 'string' ? req.body.newPassword : ''
      );
      const updated = authStore.findById(user.id);
      const newToken = updated ? authStore.issueSessionToken({ ...user }) : undefined;
      if (newToken) {
        setSessionCookie(req, res, newToken);
      }
      activityLog.append({
        userId: user.id,
        username: user.username,
        displayName: user.displayName,
        role: user.role,
        module: 'auth',
        action: 'change_password',
        summary: 'Пользователь сменил собственный пароль',
        ip: getClientIp(req),
      });
      res.json({ ok: true, token: newToken });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Не удалось изменить пароль.',
      });
    }
  });

  // --- Admin User Management (RBAC: admin only) ---
  router.get('/users', requireAuth, requireRole('admin'), (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ users: authStore.listUsers() });
  });

  router.post('/users', requireAuth, requireRole('admin'), (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }
    const actor = (req as AuthenticatedRequest).authUser!;
    try {
      const role = req.body?.role;
      if (!isValidRole(role)) {
        res.status(400).json({ error: 'Выберите корректную роль: Админ, Начальник или Оператор.' });
        return;
      }
      const created = authStore.createUser({
        username: req.body?.username,
        displayName: req.body?.displayName,
        role,
        password: req.body?.password,
      });
      activityLog.append({
        userId: actor.id,
        username: actor.username,
        displayName: actor.displayName,
        role: actor.role,
        module: 'users',
        action: 'user_create',
        summary: `Создан пользователь «${created.displayName}» (${created.username}) с ролью «${ROLE_LABELS_RU[created.role]}»`,
        ip: getClientIp(req),
      });
      res.status(201).json({ user: created });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Не удалось создать пользователя.',
      });
    }
  });

  router.patch('/users/:id', requireAuth, requireRole('admin'), (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }
    const actor = (req as AuthenticatedRequest).authUser!;
    const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    try {
      const { user, changedFields } = authStore.updateUser(
        id,
        {
          displayName: req.body?.displayName,
          role: req.body?.role,
          active: req.body?.active,
          password: req.body?.password,
        },
        actor.id
      );
      if (changedFields.length > 0) {
        activityLog.append({
          userId: actor.id,
          username: actor.username,
          displayName: actor.displayName,
          role: actor.role,
          module: 'users',
          action: 'user_update',
          summary: `Изменён пользователь «${user.displayName}» (${user.username})`,
          details: changedFields.join('; '),
          ip: getClientIp(req),
        });
      }
      res.json({ user });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Не удалось обновить пользователя.',
      });
    }
  });

  router.delete('/users/:id', requireAuth, requireRole('admin'), (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }
    const actor = (req as AuthenticatedRequest).authUser!;
    const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    try {
      const deleted = authStore.deleteUser(id, actor.id);
      activityLog.append({
        userId: actor.id,
        username: actor.username,
        displayName: actor.displayName,
        role: actor.role,
        module: 'users',
        action: 'user_delete',
        summary: `Удалён пользователь «${deleted.displayName}» (${deleted.username}, роль: ${ROLE_LABELS_RU[deleted.role]})`,
        ip: getClientIp(req),
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Не удалось удалить пользователя.',
      });
    }
  });

  // --- Activity Log API ---
  // Admins & Managers see the full station activity log; Operators (including default) see only their own actions.
  router.get('/audit-log', resolveActorOrOperator, (req: Request, res: Response) => {
    const actor = (req as AuthenticatedRequest).authUser!;
    res.setHeader('Cache-Control', 'no-store');
    const result = activityLog.query({
      module:
        actor.role === 'operator'
          ? 'equipment'
          : typeof req.query.module === 'string'
            ? req.query.module
            : undefined,
      role: typeof req.query.role === 'string' ? req.query.role : undefined,
      username:
        actor.role === 'operator'
          ? actor.username
          : typeof req.query.username === 'string'
            ? req.query.username
            : undefined,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      dateFrom: typeof req.query.dateFrom === 'string' ? req.query.dateFrom : undefined,
      dateTo: typeof req.query.dateTo === 'string' ? req.query.dateTo : undefined,
      limit: Number(req.query.limit) || 300,
    });
    res.json({
      entries: result.entries,
      total: result.total,
      scope: actor.role === 'operator' ? 'own' : 'all',
    });
  });

  // Record client-initiated audit actions (e.g. card status change, CSV upload, rule change)
  router.post('/audit-log/event', resolveActorOrOperator, (req: Request, res: Response) => {
    if (!isSameOriginOrFetchHeader(req)) {
      res.status(403).json({ error: 'Запрос отклонён проверкой источника.' });
      return;
    }
    const actor = (req as AuthenticatedRequest).authUser!;
    const modRaw = typeof req.body?.module === 'string' ? req.body.module.trim() : 'cards';
    const moduleName: ActivityModule = VALID_CLIENT_MODULES.has(modRaw as ActivityModule)
      ? (modRaw as ActivityModule)
      : 'cards';

    if (actor.role === 'operator' && moduleName === 'cards') {
      res.status(403).json({ error: 'Раздел «Карты» недоступен для роли «Оператор».' });
      return;
    }

    const action =
      typeof req.body?.action === 'string' && req.body.action.trim()
        ? req.body.action.trim().slice(0, 64)
        : 'action';
    const summary =
      typeof req.body?.summary === 'string' ? req.body.summary.trim().slice(0, 500) : '';
    const details =
      typeof req.body?.details === 'string' && req.body.details.trim()
        ? req.body.details.trim().slice(0, 2000)
        : undefined;

    if (!summary) {
      res.status(400).json({ error: 'Не указано описание действия.' });
      return;
    }

    const entry = activityLog.append({
      userId: actor.id,
      username: actor.username,
      displayName: actor.displayName,
      role: actor.role,
      module: moduleName,
      action,
      summary,
      details,
      ip: getClientIp(req),
    });
    res.status(201).json({ ok: true, entry });
  });

  return router;
}
