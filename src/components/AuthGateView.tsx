import React, { useState } from 'react';
import { KeyRound, Lock, ShieldCheck, UserPlus, X } from 'lucide-react';
import {
  AuthUser,
  bootstrapAdminAccount,
  loginWithPassword,
} from '../lib/authClient';

interface AuthGateViewProps {
  needsBootstrap: boolean;
  onAuthenticated: (user: AuthUser) => void;
  onClose?: () => void;
}

export const AuthGateView: React.FC<AuthGateViewProps> = ({
  needsBootstrap,
  onAuthenticated,
  onClose,
}) => {
  const [username, setUsername] = useState(needsBootstrap ? 'admin' : '');
  const [displayName, setDisplayName] = useState(needsBootstrap ? 'Администратор' : '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!username.trim() || !password) {
      setError('Введите логин и пароль.');
      return;
    }

    if (needsBootstrap) {
      if (!displayName.trim()) {
        setError('Укажите имя администратора.');
        return;
      }
      if (password.length < 6) {
        setError('Пароль должен содержать минимум 6 символов.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Пароли не совпадают.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = needsBootstrap
        ? await bootstrapAdminAccount({
            username: username.trim(),
            displayName: displayName.trim(),
            password,
          })
        : await loginWithPassword(username.trim(), password);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка авторизации.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className={
        onClose
          ? 'fixed inset-0 z-50 bg-[#121417]/55 dark:bg-black/75 flex items-center justify-center p-4'
          : 'min-h-screen bg-[#F4F5F7] dark:bg-[#121417] text-[#121417] dark:text-[#F3F5F7] flex items-center justify-center p-4'
      }
      onClick={onClose ? (e) => { if (e.target === e.currentTarget) onClose(); } : undefined}
    >
      <div className="w-full max-w-md bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-xl shadow-xl overflow-hidden text-[#121417] dark:text-[#F3F5F7]">
        {/* Brand Header */}
        <div className="px-6 py-5 border-b border-[#D4DAE1] dark:border-[#3A414B] bg-[#ECEFF2]/60 dark:bg-[#23282F] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <svg
              width="32"
              height="32"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
              className="shrink-0"
            >
              <rect
                width="24"
                height="24"
                rx="6"
                className="fill-[#121417] dark:fill-[#121417]"
              />
              <path
                d="M7.2 15.2C7.2 11.4 10.2 8.4 14 8.4C15 8.4 16 8.7 16 9.4C16 13.2 13 16.2 9.2 16.2C8.2 16.2 7.2 15.9 7.2 15.2Z"
                fill="#E6C800"
              />
              <path
                d="M14.2 8.1C14.8 6.2 16.5 5.2 18.2 5.4C17.8 7.1 16.4 8.3 14.2 8.1Z"
                fill="#2E8B3C"
              />
              <path
                d="M9.3 17L14.5 11.8"
                stroke="#121417"
                strokeWidth="1.35"
                strokeLinecap="round"
              />
            </svg>
            <div className="min-w-0">
              <h1 className="text-base font-bold tracking-tight text-[#121417] dark:text-[#F3F5F7]">
                АГНКС «Лимон»
              </h1>
              <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                {needsBootstrap
                  ? 'Первичная настройка учётной записи Администратора'
                  : 'Вход для Начальника или Администратора'}
              </p>
            </div>
          </div>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Закрыть"
              className="p-1.5 rounded-md text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#121417] dark:hover:text-[#F3F5F7] hover:bg-[#ECEFF2] dark:hover:bg-[#1B1F24] shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-6 space-y-4">
          {needsBootstrap && (
            <div className="bg-[#FDF8D6] dark:bg-[#2E2B14] border border-[#E6C800]/60 dark:border-[#E6C800]/40 rounded-lg px-3.5 py-2.5 text-xs text-[#121417] dark:text-[#F3F5F7] flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-[#9A7B00] dark:text-[#E6C800] shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <p className="font-semibold">Первый запуск системы ролей</p>
                <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                  Создайте первого Администратора. После входа вы сможете добавить учётные записи
                  для ролей «Начальник» и «Оператор».
                </p>
              </div>
            </div>
          )}

          {error && (
            <div className="bg-[#FEF2F2] dark:bg-[#2A1519] border border-[#DC2626]/60 dark:border-[#F87171]/60 rounded-lg px-3.5 py-2.5 text-xs text-[#DC2626] dark:text-[#FCA5A5] font-medium">
              {error}
            </div>
          )}

          <label className="block space-y-1 text-xs">
            <span className="font-medium text-[#5B6470] dark:text-[#A7B0BA]">Логин</span>
            <input
              type="text"
              autoComplete="username"
              autoFocus
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Например: admin или ivanov"
              className="w-full px-3 py-2 text-xs bg-[#F4F5F7] dark:bg-[#23282F] border border-[#BFC7D1] dark:border-[#3A414B] rounded-lg text-[#121417] dark:text-[#F3F5F7] outline-none focus:border-[#E6C800]"
            />
          </label>

          {needsBootstrap && (
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-[#5B6470] dark:text-[#A7B0BA]">
                ФИО / Отображаемое имя
              </span>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Например: Иванов А.В."
                className="w-full px-3 py-2 text-xs bg-[#F4F5F7] dark:bg-[#23282F] border border-[#BFC7D1] dark:border-[#3A414B] rounded-lg text-[#121417] dark:text-[#F3F5F7] outline-none focus:border-[#E6C800]"
              />
            </label>
          )}

          <label className="block space-y-1 text-xs">
            <span className="font-medium text-[#5B6470] dark:text-[#A7B0BA]">Пароль</span>
            <input
              type="password"
              autoComplete={needsBootstrap ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={needsBootstrap ? 'Минимум 6 символов' : 'Введите пароль'}
              className="w-full px-3 py-2 text-xs bg-[#F4F5F7] dark:bg-[#23282F] border border-[#BFC7D1] dark:border-[#3A414B] rounded-lg text-[#121417] dark:text-[#F3F5F7] outline-none focus:border-[#E6C800]"
            />
          </label>

          {needsBootstrap && (
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-[#5B6470] dark:text-[#A7B0BA]">
                Повторите пароль
              </span>
              <input
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Повторите пароль"
                className="w-full px-3 py-2 text-xs bg-[#F4F5F7] dark:bg-[#23282F] border border-[#BFC7D1] dark:border-[#3A414B] rounded-lg text-[#121417] dark:text-[#F3F5F7] outline-none focus:border-[#E6C800]"
              />
            </label>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold bg-[#E6C800] hover:bg-[#F2D829] text-[#121417] rounded-lg disabled:opacity-60 transition-colors"
          >
            {needsBootstrap ? (
              <>
                <UserPlus className="w-4 h-4" />
                {submitting ? 'Создание...' : 'Создать Администратора и войти'}
              </>
            ) : (
              <>
                <KeyRound className="w-4 h-4" />
                {submitting ? 'Проверка...' : 'Войти в систему'}
              </>
            )}
          </button>

          <div className="pt-2 border-t border-[#D4DAE1] dark:border-[#3A414B] text-[11px] text-[#5B6470] dark:text-[#A7B0BA] flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5">
              <Lock className="w-3 h-3 shrink-0" />
              Оператор работает по умолчанию без входа
            </span>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="font-semibold text-[#121417] dark:text-[#F3F5F7] hover:underline whitespace-nowrap"
              >
                Остаться оператором
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};
