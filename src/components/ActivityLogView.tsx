import React, { useCallback, useEffect, useState } from 'react';
import { Download, RefreshCw, Search } from 'lucide-react';
import {
  ActivityLogEntry,
  ActivityModule,
  ROLE_LABELS_RU,
  UserRole,
  fetchActivityLog,
} from '../lib/authClient';

const MODULE_LABELS: Record<ActivityModule, string> = {
  auth: 'Авторизация',
  equipment: 'Показатели оборудования',
  cards: 'Проверка карт',
  users: 'Пользователи',
  system: 'Система',
};

function formatTimestampRu(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function escapeCsvCell(val: string): string {
  const safe = /^[=+\-@]/.test(val) ? `'${val}` : val;
  if (/[;"\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export const ActivityLogView: React.FC = () => {
  const [entries, setEntries] = useState<ActivityLogEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [scope, setScope] = useState<'all' | 'own'>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [moduleFilter, setModuleFilter] = useState<string>('all');
  const [roleFilter, setRoleFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const loadLog = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchActivityLog({
        module: moduleFilter,
        role: roleFilter,
        search,
        dateFrom,
        dateTo,
        limit: 400,
      });
      setEntries(res.entries);
      setTotal(res.total);
      setScope(res.scope);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить журнал действий.');
    } finally {
      setLoading(false);
    }
  }, [moduleFilter, roleFilter, search, dateFrom, dateTo]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadLog();
    }, 150);
    return () => window.clearTimeout(t);
  }, [loadLog]);

  const handleExportCsv = () => {
    const header = ['Дата и время', 'Пользователь', 'Логин', 'Роль', 'Раздел', 'Событие', 'Детали'];
    const rows = entries.map((e) => [
      formatTimestampRu(e.timestamp),
      e.displayName,
      e.username,
      e.role === 'system' ? 'Система' : ROLE_LABELS_RU[e.role as UserRole] || e.role,
      MODULE_LABELS[e.module] || e.module,
      e.summary,
      (e.details || '').replace(/\n/g, ' | '),
    ]);
    const csv =
      '\uFEFF' +
      [header, ...rows].map((row) => row.map((c) => escapeCsvCell(String(c))).join(';')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `limon-activity-log_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="space-y-4">
      {/* Filters Bar */}
      <section className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div>
            <h2 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
              Журнал действий {scope === 'own' ? '(только ваши события)' : '(все сотрудники)'}
            </h2>
            <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
              Фиксируются входы, правки журнала показателей по полям, синхронизация Shelf, бэкапы, статусы карт и управление ролями
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadLog()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#121417] dark:text-[#F3F5F7] bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md hover:bg-[#ECEFF2] dark:hover:bg-[#2B313A]"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Обновить
            </button>
            <button
              type="button"
              disabled={entries.length === 0}
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#121417] dark:text-[#F3F5F7] bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md hover:bg-[#ECEFF2] dark:hover:bg-[#23282F] disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5 text-[#5B6470] dark:text-[#A7B0BA]" />
              Экспорт CSV
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <div className="relative lg:col-span-2">
            <Search className="w-3.5 h-3.5 text-[#7A8491] dark:text-[#7B8591] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Поиск по ФИО, логину, карте, полю..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7] placeholder:text-[#7A8491] dark:placeholder:text-[#7B8591]"
            />
          </div>

          {scope === 'all' ? (
            <select
              aria-label="Фильтр по разделу"
              value={moduleFilter}
              onChange={(e) => setModuleFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
            >
              <option value="all">Все разделы</option>
              <option value="equipment">Показатели оборудования</option>
              <option value="cards">Проверка карт</option>
              <option value="auth">Авторизация</option>
              <option value="users">Пользователи и роли</option>
            </select>
          ) : (
            <div className="px-2.5 py-1.5 text-xs bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#5B6470] dark:text-[#A7B0BA] flex items-center">
              Показатели оборудования
            </div>
          )}

          {scope === 'all' ? (
            <select
              aria-label="Фильтр по роли"
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md text-[#121417] dark:text-[#F3F5F7]"
            >
              <option value="all">Все роли</option>
              <option value="admin">Админ</option>
              <option value="manager">Начальник</option>
              <option value="operator">Оператор</option>
            </select>
          ) : (
            <div />
          )}

          <div className="flex items-center gap-1.5">
            <input
              type="date"
              aria-label="Дата с"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="w-1/2 px-2 py-1.5 text-xs bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]"
            />
            <input
              type="date"
              aria-label="Дата по"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="w-1/2 px-2 py-1.5 text-xs bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]"
            />
          </div>
        </div>
      </section>

      {error && (
        <div className="bg-[#FEF2F2] dark:bg-[#2A1519] border border-[#DC2626] dark:border-[#F87171]/60 rounded-lg px-4 py-3 text-xs text-[#DC2626] dark:text-[#FCA5A5] font-medium">
          {error}
        </div>
      )}

      {/* Activity Table */}
      <section className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[#D4DAE1] dark:border-[#3A414B] bg-[#ECEFF2]/60 dark:bg-[#23282F] flex items-center justify-between text-xs text-[#5B6470] dark:text-[#A7B0BA]">
          <span>
            Показано <strong className="font-mono text-[#121417] dark:text-[#F3F5F7]">{entries.length}</strong> из{' '}
            <strong className="font-mono text-[#121417] dark:text-[#F3F5F7]">{total}</strong> записей
          </span>
        </div>

        {entries.length === 0 ? (
          <div className="p-10 text-center text-xs text-[#5B6470] dark:text-[#A7B0BA]">
            {loading ? 'Загрузка журнала действий...' : 'Записей по выбранным фильтрам не найдено.'}
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[calc(100vh-290px)] overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-[#ECEFF2] dark:bg-[#23282F] z-10 border-b border-[#D4DAE1] dark:border-[#3A414B] text-[#5B6470] dark:text-[#A7B0BA]">
                <tr>
                  <th className="py-2.5 px-4 font-semibold whitespace-nowrap">Время</th>
                  <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Сотрудник</th>
                  <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Роль</th>
                  <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Раздел</th>
                  <th className="py-2.5 px-4 font-semibold">Действие и детали</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D4DAE1] dark:divide-[#2B313A]">
                {entries.map((entry) => {
                  const roleLabel =
                    entry.role === 'system'
                      ? 'Система'
                      : ROLE_LABELS_RU[entry.role as UserRole] || entry.role;
                  const roleColor =
                    entry.role === 'admin'
                      ? 'text-[#DC2626] dark:text-[#F87171]'
                      : entry.role === 'manager'
                        ? 'text-[#9A7B00] dark:text-[#E6C800]'
                        : entry.role === 'operator'
                          ? 'text-[#2E8B3C] dark:text-[#46B958]'
                          : 'text-[#5B6470] dark:text-[#A7B0BA]';

                  return (
                    <tr key={entry.id} className="hover:bg-[#F4F5F7] dark:hover:bg-[#23282F]/60 align-top">
                      <td className="py-2.5 px-4 font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA] whitespace-nowrap">
                        {formatTimestampRu(entry.timestamp)}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="font-medium text-[#121417] dark:text-[#F3F5F7]">
                          {entry.displayName}
                        </div>
                        <div className="text-[11px] font-mono text-[#7A8491] dark:text-[#7B8591]">
                          {entry.username}
                        </div>
                      </td>
                      <td className={`py-2.5 px-3 font-semibold whitespace-nowrap ${roleColor}`}>
                        {roleLabel}
                      </td>
                      <td className="py-2.5 px-3 text-[#5B6470] dark:text-[#A7B0BA] whitespace-nowrap">
                        {MODULE_LABELS[entry.module] || entry.module}
                      </td>
                      <td className="py-2.5 px-4 text-[#121417] dark:text-[#F3F5F7]">
                        <div className="font-medium">{entry.summary}</div>
                        {entry.details && (
                          <div className="mt-1 text-[11px] font-mono text-[#5B6470] dark:text-[#A7B0BA] whitespace-pre-line">
                            {entry.details}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
