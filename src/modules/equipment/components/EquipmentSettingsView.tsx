import React, { useState } from 'react';
import {
  ArrowRightLeft,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import {
  EquipmentJournalDocument,
  EquipmentSettings,
  PaymentBucketKey,
  ShelfSelectOption,
} from '../types';
import { discoverShelfReportsFromServer } from '../shelfRealization';

interface EquipmentSettingsViewProps {
  doc: EquipmentJournalDocument;
  shelfConfigured: boolean;
  onUpdateSettings: (next: EquipmentSettings) => void;
  onResetToSeed: () => void;
  onClearAllEntries: () => void;
  onSyncShiftsToAuditTimesheet?: () => void;
}

const BUCKET_META: { key: PaymentBucketKey; label: string; hint: string }[] = [
  { key: 'cash', label: 'Наличка м³', hint: 'Ключевые слова через запятую (например: налич, нал)' },
  { key: 'bank', label: 'Банковская м³', hint: 'Например: банк, б/н, карт, эквайр, терминал, сбп' },
  { key: 'fuelCard', label: 'Топливная м³', hint: 'Например: топлив, смарт, тк, талон' },
  { key: 'statement', label: 'Ведомость м³', hint: 'Например: ведомост, договор, безнал, контрагент' },
];

export const EquipmentSettingsView: React.FC<EquipmentSettingsViewProps> = ({
  doc,
  shelfConfigured,
  onUpdateSettings,
  onResetToSeed,
  onClearAllEntries,
  onSyncShiftsToAuditTimesheet,
}) => {
  const { settings } = doc;
  const [newMachinist, setNewMachinist] = useState('');
  const [newFiller, setNewFiller] = useState('');
  const [discoveredReports, setDiscoveredReports] = useState<ShelfSelectOption[]>([]);
  const [isDiscovering, setIsDiscovering] = useState(false);
  const [discoverMsg, setDiscoverMsg] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const handleAddPerson = (role: 'machinists' | 'fillers') => {
    const val = (role === 'machinists' ? newMachinist : newFiller).trim();
    if (!val) return;
    if (settings[role].includes(val)) return;
    onUpdateSettings({
      ...settings,
      [role]: [...settings[role], val].sort((a, b) => a.localeCompare(b, 'ru')),
    });
    if (role === 'machinists') setNewMachinist('');
    else setNewFiller('');
  };

  const handleRemovePerson = (role: 'machinists' | 'fillers', name: string) => {
    onUpdateSettings({
      ...settings,
      [role]: settings[role].filter((p) => p !== name),
    });
  };

  const handleDiscoverShelf = async () => {
    setIsDiscovering(true);
    setDiscoverMsg(null);
    try {
      const info = await discoverShelfReportsFromServer();
      setDiscoveredReports(info.reports);
      setDiscoverMsg(
        info.reports.length > 0
          ? `Найдено ${info.reports.length} отчётов на сервере Shelf. Выберите нужный в списке выше.`
          : 'Список отчётов пуст — проверьте доступ к странице /report в Shelf.'
      );
    } catch (err) {
      setDiscoverMsg(err instanceof Error ? err.message : 'Ошибка запроса к Shelf.');
    } finally {
      setIsDiscovering(false);
    }
  };

  return (
    <div className="space-y-4 max-w-5xl">
      {/* Formula & Service Sheet Parameters (mirroring лист «Служебный») */}
      <section className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-[#0F172A]">
            Служебные коэффициенты и формулы (аналог листа «Служебный»)
          </h2>
          <p className="text-xs text-[#64748B]">
            Изменение коэффициентов мгновенно пересчитывает весь журнал без потери введённых показаний
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <label className="space-y-1 text-xs">
            <span className="font-medium text-[#334155]">
              Коэффициент эл.счётчика (D2)
            </span>
            <input
              type="number"
              step="1"
              min="1"
              value={settings.elecMultiplier}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v > 0) {
                  onUpdateSettings({ ...settings, elecMultiplier: v });
                }
              }}
              className="w-full px-3 py-1.5 bg-[#F8FAFC] border border-[#CBD5E1] rounded-md font-mono tabular-nums text-xs"
            />
            <span className="text-[11px] text-[#64748B] block">По умолчанию: 200</span>
          </label>

          <label className="space-y-1 text-xs">
            <span className="font-medium text-[#334155]">
              Порог светофора расбаланса, м³
            </span>
            <input
              type="number"
              step="10"
              value={settings.imbalanceGreenMaxM3}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v)) {
                  onUpdateSettings({ ...settings, imbalanceGreenMaxM3: v });
                }
              }}
              className="w-full px-3 py-1.5 bg-[#F8FAFC] border border-[#CBD5E1] rounded-md font-mono tabular-nums text-xs"
            />
            <span className="text-[11px] text-[#64748B] block">
              Зелёный при значении ≤ {settings.imbalanceGreenMaxM3} м³
            </span>
          </label>

          <label className="space-y-1 text-xs">
            <span className="font-medium text-[#334155]">
              Колонка N в строке «сутки»
            </span>
            <select
              value={settings.dailyColNMode}
              onChange={(e) =>
                onUpdateSettings({
                  ...settings,
                  dailyColNMode: e.target.value as EquipmentSettings['dailyColNMode'],
                })
              }
              className="w-full px-2.5 py-1.5 bg-[#F8FAFC] border border-[#CBD5E1] rounded-md text-xs"
            >
              <option value="excel_exact">Как в Excel (K_сутки + N_пред)</option>
              <option value="daily_sum">Чистая сумма за сутки (день + ночь)</option>
            </select>
            <span className="text-[11px] text-[#64748B] block">
              Режим 1-в-1 повторяет ваш файл Excel
            </span>
          </label>
        </div>
      </section>

      {/* Shelf Realization Integration Config */}
      <section className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#0F172A]">
              Интеграция реализации с Shelf GasStation
            </h2>
            <p className="text-xs text-[#64748B]">
              Настройка отчёта реализации и правил распределения видов оплаты по 4 столбцам журнала
            </p>
          </div>
          <button
            type="button"
            disabled={!shelfConfigured || isDiscovering}
            onClick={() => void handleDiscoverShelf()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-[#F8FAFC] border border-[#CBD5E1] rounded-md hover:bg-[#F1F5F9] disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isDiscovering ? 'animate-spin' : ''}`} />
            Определить отчёты Shelf
          </button>
        </div>

        {discoverMsg && (
          <div className="text-xs text-[#334155] bg-[#F8FAFC] border border-[#E2E8F0] rounded-md px-3 py-2">
            {discoverMsg}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <label className="space-y-1 text-xs sm:col-span-1">
            <span className="font-medium text-[#334155]">Код отчёта реализации</span>
            {discoveredReports.length > 0 ? (
              <select
                value={settings.shelfConfig.reportCode}
                onChange={(e) => {
                  const opt = discoveredReports.find((r) => r.value === e.target.value);
                  onUpdateSettings({
                    ...settings,
                    shelfConfig: {
                      ...settings.shelfConfig,
                      reportCode: e.target.value,
                      reportLabel: opt?.label || e.target.value,
                    },
                  });
                }}
                className="w-full px-2.5 py-1.5 bg-[#F8FAFC] border border-[#CBD5E1] rounded-md text-xs"
              >
                {discoveredReports.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label} ({r.value})
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                value={settings.shelfConfig.reportCode}
                onChange={(e) =>
                  onUpdateSettings({
                    ...settings,
                    shelfConfig: {
                      ...settings.shelfConfig,
                      reportCode: e.target.value,
                    },
                  })
                }
                className="w-full px-3 py-1.5 bg-[#F8FAFC] border border-[#CBD5E1] rounded-md font-mono text-xs"
              />
            )}
          </label>

          <label className="space-y-1 text-xs">
            <span className="font-medium text-[#334155]">Начало дневной смены</span>
            <input
              type="time"
              value={settings.shelfConfig.dayStartTime}
              onChange={(e) =>
                onUpdateSettings({
                  ...settings,
                  shelfConfig: { ...settings.shelfConfig, dayStartTime: e.target.value },
                })
              }
              className="w-full px-3 py-1.5 bg-[#F8FAFC] border border-[#CBD5E1] rounded-md font-mono text-xs"
            />
          </label>

          <label className="space-y-1 text-xs">
            <span className="font-medium text-[#334155]">Начало ночной смены</span>
            <input
              type="time"
              value={settings.shelfConfig.nightStartTime}
              onChange={(e) =>
                onUpdateSettings({
                  ...settings,
                  shelfConfig: { ...settings.shelfConfig, nightStartTime: e.target.value },
                })
              }
              className="w-full px-3 py-1.5 bg-[#F8FAFC] border border-[#CBD5E1] rounded-md font-mono text-xs"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          {BUCKET_META.map((b) => (
            <label key={b.key} className="space-y-1 text-xs">
              <span className="font-medium text-[#334155]">{b.label}</span>
              <input
                type="text"
                value={settings.shelfConfig.paymentMapping[b.key].join(', ')}
                onChange={(e) => {
                  const parts = e.target.value
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean);
                  onUpdateSettings({
                    ...settings,
                    shelfConfig: {
                      ...settings.shelfConfig,
                      paymentMapping: {
                        ...settings.shelfConfig.paymentMapping,
                        [b.key]: parts,
                      },
                    },
                  });
                }}
                className="w-full px-3 py-1.5 bg-[#F8FAFC] border border-[#CBD5E1] rounded-md text-xs"
              />
              <span className="text-[11px] text-[#64748B] block">{b.hint}</span>
            </label>
          ))}
        </div>
      </section>

      {/* Personnel Directories */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3">
          <h3 className="text-xs font-semibold text-[#0F172A]">Справочник машинистов</h3>
          <div className="flex gap-2">
            <input
              type="text"
              value={newMachinist}
              onChange={(e) => setNewMachinist(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleAddPerson('machinists')}
              placeholder="Фамилия И.О."
              className="flex-1 px-3 py-1.5 text-xs bg-[#F8FAFC] border border-[#CBD5E1] rounded-md"
            />
            <button
              type="button"
              onClick={() => handleAddPerson('machinists')}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B]"
            >
              <Plus className="w-3.5 h-3.5" />
              Добавить
            </button>
          </div>
          <div className="divide-y divide-[#F1F5F9] border border-[#E2E8F0] rounded-md">
            {settings.machinists.map((name) => (
              <div key={name} className="px-3 py-1.5 flex items-center justify-between text-xs">
                <span className="text-[#0F172A]">{name}</span>
                <button
                  type="button"
                  onClick={() => handleRemovePerson('machinists', name)}
                  className="text-[#94A3B8] hover:text-[#DC2626] p-0.5"
                  aria-label={`Удалить ${name}`}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3">
          <h3 className="text-xs font-semibold text-[#0F172A]">Справочник наполнителей</h3>
          <div className="flex gap-2">
            <input
              type="text"
              value={newFiller}
              onChange={(e) => setNewFiller(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleAddPerson('fillers')}
              placeholder="Фамилия И.О."
              className="flex-1 px-3 py-1.5 text-xs bg-[#F8FAFC] border border-[#CBD5E1] rounded-md"
            />
            <button
              type="button"
              onClick={() => handleAddPerson('fillers')}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B]"
            >
              <Plus className="w-3.5 h-3.5" />
              Добавить
            </button>
          </div>
          <div className="divide-y divide-[#F1F5F9] border border-[#E2E8F0] rounded-md">
            {settings.fillers.map((name) => (
              <div key={name} className="px-3 py-1.5 flex items-center justify-between text-xs">
                <span className="text-[#0F172A]">{name}</span>
                <button
                  type="button"
                  onClick={() => handleRemovePerson('fillers', name)}
                  className="text-[#94A3B8] hover:text-[#DC2626] p-0.5"
                  aria-label={`Удалить ${name}`}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Cross-Module Link & Maintenance */}
      <section className="bg-white border border-[#E2E8F0] rounded-lg p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h3 className="text-xs font-semibold text-[#0F172A]">
            Обслуживание журнала и связь с модулем «Контроль карт»
          </h3>
          <p className="text-[11px] text-[#64748B]">
            Текущих смен в журнале: <strong className="font-mono">{doc.entries.length}</strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onSyncShiftsToAuditTimesheet && (
            <button
              type="button"
              onClick={onSyncShiftsToAuditTimesheet}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0F172A] bg-[#FEF9C3] border border-[#CA8A04]/40 rounded-md hover:bg-[#FEF08A]"
            >
              <ArrowRightLeft className="w-3.5 h-3.5 text-[#A16207]" />
              Передать смены в табель карт
            </button>
          )}

          <button
            type="button"
            onClick={onResetToSeed}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#475569] bg-[#F8FAFC] border border-[#CBD5E1] rounded-md hover:bg-[#F1F5F9]"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Восстановить эталон 27.10–03.11
          </button>

          {!confirmClear ? (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#DC2626] bg-white border border-[#FCA5A5] rounded-md hover:bg-[#FEF2F2]"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Очистить журнал
            </button>
          ) : (
            <div className="inline-flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setConfirmClear(false);
                  onClearAllEntries();
                }}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-[#DC2626] rounded-md hover:bg-[#B91C1C]"
              >
                Подтвердить очистку
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="px-2.5 py-1.5 text-xs text-[#475569] bg-[#F8FAFC] border border-[#CBD5E1] rounded-md"
              >
                Отмена
              </button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
