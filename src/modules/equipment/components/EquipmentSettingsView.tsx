import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Archive,
  Database,
  Download,
  History,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import {
  EquipmentBackupItem,
  EquipmentJournalDocument,
  EquipmentSettings,
  PaymentBucketKey,
  ShelfSelectOption,
} from '../types';
import { discoverShelfReportsFromServer } from '../shelfRealization';
import {
  createFullStationSnapshotOnServer,
  createManualEquipmentBackup,
  deleteEquipmentBackup,
  downloadEquipmentBackup,
  downloadStationSnapshot,
  fetchEquipmentBackups,
  fetchStationSnapshots,
  restoreEquipmentBackup,
  StationSnapshotMeta,
} from '../storageClient';
import { DEFAULT_MAINTENANCE_CONFIG } from '../maintenanceEngine';
import { UserRole } from '../../../lib/authClient';
import { EquipmentImportMode } from '../excelAdapter';

interface EquipmentSettingsViewProps {
  doc: EquipmentJournalDocument;
  shelfConfigured: boolean;
  userRole: UserRole;
  onUpdateSettings: (next: EquipmentSettings) => void;
  onRestoreBackupDoc: (restored: EquipmentJournalDocument, fileName: string) => void;
  onImportExcelFile: (file: File, mode: EquipmentImportMode) => void;
  onClearAllEntries: () => void;
}

const BUCKET_META: { key: PaymentBucketKey; label: string; hint: string }[] = [
  { key: 'cash', label: 'Наличка м³', hint: 'В Shelf: «наличные» (ключевые слова через запятую)' },
  { key: 'bank', label: 'Банковская м³', hint: 'В Shelf: «б/н карта», «б/н СБП» (не ставьте общее «б/н»)' },
  { key: 'fuelCard', label: 'Топливная м³', hint: 'В Shelf: «б/н топ.карта», «б/н талон»' },
  { key: 'statement', label: 'Ведомость м³', hint: 'В Shelf: «б/н ведомость»' },
];

const REASON_LABELS: Record<EquipmentBackupItem['reason'], string> = {
  auto: 'Автобэкап',
  manual: 'Ручной',
  'pre-restore': 'Перед откатом',
  'pre-import': 'Перед импортом',
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} МБ`;
}

function formatBackupDate(iso: string): string {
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

export const EquipmentSettingsView: React.FC<EquipmentSettingsViewProps> = ({
  doc,
  shelfConfigured,
  userRole,
  onUpdateSettings,
  onRestoreBackupDoc,
  onImportExcelFile,
  onClearAllEntries,
}) => {
  const { settings } = doc;
  const canManage = userRole === 'admin' || userRole === 'manager';
  const isAdmin = userRole === 'admin';
  const [newMachinist, setNewMachinist] = useState('');
  const [newFiller, setNewFiller] = useState('');
  const [personNotice, setPersonNotice] = useState<{
    role: 'machinists' | 'fillers';
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [discoveredReports, setDiscoveredReports] = useState<ShelfSelectOption[]>([]);
  const [isDiscovering, setIsDiscovering] = useState(false);
  const [discoverMsg, setDiscoverMsg] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [importMode, setImportMode] = useState<EquipmentImportMode>('merge');

  // Backups management state
  const [backups, setBackups] = useState<EquipmentBackupItem[]>([]);
  const [currentSizeBytes, setCurrentSizeBytes] = useState<number>(0);
  const [externalBackupConfigured, setExternalBackupConfigured] = useState(false);
  const [externalBackupAvailable, setExternalBackupAvailable] = useState(false);
  const [isLoadingBackups, setIsLoadingBackups] = useState(false);
  const [isCreatingBackup, setIsCreatingBackup] = useState(false);
  const [restoringFile, setRestoringFile] = useState<string | null>(null);
  const [confirmRestoreFile, setConfirmRestoreFile] = useState<string | null>(null);
  const [backupNotice, setBackupNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [stationSnapshots, setStationSnapshots] = useState<StationSnapshotMeta[]>([]);
  const [isCreatingStationSnapshot, setIsCreatingStationSnapshot] = useState(false);
  const [stationBackupNotice, setStationBackupNotice] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const excelInputRef = useRef<HTMLInputElement>(null);

  const loadBackups = useCallback(async () => {
    setIsLoadingBackups(true);
    try {
      const [res, snapList] = await Promise.all([
        fetchEquipmentBackups(),
        fetchStationSnapshots().catch(() => [] as StationSnapshotMeta[]),
      ]);
      setBackups(res.backups);
      setCurrentSizeBytes(res.currentSizeBytes);
      setExternalBackupConfigured(res.externalBackupConfigured);
      setExternalBackupAvailable(res.externalBackupAvailable);
      setStationSnapshots(snapList);
    } catch (err) {
      setBackupNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Не удалось загрузить список бэкапов.',
      });
    } finally {
      setIsLoadingBackups(false);
    }
  }, []);

  useEffect(() => {
    if (canManage) {
      void loadBackups();
    }
  }, [canManage, loadBackups]);

  const handleCreateStationSnapshot = async () => {
    setIsCreatingStationSnapshot(true);
    setStationBackupNotice(null);
    try {
      const res = await createFullStationSnapshotOnServer();
      setStationSnapshots(res.snapshots);
      setStationBackupNotice({
        type: 'ok',
        text: `Создан полный снимок всей станции ${res.snapshot.fileName} (${formatBytes(res.snapshot.sizeBytes)}).`,
      });
    } catch (err) {
      setStationBackupNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Не удалось создать полный снимок станции.',
      });
    } finally {
      setIsCreatingStationSnapshot(false);
    }
  };

  const handleCreateManualBackup = async () => {
    setIsCreatingBackup(true);
    setBackupNotice(null);
    try {
      const created = await createManualEquipmentBackup(doc);
      setBackupNotice({
        type: 'ok',
        text: `Создана резервная копия ${created.fileName} (${formatBytes(created.sizeBytes)}).`,
      });
      await loadBackups();
    } catch (err) {
      setBackupNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Ошибка создания резервной копии.',
      });
    } finally {
      setIsCreatingBackup(false);
    }
  };

  const handleConfirmRestore = async (fileName: string) => {
    setRestoringFile(fileName);
    setBackupNotice(null);
    try {
      const restored = await restoreEquipmentBackup(fileName);
      setConfirmRestoreFile(null);
      onRestoreBackupDoc(restored, fileName);
      setBackupNotice({
        type: 'ok',
        text: `Журнал восстановлен из копии ${fileName}. Текущая версия перед откатом сохранена автоматически.`,
      });
      await loadBackups();
    } catch (err) {
      setBackupNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Ошибка восстановления резервной копии.',
      });
    } finally {
      setRestoringFile(null);
    }
  };

  const handleDeleteBackup = async (fileName: string) => {
    setBackupNotice(null);
    try {
      await deleteEquipmentBackup(fileName);
      setBackups((prev) => prev.filter((b) => b.fileName !== fileName));
      setBackupNotice({ type: 'ok', text: `Резервная копия ${fileName} удалена.` });
    } catch (err) {
      setBackupNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Не удалось удалить копию.',
      });
    }
  };

  const normalizeName = (s: string) => s.trim().replace(/\s+/g, ' ');
  const nameKey = (s: string) => normalizeName(s).toLowerCase();

  const handleAddPerson = (role: 'machinists' | 'fillers') => {
    const val = normalizeName(role === 'machinists' ? newMachinist : newFiller);
    if (!val) return;
    const key = nameKey(val);
    const active = settings[role];
    const dismissedKey: 'dismissedMachinists' | 'dismissedFillers' =
      role === 'machinists' ? 'dismissedMachinists' : 'dismissedFillers';
    const dismissed = settings[dismissedKey] || [];

    if (active.some((p) => nameKey(p) === key)) {
      setPersonNotice({ role, type: 'err', text: `«${val}» уже есть в действующем штате.` });
      return;
    }

    const wasDismissed = dismissed.some((p) => nameKey(p) === key);
    onUpdateSettings({
      ...settings,
      [role]: [...active, val].sort((a, b) => a.localeCompare(b, 'ru')),
      [dismissedKey]: dismissed.filter((p) => nameKey(p) !== key),
    });
    if (role === 'machinists') setNewMachinist('');
    else setNewFiller('');
    setPersonNotice({
      role,
      type: 'ok',
      text: wasDismissed
        ? `Сотрудник «${val}» восстановлен в штат и снова доступен при выборе.`
        : `Сотрудник «${val}» принят и добавлен в список выбора.`,
    });
  };

  const handleDismissPerson = (role: 'machinists' | 'fillers', name: string) => {
    const key = nameKey(name);
    const dismissedKey: 'dismissedMachinists' | 'dismissedFillers' =
      role === 'machinists' ? 'dismissedMachinists' : 'dismissedFillers';
    const dismissed = settings[dismissedKey] || [];
    const nextDismissed = dismissed.some((p) => nameKey(p) === key)
      ? dismissed
      : [...dismissed, name].sort((a, b) => a.localeCompare(b, 'ru'));

    onUpdateSettings({
      ...settings,
      [role]: settings[role].filter((p) => nameKey(p) !== key),
      [dismissedKey]: nextDismissed,
    });
    setPersonNotice({
      role,
      type: 'ok',
      text: `«${name}» перенесён в архив уволенных. Прошлые смены сохранены, в новых списках не отображается.`,
    });
  };

  const handleRestorePerson = (role: 'machinists' | 'fillers', name: string) => {
    const key = nameKey(name);
    const dismissedKey: 'dismissedMachinists' | 'dismissedFillers' =
      role === 'machinists' ? 'dismissedMachinists' : 'dismissedFillers';
    const dismissed = settings[dismissedKey] || [];
    const active = settings[role];
    const nextActive = active.some((p) => nameKey(p) === key)
      ? active
      : [...active, name].sort((a, b) => a.localeCompare(b, 'ru'));

    onUpdateSettings({
      ...settings,
      [role]: nextActive,
      [dismissedKey]: dismissed.filter((p) => nameKey(p) !== key),
    });
    setPersonNotice({
      role,
      type: 'ok',
      text: `«${name}» восстановлен в действующий штат.`,
    });
  };

  const handlePurgeDismissed = (role: 'machinists' | 'fillers', name: string) => {
    const key = nameKey(name);
    const dismissedKey: 'dismissedMachinists' | 'dismissedFillers' =
      role === 'machinists' ? 'dismissedMachinists' : 'dismissedFillers';
    const dismissed = settings[dismissedKey] || [];
    onUpdateSettings({
      ...settings,
      [dismissedKey]: dismissed.filter((p) => nameKey(p) !== key),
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

  if (!canManage) {
    return (
      <div className="space-y-4 max-w-4xl">
        <div className="bg-[#FDF8D6] dark:bg-[#2E2B14] border border-[#E6C800]/60 dark:border-[#E6C800]/40 rounded-lg p-5 text-xs text-[#121417] dark:text-[#F3F5F7] space-y-1.5">
          <p className="font-semibold">Режим только чтения (роль «Оператор»)</p>
          <p className="text-[#5B6470] dark:text-[#A7B0BA]">
            Изменение служебных коэффициентов, управление резервными копиями, импорт Excel и очистка журнала доступны только ролям «Начальник» и «Админ».
          </p>
        </div>

        <section className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-5 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
          <div>
            <span className="text-[#5B6470] dark:text-[#A7B0BA] block">Коэффициент эл.счётчика (D2)</span>
            <span className="font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7] text-sm">
              ×{settings.elecMultiplier}
            </span>
          </div>
          <div>
            <span className="text-[#5B6470] dark:text-[#A7B0BA] block">Порог расбаланса</span>
            <span className="font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7] text-sm">
              ≤ {settings.imbalanceGreenMaxM3} м³
            </span>
          </div>
          <div>
            <span className="text-[#5B6470] dark:text-[#A7B0BA] block">Смен в журнале</span>
            <span className="font-mono tabular-nums font-semibold text-[#121417] dark:text-[#F3F5F7] text-sm">
              {doc.entries.length}
            </span>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-4 max-w-5xl">
      <input
        ref={excelInputRef}
        type="file"
        accept=".xlsm,.xlsx,.xls,.csv,.json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onImportExcelFile(f, importMode);
          e.target.value = '';
        }}
      />

      {/* Formula & Service Sheet Parameters (mirroring лист «Служебный») */}
      <section className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-5 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
            Служебные коэффициенты и формулы (аналог листа «Служебный»)
          </h2>
          <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
            Изменение коэффициентов мгновенно пересчитывает весь журнал без потери введённых показаний
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <label className="space-y-1 text-xs">
            <span className="font-medium text-[#5B6470] dark:text-[#A7B0BA]">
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
              className="w-full px-3 py-1.5 bg-[#F4F5F7] dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md font-mono tabular-nums text-xs"
            />
            <span className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] block">По умолчанию: 200</span>
          </label>

          <label className="space-y-1 text-xs">
            <span className="font-medium text-[#5B6470] dark:text-[#A7B0BA]">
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
              className="w-full px-3 py-1.5 bg-[#F4F5F7] dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md font-mono tabular-nums text-xs"
            />
            <span className="text-[11px] text-[#2E8B3C] dark:text-[#46B958] block">
              Зелёный при значении ≤ {settings.imbalanceGreenMaxM3} м³
            </span>
          </label>

          <label className="space-y-1 text-xs">
            <span className="font-medium text-[#5B6470] dark:text-[#A7B0BA]">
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
              className="w-full px-2.5 py-1.5 bg-[#F4F5F7] dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md text-xs"
            >
              <option value="excel_exact">Как в Excel (K_сутки + N_пред)</option>
              <option value="daily_sum">Чистая сумма за сутки (день + ночь)</option>
            </select>
            <span className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] block">
              Режим 1-в-1 повторяет ваш файл Excel
            </span>
          </label>
        </div>
      </section>

      {/* Automatic JSON Backups & Recovery Management */}
      <section className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7] inline-flex items-center gap-2">
              <Archive className="w-4 h-4 text-[#5B6470] dark:text-[#A7B0BA]" />
              Резервные копии журнала (автобэкапы JSON)
            </h2>
            <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA] mt-0.5">
              Журнал хранится на сервере в <span className="font-mono">data/equipment-journal.json</span>{' '}
              ({currentSizeBytes > 0 ? formatBytes(currentSizeBytes) : 'ещё не записан'}, лимит 20 МБ).
              Копии складываются в <span className="font-mono">data/equipment-backups/</span>.{' '}
              {externalBackupConfigured ? (
                <span
                  className={
                    externalBackupAvailable
                      ? 'text-[#2E8B3C] dark:text-[#46B958] font-medium'
                      : 'text-[#DC2626] dark:text-[#F87171] font-medium'
                  }
                >
                  · Внешнее зеркало (EXTERNAL_BACKUP_DIR):{' '}
                  {externalBackupAvailable ? 'подключено' : 'папка недоступна'}
                </span>
              ) : (
                <span>· Для копии на облако/флешку задайте EXTERNAL_BACKUP_DIR в .env</span>
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isLoadingBackups}
              onClick={() => void loadBackups()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#121417] dark:text-[#F3F5F7] bg-[#F4F5F7] dark:bg-[#23282F] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md hover:bg-[#ECEFF2] dark:hover:bg-[#2B313A] disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingBackups ? 'animate-spin' : ''}`} />
              Обновить
            </button>
            <button
              type="button"
              disabled={isCreatingBackup}
              onClick={() => void handleCreateManualBackup()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#E6C800] text-[#121417] hover:bg-[#F2D829] rounded-md disabled:opacity-50 whitespace-nowrap"
            >
              <History className="w-3.5 h-3.5" />
              {isCreatingBackup ? 'Создание...' : 'Создать бэкап сейчас'}
            </button>
          </div>
        </div>

        {/* Auto-backup settings */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-3.5">
          <label className="flex items-center gap-2.5 text-xs cursor-pointer select-none">
            <input
              type="checkbox"
              checked={settings.backupConfig.enabled}
              onChange={(e) =>
                onUpdateSettings({
                  ...settings,
                  backupConfig: {
                    ...settings.backupConfig,
                    enabled: e.target.checked,
                  },
                })
              }
              className="w-4 h-4 rounded border-[#BFC7D1] dark:border-[#3A414B] accent-[#2E8B3C] dark:accent-[#E6C800]"
            />
            <span>
              <span className="font-semibold text-[#121417] dark:text-[#F3F5F7] block">Автобэкап при сохранении</span>
              <span className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
                Создавать копию перед перезаписью
              </span>
            </span>
          </label>

          <label className="space-y-1 text-xs">
            <span className="font-medium text-[#5B6470] dark:text-[#A7B0BA]">Частота автобэкапа</span>
            <select
              value={settings.backupConfig.minIntervalMinutes}
              disabled={!settings.backupConfig.enabled}
              onChange={(e) =>
                onUpdateSettings({
                  ...settings,
                  backupConfig: {
                    ...settings.backupConfig,
                    minIntervalMinutes: Number(e.target.value),
                  },
                })
              }
              className="w-full px-2.5 py-1.5 bg-white dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md text-xs disabled:opacity-50"
            >
              <option value={0}>При каждом сохранении</option>
              <option value={15}>Не чаще 1 раза в 15 минут</option>
              <option value={30}>Не чаще 1 раза в 30 минут</option>
              <option value={60}>Не чаще 1 раза в час</option>
              <option value={1440}>Не чаще 1 раза в сутки</option>
            </select>
          </label>

          <label className="space-y-1 text-xs">
            <span className="font-medium text-[#5B6470] dark:text-[#A7B0BA]">Хранить последних копий</span>
            <select
              value={settings.backupConfig.maxBackups}
              onChange={(e) =>
                onUpdateSettings({
                  ...settings,
                  backupConfig: {
                    ...settings.backupConfig,
                    maxBackups: Number(e.target.value),
                  },
                })
              }
              className="w-full px-2.5 py-1.5 bg-white dark:bg-[#1B1F24] text-[#121417] dark:text-[#F3F5F7] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md text-xs font-mono tabular-nums"
            >
              <option value={10}>10 копий</option>
              <option value={20}>20 копий</option>
              <option value={30}>30 копий</option>
              <option value={50}>50 копий</option>
              <option value={100}>100 копий</option>
            </select>
          </label>
        </div>

        {backupNotice && (
          <div
            className={`text-xs rounded-md px-3 py-2 border ${
              backupNotice.type === 'err'
                ? 'bg-[#FEF2F2] dark:bg-[#2A1519] border-[#DC2626]/60 dark:border-[#F87171]/50 text-[#DC2626] dark:text-[#FCA5A5]'
                : 'bg-[#EDF7EF] dark:bg-[#16291A] border-[#2E8B3C]/60 dark:border-[#46B958]/50 text-[#2E8B3C] dark:text-[#46B958]'
            }`}
          >
            {backupNotice.text}
          </div>
        )}

        {/* Backups Table */}
        {backups.length === 0 ? (
          <div className="border border-dashed border-[#BFC7D1] dark:border-[#3A414B] rounded-lg p-5 text-center text-xs text-[#5B6470] dark:text-[#A7B0BA]">
            Резервных копий пока нет. Они появятся автоматически при изменении журнала или по кнопке «Создать бэкап сейчас».
          </div>
        ) : (
          <div className="border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg overflow-x-auto max-h-64 overflow-y-auto">
            <table className="w-full text-xs border-collapse">
              <thead className="sticky top-0 bg-[#ECEFF2] dark:bg-[#23282F] border-b border-[#D4DAE1] dark:border-[#3A414B] text-[#5B6470] dark:text-[#A7B0BA]">
                <tr>
                  <th className="px-3 py-2 text-left font-semibold">Дата и время</th>
                  <th className="px-3 py-2 text-left font-semibold">Тип</th>
                  <th className="px-3 py-2 text-right font-semibold">Смен</th>
                  <th className="px-3 py-2 text-right font-semibold">Размер</th>
                  <th className="px-3 py-2 text-right font-semibold">Действия</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D4DAE1] dark:divide-[#2B313A]">
                {backups.map((b) => {
                  const isConfirming = confirmRestoreFile === b.fileName;
                  const isRestoring = restoringFile === b.fileName;
                  return (
                    <tr key={b.fileName} className="hover:bg-[#F4F5F7] dark:hover:bg-[#23282F]">
                      <td className="px-3 py-2 font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] whitespace-nowrap">
                        {formatBackupDate(b.createdAt)}
                      </td>
                      <td className="px-3 py-2 text-[#5B6470] dark:text-[#A7B0BA] whitespace-nowrap">
                        {REASON_LABELS[b.reason] || b.reason}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
                        {b.shiftCount !== null ? b.shiftCount : '—'}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA] whitespace-nowrap">
                        {formatBytes(b.sizeBytes)}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              void downloadEquipmentBackup(b.fileName).catch((err) =>
                                setBackupNotice({
                                  type: 'err',
                                  text:
                                    err instanceof Error
                                      ? err.message
                                      : 'Не удалось скачать резервную копию.',
                                })
                              )
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#121417] dark:text-[#F3F5F7] bg-white dark:bg-[#1B1F24] border border-[#BFC7D1] dark:border-[#3A414B] rounded hover:bg-[#ECEFF2] dark:hover:bg-[#2B313A]"
                            title="Скачать JSON-копию на ПК"
                          >
                            <Download className="w-3 h-3" />
                            JSON
                          </button>

                          {isConfirming ? (
                            <>
                              <button
                                type="button"
                                disabled={isRestoring}
                                onClick={() => void handleConfirmRestore(b.fileName)}
                                className="px-2 py-1 text-[11px] font-semibold bg-[#E6C800] text-[#121417] rounded hover:bg-[#F2D829] disabled:opacity-50"
                              >
                                {isRestoring ? 'Откат...' : 'Подтвердить'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmRestoreFile(null)}
                                className="px-2 py-1 text-[11px] text-[#5B6470] dark:text-[#A7B0BA] bg-white dark:bg-[#1B1F24] border border-[#BFC7D1] dark:border-[#3A414B] rounded"
                              >
                                Отмена
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmRestoreFile(b.fileName)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#121417] dark:text-[#E6C800] bg-[#FDF8D6] dark:bg-[#2E2B14] border border-[#E6C800]/60 dark:border-[#E6C800]/40 rounded hover:bg-[#E6C800] hover:text-[#121417] transition-colors"
                            >
                              <RotateCcw className="w-3 h-3" />
                              Восстановить
                            </button>
                          )}

                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteBackup(b.fileName)}
                              className="p-1 text-[#7A8491] dark:text-[#7B8591] hover:text-[#DC2626] dark:hover:text-[#F87171] rounded"
                              title="Удалить копию"
                              aria-label={`Удалить копию ${b.fileName}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Unified Full-Station Backup (Equipment + Schedule + Cashier + Cards) */}
      <section className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-[#2E8B3C] dark:text-[#46B958]" />
              <h2 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
                Полный снимок всей станции (единый архив)
              </h2>
            </div>
            <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
              Сохраняет одним JSON-файлом сразу 4 модуля: Журнал оборудования, График смен, Кассу и Контроль карт. Пароли пользователей не выгружаются.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isCreatingStationSnapshot}
              onClick={() => void handleCreateStationSnapshot()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#E6C800] text-[#121417] hover:bg-[#F2D829] rounded-md disabled:opacity-50 whitespace-nowrap"
            >
              <Archive className="w-3.5 h-3.5" />
              {isCreatingStationSnapshot ? 'Сохранение...' : 'Создать снимок на сервере'}
            </button>
            <button
              type="button"
              onClick={() =>
                void downloadStationSnapshot().catch((err) =>
                  setStationBackupNotice({
                    type: 'err',
                    text: err instanceof Error ? err.message : 'Ошибка скачивания снимка.',
                  })
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#121417] dark:text-[#F3F5F7] bg-[#F4F5F7] dark:bg-[#23282F] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md hover:bg-[#ECEFF2] dark:hover:bg-[#2C323B] whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Скачать полный JSON сейчас
            </button>
          </div>
        </div>

        {stationBackupNotice && (
          <div
            className={`text-xs rounded-md px-3 py-2 border ${
              stationBackupNotice.type === 'err'
                ? 'bg-[#FEF2F2] dark:bg-[#2A1519] border-[#DC2626]/60 text-[#DC2626] dark:text-[#FCA5A5]'
                : 'bg-[#EDF7EF] dark:bg-[#16291A] border-[#2E8B3C]/60 text-[#2E8B3C] dark:text-[#46B958]'
            }`}
          >
            {stationBackupNotice.text}
          </div>
        )}

        {stationSnapshots.length > 0 && (
          <div className="border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg overflow-x-auto max-h-48 overflow-y-auto">
            <table className="w-full text-xs border-collapse">
              <thead className="sticky top-0 bg-[#ECEFF2] dark:bg-[#23282F] border-b border-[#D4DAE1] dark:border-[#3A414B] text-[#5B6470] dark:text-[#A7B0BA]">
                <tr>
                  <th className="px-3 py-2 text-left font-semibold">Дата снимка</th>
                  <th className="px-3 py-2 text-left font-semibold">Файл</th>
                  <th className="px-3 py-2 text-right font-semibold">Размер</th>
                  <th className="px-3 py-2 text-right font-semibold">Скачать</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D4DAE1] dark:divide-[#2B313A]">
                {stationSnapshots.map((snap) => (
                  <tr key={snap.fileName} className="hover:bg-[#F4F5F7] dark:hover:bg-[#23282F]">
                    <td className="px-3 py-2 font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7] whitespace-nowrap">
                      {formatBackupDate(snap.createdAt)}
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] text-[#5B6470] dark:text-[#A7B0BA] truncate max-w-[260px]">
                      {snap.fileName}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA] whitespace-nowrap">
                      {formatBytes(snap.sizeBytes)}
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() =>
                          void downloadStationSnapshot(snap.fileName).catch((err) =>
                            setStationBackupNotice({
                              type: 'err',
                              text: err instanceof Error ? err.message : 'Не удалось скачать снимок.',
                            })
                          )
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#121417] dark:text-[#F3F5F7] bg-white dark:bg-[#1B1F24] border border-[#BFC7D1] dark:border-[#3A414B] rounded hover:bg-[#ECEFF2] dark:hover:bg-[#2B313A]"
                      >
                        <Download className="w-3 h-3" />
                        JSON
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Compressor Scheduled Maintenance (ТО) Settings */}
      {(() => {
        const mc = { ...DEFAULT_MAINTENANCE_CONFIG, ...(settings.maintenanceConfig || {}) };
        const updateMc = (patch: Partial<typeof mc>) =>
          onUpdateSettings({
            ...settings,
            maintenanceConfig: { ...mc, ...patch },
          });
        return (
          <section className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Wrench className="w-4 h-4 text-[#B45309] dark:text-[#E6C800]" />
                  <h2 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
                    Регламентное ТО компрессоров (КУ-1, КУ-2, КУ-3)
                  </h2>
                </div>
                <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
                  Автоматический расчёт остатка моточасов до следующего ТО на основе счётчиков журнала и записей «ТО» в журнале простоев
                </p>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-[#121417] dark:text-[#F3F5F7] cursor-pointer">
                <input
                  type="checkbox"
                  checked={mc.enabled}
                  onChange={(e) => updateMc({ enabled: e.target.checked })}
                  className="rounded border-[#BFC7D1] accent-[#E6C800]"
                />
                <span>Трекер ТО включён</span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <label className="space-y-1 text-xs">
                <span className="font-medium text-[#5B6470] dark:text-[#A7B0BA]">Интервал ТО (м/ч)</span>
                <input
                  type="number"
                  min={50}
                  max={5000}
                  step={50}
                  value={mc.intervalHours}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v) && v >= 50) updateMc({ intervalHours: v });
                  }}
                  className="w-full px-3 py-1.5 bg-[#F4F5F7] dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md font-mono tabular-nums text-xs"
                />
              </label>
              <label className="space-y-1 text-xs">
                <span className="font-medium text-[#5B6470] dark:text-[#A7B0BA]">Предупреждать за (м/ч)</span>
                <input
                  type="number"
                  min={5}
                  max={500}
                  step={5}
                  value={mc.warnBeforeHours}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v) && v >= 5) updateMc({ warnBeforeHours: v });
                  }}
                  className="w-full px-3 py-1.5 bg-[#F4F5F7] dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md font-mono tabular-nums text-xs"
                />
              </label>
              {(
                [
                  { unit: 'ku1' as const, label: 'КУ-1 база ТО (м/ч, опц.)' },
                  { unit: 'ku2' as const, label: 'КУ-2 база ТО (м/ч, опц.)' },
                  { unit: 'ku3' as const, label: 'КУ-3 база ТО (м/ч, опц.)' },
                ] as const
              ).map((item) => (
                <label key={item.unit} className="space-y-1 text-xs">
                  <span className="font-medium text-[#5B6470] dark:text-[#A7B0BA]">{item.label}</span>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    placeholder="Авто из простоев"
                    value={mc.lastToOverrideHours?.[item.unit] ?? ''}
                    onChange={(e) => {
                      const raw = e.target.value.trim();
                      const nextOverrides = { ...(mc.lastToOverrideHours || {}) };
                      if (!raw) {
                        nextOverrides[item.unit] = null;
                        updateMc({ lastToOverrideHours: nextOverrides });
                      } else {
                        const v = Number(raw);
                        if (Number.isFinite(v) && v >= 0) {
                          nextOverrides[item.unit] = v;
                          updateMc({ lastToOverrideHours: nextOverrides });
                        }
                      }
                    }}
                    className="w-full px-3 py-1.5 bg-[#F4F5F7] dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] placeholder:text-[#7A8491] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md font-mono tabular-nums text-xs"
                  />
                </label>
              ))}
            </div>
          </section>
        );
      })()}

      {/* Shelf Realization Integration Config */}
      <section className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#121417] dark:text-[#F3F5F7]">
              Автоматическая интеграция реализации с Shelf GasStation
            </h2>
            <p className="text-xs text-[#5B6470] dark:text-[#A7B0BA]">
              Настройка отчёта реализации и правил распределения видов оплаты по 4 столбцам журнала
            </p>
          </div>
          <button
            type="button"
            disabled={!shelfConfigured || isDiscovering}
            onClick={() => void handleDiscoverShelf()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#121417] dark:text-[#F3F5F7] bg-[#F4F5F7] dark:bg-[#23282F] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md hover:bg-[#ECEFF2] dark:hover:bg-[#2B313A] disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isDiscovering ? 'animate-spin' : ''}`} />
            Определить отчёты Shelf
          </button>
        </div>

        {discoverMsg && (
          <div className="text-xs text-[#121417] dark:text-[#F3F5F7] bg-[#F4F5F7] dark:bg-[#23282F] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md px-3 py-2">
            {discoverMsg}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <label className="space-y-1 text-xs">
            <span className="font-medium text-[#5B6470] dark:text-[#A7B0BA]">
              Код отчёта реализации
            </span>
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
                className="w-full px-2.5 py-1.5 bg-[#F4F5F7] dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md text-xs"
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
                placeholder="ReportSaleReturn"
                className="w-full px-3 py-1.5 bg-[#F4F5F7] dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md font-mono text-xs"
              />
            )}
            <span className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] block">
              По умолчанию: ReportSaleReturn (+ ReportCheckAverage)
            </span>
          </label>

          <label className="space-y-1 text-xs">
            <span className="font-medium text-[#5B6470] dark:text-[#A7B0BA]">
              Фильтр типа товара Shelf
            </span>
            <select
              value={settings.shelfConfig.productCode || '-1'}
              onChange={(e) =>
                onUpdateSettings({
                  ...settings,
                  shelfConfig: { ...settings.shelfConfig, productCode: e.target.value },
                })
              }
              className="w-full px-2.5 py-1.5 bg-[#F4F5F7] dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md text-xs"
            >
              <option value="-1">-1 — Все товары (рекомендуется)</option>
              <option value="1">1 — Топливо газообразное</option>
            </select>
          </label>

          <label className="space-y-1 text-xs">
            <span className="font-medium text-[#5B6470] dark:text-[#A7B0BA]">Начало дневной смены</span>
            <input
              type="time"
              value={settings.shelfConfig.dayStartTime}
              onChange={(e) =>
                onUpdateSettings({
                  ...settings,
                  shelfConfig: { ...settings.shelfConfig, dayStartTime: e.target.value },
                })
              }
              className="w-full px-3 py-1.5 bg-[#F4F5F7] dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md font-mono tabular-nums text-xs"
            />
          </label>

          <label className="space-y-1 text-xs">
            <span className="font-medium text-[#5B6470] dark:text-[#A7B0BA]">Начало ночной смены</span>
            <input
              type="time"
              value={settings.shelfConfig.nightStartTime}
              onChange={(e) =>
                onUpdateSettings({
                  ...settings,
                  shelfConfig: { ...settings.shelfConfig, nightStartTime: e.target.value },
                })
              }
              className="w-full px-3 py-1.5 bg-[#F4F5F7] dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md font-mono tabular-nums text-xs"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          {BUCKET_META.map((b) => (
            <label key={b.key} className="space-y-1 text-xs">
              <span className="font-medium text-[#5B6470] dark:text-[#A7B0BA]">{b.label}</span>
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
                className="w-full px-3 py-1.5 bg-[#F4F5F7] dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md text-xs"
              />
              <span className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA] block">{b.hint}</span>
            </label>
          ))}
        </div>
      </section>

      {/* Personnel Directories */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {(
          [
            {
              role: 'machinists' as const,
              title: 'Справочник машинистов',
              value: newMachinist,
              setValue: setNewMachinist,
              active: settings.machinists,
              dismissed: settings.dismissedMachinists || [],
            },
            {
              role: 'fillers' as const,
              title: 'Справочник наполнителей',
              value: newFiller,
              setValue: setNewFiller,
              active: settings.fillers,
              dismissed: settings.dismissedFillers || [],
            },
          ]
        ).map((dir) => (
          <div
            key={dir.role}
            className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-5 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
                {dir.title}
              </h3>
              <span className="text-[11px] font-mono tabular-nums text-[#5B6470] dark:text-[#A7B0BA]">
                В штате: {dir.active.length}
                {dir.dismissed.length > 0 ? ` · Уволены: ${dir.dismissed.length}` : ''}
              </span>
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={dir.value}
                onChange={(e) => {
                  dir.setValue(e.target.value);
                  if (personNotice?.role === dir.role) setPersonNotice(null);
                }}
                onKeyDown={(e) => e.key === 'Enter' && handleAddPerson(dir.role)}
                placeholder="Фамилия И.О."
                className="flex-1 px-3 py-1.5 text-xs bg-[#F4F5F7] dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] placeholder:text-[#7A8491] dark:placeholder:text-[#7B8591] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md"
              />
              <button
                type="button"
                onClick={() => handleAddPerson(dir.role)}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-[#E6C800] text-[#121417] hover:bg-[#F2D829] rounded-md whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Принять
              </button>
            </div>

            {personNotice && personNotice.role === dir.role && (
              <div
                className={`text-[11px] rounded-md px-2.5 py-1.5 border ${
                  personNotice.type === 'err'
                    ? 'bg-[#FEF2F2] dark:bg-[#2A1519] border-[#DC2626]/50 text-[#DC2626] dark:text-[#FCA5A5]'
                    : 'bg-[#EDF7EF] dark:bg-[#16291A] border-[#2E8B3C]/50 text-[#2E8B3C] dark:text-[#46B958]'
                }`}
              >
                {personNotice.text}
              </div>
            )}

            <div className="divide-y divide-[#D4DAE1] dark:divide-[#2B313A] border border-[#D4DAE1] dark:border-[#3A414B] rounded-md">
              {dir.active.length === 0 ? (
                <div className="px-3 py-2.5 text-[11px] text-[#7A8491] dark:text-[#7B8591]">
                  Список пуст — добавьте сотрудников выше.
                </div>
              ) : (
                dir.active.map((name) => (
                  <div key={name} className="px-3 py-1.5 flex items-center justify-between gap-2 text-xs">
                    <span className="text-[#121417] dark:text-[#F3F5F7] truncate">{name}</span>
                    <button
                      type="button"
                      onClick={() => handleDismissPerson(dir.role, name)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] text-[#5B6470] dark:text-[#A7B0BA] hover:text-[#DC2626] dark:hover:text-[#F87171] hover:bg-[#FEF2F2] dark:hover:bg-[#2A1519] rounded transition-colors shrink-0"
                      title={`Уволить ${name} (убрать из выбора, сохранив историю смен)`}
                      aria-label={`Уволить ${name}`}
                    >
                      <span>Уволить</span>
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))
              )}
            </div>

            {dir.dismissed.length > 0 && (
              <div className="pt-1 space-y-1.5">
                <div className="text-[11px] font-medium text-[#5B6470] dark:text-[#A7B0BA]">
                  Архив уволенных (не показываются при выборе, история смен сохранена):
                </div>
                <div className="divide-y divide-[#E2E8F0] dark:divide-[#2B313A] border border-dashed border-[#CBD5E1] dark:border-[#3A414B] rounded-md bg-[#F8FAFC] dark:bg-[#16191E]">
                  {dir.dismissed.map((name) => (
                    <div
                      key={name}
                      className="px-3 py-1.5 flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="text-[#64748B] dark:text-[#94A3B8] line-through truncate">
                        {name}
                      </span>
                      <div className="inline-flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleRestorePerson(dir.role, name)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-[#2E8B3C] dark:text-[#46B958] hover:bg-[#EDF7EF] dark:hover:bg-[#16291A] rounded transition-colors"
                          title={`Восстановить ${name} в действующий штат`}
                        >
                          <RotateCcw className="w-3 h-3" />
                          Вернуть
                        </button>
                        <button
                          type="button"
                          onClick={() => handlePurgeDismissed(dir.role, name)}
                          className="p-0.5 text-[#7A8491] hover:text-[#DC2626] dark:hover:text-[#F87171] rounded"
                          title={`Убрать ${name} из списка архива`}
                          aria-label={`Убрать ${name} из архива`}
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ))}
      </section>

      {/* Cross-Module Link, Excel/JSON Migration Import & Maintenance */}
      <section className="bg-white dark:bg-[#1B1F24] border border-[#D4DAE1] dark:border-[#3A414B] rounded-lg p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h3 className="text-xs font-semibold text-[#121417] dark:text-[#F3F5F7]">
            Импорт исторических данных (JSON / Excel / CSV) и обслуживание журнала
          </h3>
          <p className="text-[11px] text-[#5B6470] dark:text-[#A7B0BA]">
            Текущих смен в журнале:{' '}
            <strong className="font-mono tabular-nums text-[#121417] dark:text-[#F3F5F7]">
              {doc.entries.length}
            </strong>{' '}
            · В режиме объединения дубли по дате и смене пропускаются автоматически. Перед импортом всегда создаётся резервная копия.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={importMode}
            onChange={(e) => setImportMode(e.target.value as EquipmentImportMode)}
            aria-label="Режим импорта"
            className="px-2.5 py-1.5 text-xs bg-[#F4F5F7] dark:bg-[#23282F] text-[#121417] dark:text-[#F3F5F7] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md"
          >
            <option value="merge">Объединить без дублей</option>
            <option value="replace">Заменить весь журнал</option>
          </select>

          <button
            type="button"
            onClick={() => excelInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#E6C800] text-[#121417] hover:bg-[#F2D829] rounded-md whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            Импорт JSON / Excel / CSV
          </button>

          {!confirmClear ? (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#DC2626] dark:text-[#F87171] bg-white dark:bg-[#1B1F24] border border-[#DC2626]/40 dark:border-[#F87171]/50 rounded-md hover:bg-[#FEF2F2] dark:hover:bg-[#2A1519] whitespace-nowrap"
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
                className="px-2.5 py-1.5 text-xs text-[#5B6470] dark:text-[#A7B0BA] bg-[#F4F5F7] dark:bg-[#23282F] border border-[#BFC7D1] dark:border-[#3A414B] rounded-md"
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
