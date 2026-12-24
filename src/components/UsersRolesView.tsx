import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  KeyRound,
  RefreshCw,
  Shield,
  Trash2,
  UserCheck,
  UserPlus,
  UserX,
} from 'lucide-react';
import {
  AuthUser,
  ROLE_DESCRIPTIONS_RU,
  ROLE_LABELS_RU,
  UserRole,
  createUserAccount,
  deleteUserAccount,
  fetchUsersList,
  updateUserAccount,
} from '../lib/authClient';

interface UsersRolesViewProps {
  currentUser: AuthUser;
}

const ROLES: UserRole[] = ['admin', 'manager', 'operator'];

function formatDateTimeRu(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const UsersRolesView: React.FC<UsersRolesViewProps> = ({ currentUser }) => {
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Create user form
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<UserRole>('operator');
  const [password, setPassword] = useState('');
  const [creating, setCreating] = useState(false);

  // Inline password reset & delete confirm
  const [resetUserId, setResetUserId] = useState<string | null>(null);
  const [resetPasswordVal, setResetPasswordVal] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    try {
      const list = await fetchUsersList();
      setUsers(list);
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Не удалось загрузить пользователей.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setCreating(true);
    try {
      const created = await createUserAccount({
        username: username.trim(),
        displayName: displayName.trim(),
        role,
        password,
      });
      setUsers((prev) => [...prev, created]);
      setUsername('');
      setDisplayName('');
      setPassword('');
      setRole('operator');
      setNotice({
        type: 'ok',
        text: `Создан пользователь «${created.displayName}» (${created.username}) — роль «${ROLE_LABELS_RU[created.role]}».`,
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Ошибка создания пользователя.',
      });
    } finally {
      setCreating(false);
    }
  };

  const handleRoleChange = async (user: AuthUser, nextRole: UserRole) => {
    if (user.role === nextRole) return;
    setBusyId(user.id);
    setNotice(null);
    try {
      const updated = await updateUserAccount(user.id, { role: nextRole });
      setUsers((prev) => prev.map((u) => (u.id === user.id ? updated : u)));
      setNotice({
        type: 'ok',
        text: `Роль пользователя «${updated.displayName}» изменена на «${ROLE_LABELS_RU[updated.role]}».`,
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Не удалось изменить роль.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleActive = async (user: AuthUser) => {
    setBusyId(user.id);
    setNotice(null);
    try {
      const updated = await updateUserAccount(user.id, { active: !user.active });
      setUsers((prev) => prev.map((u) => (u.id === user.id ? updated : u)));
      setNotice({
        type: 'ok',
        text: updated.active
          ? `Учётная запись «${updated.displayName}» разблокирована.`
          : `Учётная запись «${updated.displayName}» заблокирована.`,
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Не удалось изменить статус.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleResetPassword = async (user: AuthUser) => {
    if (!resetPasswordVal || resetPasswordVal.length < 6) {
      setNotice({ type: 'err', text: 'Новый пароль должен содержать минимум 6 символов.' });
      return;
    }
    setBusyId(user.id);
    setNotice(null);
    try {
      await updateUserAccount(user.id, { password: resetPasswordVal });
      setResetUserId(null);
      setResetPasswordVal('');
      setNotice({
        type: 'ok',
        text: `Пароль пользователя «${user.displayName}» обновлён (предыдущие сессии завершены).`,
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Не удалось сменить пароль.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (user: AuthUser) => {
    setBusyId(user.id);
    setNotice(null);
    try {
      await deleteUserAccount(user.id);
      setUsers((prev) => prev.filter((u) => u.id !== user.id));
      setConfirmDeleteId(null);
      setNotice({
        type: 'ok',
        text: `Пользователь «${user.displayName}» (${user.username}) удалён.`,
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Не удалось удалить пользователя.',
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      {notice && (
        <div
          className={`border rounded-lg px-4 py-3 text-xs font-medium ${
            notice.type === 'err'
              ? 'bg-[#FEF2F2] dark:bg-[#2A1519] border-[#DC2626] dark:border-[#F87171]/60 text-[#DC2626] dark:text-[#FCA5A5]'
              : 'bg-[#EDF7EF] dark:bg-[#16291A] border-[#2E8B3C] dark:border-[#46B958]/60 text-[#2E8B3C] dark:text-[#46B958]'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Role Matrix Summary */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {ROLES.map((r) => (
          <div
            key={r}
            className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4 space-y-1.5"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7] inline-flex items-center gap-1.5">
                <Shield
                  className={`w-3.5 h-3.5 ${
                    r === 'admin'
                      ? 'text-[#DC2626] dark:text-[#F87171]'
                      : r === 'manager'
                        ? 'text-[#9A7B00] dark:text-[#E6C800]'
                        : 'text-[#2E8B3C] dark:text-[#46B958]'
                  }`}
                />
                {ROLE_LABELS_RU[r]}
              </span>
              <span className="font-mono tabular-nums text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                {users.filter((u) => u.role === r && u.active).length} акт.
              </span>
            </div>
            <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] leading-relaxed">
              {ROLE_DESCRIPTIONS_RU[r]}
            </p>
          </div>
        ))}
      </section>

      {/* Add New User Form */}
      <section className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-5 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
            Добавить сотрудника
          </h2>
          <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA] mt-0.5">
            Пароли хранятся на сервере в зашифрованном виде (scrypt + уникальная соль)
          </p>
        </div>

        <form
          onSubmit={(e) => void handleCreate(e)}
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
        >
          <label className="space-y-1 text-xs">
            <span className="font-medium text-[#5B6470] dark:text-[#A7B0BA]">Логин</span>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="petrov_op"
              required
              className="w-full px-2.5 py-1.5 text-xs bg-[#F4F5F7] dark:bg-[#23282F] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7] font-mono"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-[#5B6470] dark:text-[#A7B0BA]">ФИО / Имя</span>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Петров С.И."
              required
              className="w-full px-2.5 py-1.5 text-xs bg-[#F4F5F7] dark:bg-[#23282F] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-[#5B6470] dark:text-[#A7B0BA]">Роль</span>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as UserRole)}
              className="w-full px-2.5 py-1.5 text-xs bg-[#F4F5F7] dark:bg-[#23282F] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
            >
              <option value="operator">Оператор (только сегодня)</option>
              <option value="manager">Начальник (все дни)</option>
              <option value="admin">Админ (полный доступ)</option>
            </select>
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-[#5B6470] dark:text-[#A7B0BA]">Пароль</span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Минимум 6 символов"
              required
              minLength={6}
              className="w-full px-2.5 py-1.5 text-xs bg-[#F4F5F7] dark:bg-[#23282F] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
            />
          </label>
          <button
            type="submit"
            disabled={creating}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#E6C800] hover:bg-[#F2D829] text-[#121417] rounded-md disabled:opacity-50 whitespace-nowrap"
          >
            <UserPlus className="w-3.5 h-3.5" />
            {creating ? 'Создание...' : 'Создать'}
          </button>
        </form>
      </section>

      {/* Users Table */}
      <section className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[#D4DAE1] dark:border-[#3A414B] flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
              Учётные записи ({users.length})
            </h2>
            <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA] mt-0.5">
              Изменение роли или сброс пароля немедленно завершает активную сессию сотрудника
            </p>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadUsers()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#121417] dark:text-[#F3F5F7] bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md hover:bg-[#ECEFF2] dark:hover:bg-[#2B313A]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Обновить
          </button>
        </div>

        <div className="overflow-auto max-h-[calc(100vh-220px)]">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 z-20 shadow-[0_1px_0_0_#D4DAE1] dark:shadow-[0_1px_0_0_#3A414B]">
              <tr className="border-b border-[#D4DAE1] dark:border-[#3A414B] bg-[#ECEFF2] dark:bg-[#23282F] text-[#5B6470] dark:text-[#A7B0BA]">
                <th className="py-2.5 px-5 font-semibold">Сотрудник</th>
                <th className="py-2.5 px-3 font-semibold">Логин</th>
                <th className="py-2.5 px-3 font-semibold">Роль</th>
                <th className="py-2.5 px-3 font-semibold">Статус</th>
                <th className="py-2.5 px-3 font-semibold">Последний вход</th>
                <th className="py-2.5 px-5 text-right font-semibold">Управление</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#D4DAE1] dark:divide-[#2B313A]">
              {users.map((u) => {
                const isSelf = u.id === currentUser.id;
                const isBusy = busyId === u.id;
                return (
                  <tr key={u.id} className="hover:bg-[#F4F5F7] dark:hover:bg-[#23282F]/60">
                    <td className="py-2.5 px-5 font-medium text-[#121417] dark:text-[#F3F5F7]">
                      {u.displayName}
                      {isSelf && (
                        <span className="ml-2 text-[11px] font-semibold text-[#2E8B3C] dark:text-[#46B958]">
                          · Вы
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[#5B6470] dark:text-[#A7B0BA]">
                      {u.username}
                    </td>
                    <td className="py-2.5 px-3">
                      <select
                        aria-label={`Роль пользователя ${u.displayName}`}
                        value={u.role}
                        disabled={isSelf || isBusy}
                        onChange={(e) => void handleRoleChange(u, e.target.value as UserRole)}
                        className="px-2 py-1 text-xs bg-[#F4F5F7] dark:bg-[#23282F] border border-[#BFC7D1] dark:border-[#3A414B] rounded text-[#121417] dark:text-[#F3F5F7] disabled:opacity-60"
                      >
                        <option value="admin">Админ</option>
                        <option value="manager">Начальник</option>
                        <option value="operator">Оператор</option>
                      </select>
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`font-medium ${
                          u.active
                            ? 'text-[#2E8B3C] dark:text-[#46B958]'
                            : 'text-[#DC2626] dark:text-[#F87171]'
                        }`}
                      >
                        {u.active ? 'Активен' : 'Заблокирован'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA] whitespace-nowrap">
                      {formatDateTimeRu(u.lastLoginAt)}
                    </td>
                    <td className="py-2.5 px-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        {resetUserId === u.id ? (
                          <div className="inline-flex items-center gap-1">
                            <input
                              type="password"
                              value={resetPasswordVal}
                              onChange={(e) => setResetPasswordVal(e.target.value)}
                              placeholder="Новый пароль"
                              className="w-28 px-2 py-1 text-[11px] bg-white dark:bg-[#1B1F24] border border-[#BFC7D1] dark:border-[#3A414B] rounded"
                            />
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleResetPassword(u)}
                              className="p-1 bg-[#E6C800] text-[#121417] rounded hover:bg-[#F2D829]"
                              title="Сохранить новый пароль"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setResetUserId(null);
                                setResetPasswordVal('');
                              }}
                              className="px-1.5 py-1 text-[11px] text-[#5B6470] dark:text-[#A7B0BA]"
                            >
                              Отмена
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setResetUserId(u.id);
                              setResetPasswordVal('');
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#121417] dark:text-[#F3F5F7] bg-[#F4F5F7] dark:bg-[#23282F] border border-[#BFC7D1] dark:border-[#3A414B] rounded hover:bg-[#ECEFF2] dark:hover:bg-[#2B313A]"
                            title="Сменить пароль"
                          >
                            <KeyRound className="w-3 h-3" />
                            Пароль
                          </button>
                        )}

                        {!isSelf && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleToggleActive(u)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA] bg-white dark:bg-[#1B1F24] border border-[#BFC7D1] dark:border-[#3A414B] rounded hover:text-[#121417] dark:hover:text-[#F3F5F7]"
                            title={u.active ? 'Заблокировать вход' : 'Разблокировать вход'}
                          >
                            {u.active ? (
                              <>
                                <UserX className="w-3 h-3" />
                                Блок
                              </>
                            ) : (
                              <>
                                <UserCheck className="w-3 h-3 text-[#2E8B3C]" />
                                Вкл
                              </>
                            )}
                          </button>
                        )}

                        {!isSelf &&
                          (confirmDeleteId === u.id ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleDelete(u)}
                                className="px-2 py-1 text-[11px] font-semibold text-white bg-[#DC2626] rounded hover:bg-[#B91C1C]"
                              >
                                Удалить
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-1.5 py-1 text-[11px] text-[#5B6470] dark:text-[#A7B0BA]"
                              >
                                Отмена
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setConfirmDeleteId(u.id)}
                              className="p-1 text-[#7A8491] dark:text-[#7B8591] hover:text-[#DC2626] dark:hover:text-[#F87171] rounded"
                              title="Удалить учётную запись"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          ))}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
