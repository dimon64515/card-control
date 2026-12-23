import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type UserRole = 'admin' | 'manager' | 'operator';

export interface StoredUserRecord {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  active: boolean;
  passwordSalt: string;
  passwordHash: string;
  tokenVersion: number;
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string | null;
}

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string | null;
  isEnvAdmin?: boolean;
}

interface UsersFilePayload {
  version: number;
  users: StoredUserRecord[];
}

export const ROLE_LABELS_RU: Record<UserRole, string> = {
  admin: 'Админ',
  manager: 'Начальник',
  operator: 'Оператор',
};

const VALID_ROLES = new Set<UserRole>(['admin', 'manager', 'operator']);
const USERNAME_RE = /^[a-zA-Z0-9._-]{3,32}$/;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

// Signing secret from environment with cryptographically random per-process fallback
const SESSION_SECRET: Buffer = process.env.AUTH_SESSION_SECRET
  ? crypto.createHash('sha256').update(process.env.AUTH_SESSION_SECRET).digest()
  : crypto.randomBytes(32);

export function isValidRole(value: unknown): value is UserRole {
  return typeof value === 'string' && VALID_ROLES.has(value as UserRole);
}

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export function validateUsername(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new Error('Укажите логин пользователя.');
  }
  const normalized = normalizeUsername(raw);
  if (!USERNAME_RE.test(normalized)) {
    throw new Error('Логин должен содержать 3–32 символа (латинские буквы, цифры, точка, _ или -).');
  }
  return normalized;
}

export function validateDisplayName(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new Error('Укажите имя или ФИО пользователя.');
  }
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  if (trimmed.length < 2 || trimmed.length > 80) {
    throw new Error('Имя пользователя должно быть от 2 до 80 символов.');
  }
  return trimmed;
}

export function validatePassword(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length < 6 || raw.length > 128) {
    throw new Error('Пароль должен содержать от 6 до 128 символов.');
  }
  return raw;
}

export function hashPassword(password: string, saltHex?: string): { salt: string; hash: string } {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return { salt, hash: derived.toString('hex') };
}

export function verifyPassword(password: string, salt: string, expectedHashHex: string): boolean {
  try {
    const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
    const expected = Buffer.from(expectedHashHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function getEnvAdminConfig(): { username: string; password: string } | null {
  const password = (process.env.ADMIN_PASSWORD || '').trim();
  if (!password) return null;
  const username = normalizeUsername(process.env.ADMIN_LOGIN || 'admin');
  return { username: username || 'admin', password };
}

export function toPublicUser(u: StoredUserRecord): PublicUser {
  return {
    id: u.id,
    username: u.username,
    displayName: u.displayName,
    role: u.role,
    active: u.active,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
    lastLoginAt: u.lastLoginAt,
  };
}

interface SessionPayload {
  uid: string;
  usr: string;
  role: UserRole;
  tv: number;
  env?: boolean;
  iat: number;
  exp: number;
  jti: string;
}

export class AuthStore {
  private readonly dataDir: string;
  private readonly usersFile: string;
  private readonly revokedJtis = new Map<string, number>();

  constructor(rootDir: string) {
    this.dataDir = path.join(rootDir, 'data');
    this.usersFile = path.join(this.dataDir, 'users.json');
  }

  private readAll(): StoredUserRecord[] {
    try {
      if (!fs.existsSync(this.usersFile)) return [];
      const raw = fs.readFileSync(this.usersFile, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<UsersFilePayload>;
      if (!Array.isArray(parsed.users)) return [];
      return parsed.users;
    } catch {
      return [];
    }
  }

  private writeAll(users: StoredUserRecord[]): void {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const payload: UsersFilePayload = { version: 1, users };
    const tmpPath = `${this.usersFile}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf-8');
    fs.renameSync(tmpPath, this.usersFile);
  }

  private pruneRevoked(): void {
    const now = Date.now();
    for (const [jti, exp] of this.revokedJtis.entries()) {
      if (exp <= now) this.revokedJtis.delete(jti);
    }
  }

  hasAnyUsers(): boolean {
    return this.readAll().length > 0;
  }

  needsBootstrap(): boolean {
    if (getEnvAdminConfig()) return false;
    return !this.hasAnyUsers();
  }

  listUsers(): PublicUser[] {
    return this.readAll()
      .map(toPublicUser)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  findById(id: string): StoredUserRecord | null {
    return this.readAll().find((u) => u.id === id) || null;
  }

  findByUsername(username: string): StoredUserRecord | null {
    const norm = normalizeUsername(username);
    return this.readAll().find((u) => u.username === norm) || null;
  }

  bootstrapAdmin(input: { username: string; displayName: string; password: string }): PublicUser {
    if (!this.needsBootstrap()) {
      throw new Error('Администратор уже настроен. Используйте стандартный вход.');
    }
    const username = validateUsername(input.username);
    const displayName = validateDisplayName(input.displayName);
    const password = validatePassword(input.password);
    const now = new Date().toISOString();
    const { salt, hash } = hashPassword(password);

    const record: StoredUserRecord = {
      id: `usr_${crypto.randomUUID()}`,
      username,
      displayName,
      role: 'admin',
      active: true,
      passwordSalt: salt,
      passwordHash: hash,
      tokenVersion: 1,
      createdAt: now,
      updatedAt: now,
      lastLoginAt: now,
    };

    this.writeAll([record]);
    return toPublicUser(record);
  }

  createUser(input: {
    username: string;
    displayName: string;
    role: UserRole;
    password: string;
  }): PublicUser {
    const username = validateUsername(input.username);
    const displayName = validateDisplayName(input.displayName);
    if (!isValidRole(input.role)) {
      throw new Error('Некорректная роль пользователя.');
    }
    const password = validatePassword(input.password);

    const users = this.readAll();
    if (users.some((u) => u.username === username)) {
      throw new Error(`Пользователь с логином «${username}» уже существует.`);
    }

    const envAdmin = getEnvAdminConfig();
    if (envAdmin && envAdmin.username === username) {
      throw new Error(`Логин «${username}» зарезервирован настройкой ADMIN_LOGIN в .env.`);
    }

    const now = new Date().toISOString();
    const { salt, hash } = hashPassword(password);
    const record: StoredUserRecord = {
      id: `usr_${crypto.randomUUID()}`,
      username,
      displayName,
      role: input.role,
      active: true,
      passwordSalt: salt,
      passwordHash: hash,
      tokenVersion: 1,
      createdAt: now,
      updatedAt: now,
      lastLoginAt: null,
    };

    users.push(record);
    this.writeAll(users);
    return toPublicUser(record);
  }

  updateUser(
    id: string,
    patch: {
      displayName?: unknown;
      role?: unknown;
      active?: unknown;
      password?: unknown;
    },
    actorId: string
  ): { user: PublicUser; changedFields: string[] } {
    const users = this.readAll();
    const idx = users.findIndex((u) => u.id === id);
    if (idx === -1) {
      throw new Error('Пользователь не найден.');
    }

    const current = users[idx];
    const updated: StoredUserRecord = { ...current };
    const changedFields: string[] = [];

    if (patch.displayName !== undefined) {
      const nextName = validateDisplayName(patch.displayName);
      if (nextName !== current.displayName) {
        updated.displayName = nextName;
        changedFields.push(`Имя: «${current.displayName}» → «${nextName}»`);
      }
    }

    if (patch.role !== undefined) {
      if (!isValidRole(patch.role)) {
        throw new Error('Некорректная роль пользователя.');
      }
      if (patch.role !== current.role) {
        if (current.id === actorId && patch.role !== 'admin') {
          throw new Error('Нельзя снять роль Администратора у самого себя.');
        }
        if (current.role === 'admin' && patch.role !== 'admin') {
          const otherActiveAdmins = users.filter(
            (u) => u.id !== current.id && u.role === 'admin' && u.active
          );
          if (otherActiveAdmins.length === 0 && !getEnvAdminConfig()) {
            throw new Error('В системе должен остаться хотя бы один активный Администратор.');
          }
        }
        updated.role = patch.role;
        updated.tokenVersion += 1;
        changedFields.push(
          `Роль: ${ROLE_LABELS_RU[current.role]} → ${ROLE_LABELS_RU[patch.role]}`
        );
      }
    }

    if (patch.active !== undefined) {
      if (typeof patch.active !== 'boolean') {
        throw new Error('Некорректное значение статуса активности.');
      }
      if (patch.active !== current.active) {
        if (current.id === actorId && !patch.active) {
          throw new Error('Нельзя заблокировать собственную учётную запись.');
        }
        if (current.role === 'admin' && !patch.active) {
          const otherActiveAdmins = users.filter(
            (u) => u.id !== current.id && u.role === 'admin' && u.active
          );
          if (otherActiveAdmins.length === 0 && !getEnvAdminConfig()) {
            throw new Error('Нельзя отключить последнего активного Администратора.');
          }
        }
        updated.active = patch.active;
        updated.tokenVersion += 1;
        changedFields.push(patch.active ? 'Статус: разблокирован' : 'Статус: заблокирован');
      }
    }

    if (patch.password !== undefined && patch.password !== '') {
      const nextPassword = validatePassword(patch.password);
      const { salt, hash } = hashPassword(nextPassword);
      updated.passwordSalt = salt;
      updated.passwordHash = hash;
      updated.tokenVersion += 1;
      changedFields.push('Пароль обновлён');
    }

    updated.updatedAt = new Date().toISOString();
    users[idx] = updated;
    this.writeAll(users);
    return { user: toPublicUser(updated), changedFields };
  }

  deleteUser(id: string, actorId: string): PublicUser {
    const users = this.readAll();
    const target = users.find((u) => u.id === id);
    if (!target) {
      throw new Error('Пользователь не найден.');
    }
    if (target.id === actorId) {
      throw new Error('Нельзя удалить собственную учётную запись.');
    }
    if (target.role === 'admin') {
      const otherActiveAdmins = users.filter(
        (u) => u.id !== target.id && u.role === 'admin' && u.active
      );
      if (otherActiveAdmins.length === 0 && !getEnvAdminConfig()) {
        throw new Error('Нельзя удалить последнего активного Администратора.');
      }
    }
    this.writeAll(users.filter((u) => u.id !== id));
    return toPublicUser(target);
  }

  authenticate(usernameRaw: string, passwordRaw: string): PublicUser | null {
    const username = normalizeUsername(usernameRaw || '');
    const password = typeof passwordRaw === 'string' ? passwordRaw : '';
    if (!username || !password) return null;

    // Configured .env ADMIN_PASSWORD always works as override for ADMIN_LOGIN
    const envAdmin = getEnvAdminConfig();
    if (envAdmin && username === envAdmin.username) {
      const a = Buffer.from(password, 'utf-8');
      const b = Buffer.from(envAdmin.password, 'utf-8');
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        const now = new Date().toISOString();
        return {
          id: 'env_admin',
          username: envAdmin.username,
          displayName: 'Администратор (.env)',
          role: 'admin',
          active: true,
          createdAt: now,
          updatedAt: now,
          lastLoginAt: now,
          isEnvAdmin: true,
        };
      }
    }

    const users = this.readAll();
    const idx = users.findIndex((u) => u.username === username);
    if (idx === -1) return null;

    const record = users[idx];
    if (!record.active) return null;

    if (!verifyPassword(password, record.passwordSalt, record.passwordHash)) {
      return null;
    }

    const now = new Date().toISOString();
    users[idx] = { ...record, lastLoginAt: now };
    this.writeAll(users);
    return toPublicUser(users[idx]);
  }

  changeOwnPassword(userId: string, currentPassword: string, newPassword: string): void {
    if (userId === 'env_admin') {
      throw new Error('Пароль администратора из .env меняется только в файле .env на сервере.');
    }
    const users = this.readAll();
    const idx = users.findIndex((u) => u.id === userId);
    if (idx === -1) {
      throw new Error('Пользователь не найден.');
    }
    const record = users[idx];
    if (!verifyPassword(currentPassword, record.passwordSalt, record.passwordHash)) {
      throw new Error('Текущий пароль указан неверно.');
    }
    const validated = validatePassword(newPassword);
    const { salt, hash } = hashPassword(validated);
    users[idx] = {
      ...record,
      passwordSalt: salt,
      passwordHash: hash,
      tokenVersion: record.tokenVersion + 1,
      updatedAt: new Date().toISOString(),
    };
    this.writeAll(users);
  }

  issueSessionToken(user: PublicUser): string {
    const now = Date.now();
    const stored = user.isEnvAdmin ? null : this.findById(user.id);
    const payload: SessionPayload = {
      uid: user.id,
      usr: user.username,
      role: user.role,
      tv: stored ? stored.tokenVersion : 1,
      env: user.isEnvAdmin ? true : undefined,
      iat: now,
      exp: now + SESSION_TTL_MS,
      jti: crypto.randomBytes(12).toString('hex'),
    };
    const encoded = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
    const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
    return `${encoded}.${sig}`;
  }

  verifySessionToken(token: string): { user: PublicUser; jti: string; exp: number } | null {
    if (!token || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    if (!encoded || !sig) return null;

    const expectedSig = crypto
      .createHmac('sha256', SESSION_SECRET)
      .update(encoded)
      .digest('base64url');
    const a = Buffer.from(sig, 'utf-8');
    const b = Buffer.from(expectedSig, 'utf-8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

    let payload: SessionPayload;
    try {
      payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as SessionPayload;
    } catch {
      return null;
    }

    if (!payload || typeof payload.exp !== 'number' || payload.exp <= Date.now()) {
      return null;
    }
    if (this.revokedJtis.has(payload.jti)) {
      return null;
    }

    if (payload.env) {
      const envAdmin = getEnvAdminConfig();
      if (!envAdmin || payload.usr !== envAdmin.username) return null;
      const now = new Date().toISOString();
      return {
        user: {
          id: 'env_admin',
          username: envAdmin.username,
          displayName: 'Администратор (.env)',
          role: 'admin',
          active: true,
          createdAt: now,
          updatedAt: now,
          lastLoginAt: now,
          isEnvAdmin: true,
        },
        jti: payload.jti,
        exp: payload.exp,
      };
    }

    const record = this.findById(payload.uid);
    if (!record || !record.active) return null;
    if (record.tokenVersion !== payload.tv) return null;

    return {
      user: toPublicUser(record),
      jti: payload.jti,
      exp: payload.exp,
    };
  }

  revokeToken(token: string): void {
    this.pruneRevoked();
    const verified = this.verifySessionToken(token);
    if (verified) {
      this.revokedJtis.set(verified.jti, verified.exp);
    }
  }
}
