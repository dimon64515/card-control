import React, { useEffect, useState } from 'react';
import {
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  MapPin,
  ShieldCheck,
  User,
  UserPlus,
  Wifi,
  X,
  Zap,
} from 'lucide-react';
import {
  AuthUser,
  bootstrapAdminAccount,
  loginWithPassword,
} from '../lib/authClient';
import { StationScene3D } from './StationScene3D';
import { LimonBrandLogo } from './LimonBrandLogo';

interface AuthGateViewProps {
  needsBootstrap: boolean;
  shelfConnected?: boolean;
  onAuthenticated: (user: AuthUser) => void;
  onClose?: () => void;
}

export const AuthGateView: React.FC<AuthGateViewProps> = ({
  needsBootstrap,
  shelfConnected = false,
  onAuthenticated,
  onClose,
}) => {
  const [username, setUsername] = useState(needsBootstrap ? 'admin' : '');
  const [displayName, setDisplayName] = useState(needsBootstrap ? 'Администратор' : '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!onClose) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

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
      role="dialog"
      aria-label="Вход в CRM-систему АГНКС «Лимон»"
      className="fixed inset-0 z-[80] print:hidden bg-[#12161B] text-[#F3F5F7] overflow-y-auto"
    >
      {/* Full-viewport 2.5D + WebGL station scene (framed on the right in login mode) */}
      <div className="fixed inset-0 pointer-events-none">
        <StationScene3D mode="login" />
        {/* Smooth left-side dark scrim ensuring WCAG AA readability for the login column */}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-r from-[#12161B] via-[#12161B]/92 lg:via-[#12161B]/82 to-transparent lg:w-[58%]"
        />
      </div>

      {/* Top-right subtle close button back to Operator mode */}
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          title="Вернуться в режим Оператора (Esc)"
          aria-label="Вернуться в режим Оператора"
          className="fixed top-5 right-5 z-20 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-[#C2CBD5] hover:text-[#F3F5F7] bg-[#161B22]/90 hover:bg-[#1E252F] border border-white/12 transition-colors whitespace-nowrap"
        >
          <X className="w-4 h-4 shrink-0" />
          <span className="hidden sm:inline">Остаться оператором</span>
        </button>
      )}

      {/* Split Layout: Brand + Live Login Form Left, Live 3D Station Visible Right */}
      <div className="relative z-10 min-h-screen w-full max-w-[1440px] mx-auto px-6 sm:px-10 lg:px-14 py-8 flex flex-col justify-between">
        <div className="my-auto w-full max-w-[420px] space-y-6">
          {/* Official Brand Header */}
          <div className="flex items-center gap-4">
            <LimonBrandLogo height={64} />
            <div className="leading-tight">
              <div className="text-xs font-semibold tracking-[0.14em] uppercase text-[#C4CDD7]">
                АГНКС
              </div>
              <div className="text-2xl font-extrabold tracking-tight text-[#F5D428]">
                ЛИМОН
              </div>
              <div className="text-xs text-[#9AA4B0] mt-0.5">г. Георгиевск</div>
            </div>
          </div>

          {/* System Heading */}
          <div className="space-y-1">
            <h1 className="text-3xl sm:text-[34px] font-extrabold tracking-tight text-[#F3F5F7] leading-tight">
              CRM-СИСТЕМА
            </h1>
            <p className="text-sm text-[#A7B0BA]">
              {needsBootstrap
                ? 'Первичная настройка учётной записи Администратора'
                : 'Управление и аналитика АГНКС'}
            </p>
          </div>

          {/* Auth Card (solid dark translucent surface without backdrop-filter over WebGL) */}
          <div className="bg-[#181E26]/92 border border-white/12 rounded-xl p-5 sm:p-6 shadow-2xl">
            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              {needsBootstrap && (
                <div className="bg-[#2B2714] border border-[#E6C800]/45 rounded-lg px-3.5 py-2.5 text-xs text-[#F3F5F7] flex items-start gap-2.5">
                  <ShieldCheck className="w-4 h-4 text-[#F5D428] shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <p className="font-semibold">Первый запуск системы ролей</p>
                    <p className="text-[11px] text-[#C4CDD7]">
                      Создайте первого Администратора. После входа можно добавить учётные записи для
                      Начальника и Оператора.
                    </p>
                  </div>
                </div>
              )}

              {error && (
                <div className="bg-[#2A1519] border border-[#F87171]/60 rounded-lg px-3.5 py-2.5 text-xs text-[#FCA5A5] font-medium">
                  {error}
                </div>
              )}

              <div className="space-y-3">
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-[#A7B0BA]">Логин</span>
                  <div className="relative">
                    <User className="w-4 h-4 text-[#8B95A3] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      autoComplete="username"
                      autoFocus
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="Логин (например: admin)"
                      className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-[#232B35] border border-white/12 rounded-lg text-[#F3F5F7] placeholder:text-[#7E8896] outline-none focus:border-[#F5D428] transition-colors"
                    />
                  </div>
                </label>

                {needsBootstrap && (
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-[#A7B0BA]">
                      ФИО / Отображаемое имя
                    </span>
                    <input
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Например: Иванов А.В."
                      className="w-full px-3.5 py-2.5 text-sm bg-[#232B35] border border-white/12 rounded-lg text-[#F3F5F7] placeholder:text-[#7E8896] outline-none focus:border-[#F5D428] transition-colors"
                    />
                  </label>
                )}

                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-[#A7B0BA]">Пароль</span>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#8B95A3] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      autoComplete={needsBootstrap ? 'new-password' : 'current-password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={needsBootstrap ? 'Минимум 6 символов' : 'Пароль'}
                      className="w-full pl-10 pr-10 py-2.5 text-sm bg-[#232B35] border border-white/12 rounded-lg text-[#F3F5F7] placeholder:text-[#7E8896] outline-none focus:border-[#F5D428] transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Скрыть пароль' : 'Показать пароль'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#8B95A3] hover:text-[#F3F5F7] transition-colors"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </label>

                {needsBootstrap && (
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-[#A7B0BA]">Повторите пароль</span>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-[#8B95A3] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Повторите пароль"
                        className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-[#232B35] border border-white/12 rounded-lg text-[#F3F5F7] placeholder:text-[#7E8896] outline-none focus:border-[#F5D428] transition-colors"
                      />
                    </div>
                  </label>
                )}
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 text-sm font-bold bg-[#F5D428] hover:bg-[#FFE047] text-[#121417] rounded-lg shadow-[0_6px_24px_rgba(245,212,40,0.28)] disabled:opacity-60 transition-colors"
              >
                {needsBootstrap ? (
                  <>
                    <UserPlus className="w-4 h-4 shrink-0" />
                    {submitting ? 'Создание...' : 'Создать Администратора и войти'}
                  </>
                ) : (
                  <>
                    <KeyRound className="w-4 h-4 shrink-0" />
                    {submitting ? 'Проверка...' : 'Войти в систему'}
                  </>
                )}
              </button>

              <div className="pt-2 border-t border-white/10 text-[11px] text-[#9AA4B0] flex items-center justify-between gap-2">
                <span className="truncate">Оператор работает без входа</span>
                {onClose && (
                  <button
                    type="button"
                    onClick={onClose}
                    className="font-semibold text-[#F5D428] hover:text-[#FFE047] hover:underline whitespace-nowrap shrink-0"
                  >
                    Остаться оператором
                  </button>
                )}
              </div>
            </form>
          </div>

          {/* Clean Station Metadata */}
          <div className="space-y-2 text-xs text-[#A7B0BA]">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="inline-flex items-center gap-1.5 text-[#F3F5F7] font-medium">
                <Zap className="w-3.5 h-3.5 text-[#F5D428] shrink-0" />
                Метан CNG
              </span>
              <span aria-hidden="true" className="text-white/25">
                ·
              </span>
              <span className="inline-flex items-center gap-1.5 text-[#46B958] font-medium">
                <Wifi className="w-3.5 h-3.5 shrink-0" />
                {shelfConnected ? 'Shelf Онлайн' : 'Онлайн'}
              </span>
            </div>
            <div className="inline-flex items-center gap-1.5 text-[#9AA4B0]">
              <MapPin className="w-3.5 h-3.5 text-[#E6C800] shrink-0" />
              Георгиевск, пер. Минераловодский, 6/8
            </div>
          </div>
        </div>

        {/* Bottom Motto */}
        <div className="pt-6 text-xs tracking-wide text-[#7E8896]">
          Эффективность · Контроль · Экологичность
        </div>
      </div>
    </div>
  );
};
