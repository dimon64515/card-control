import { CardStatus, RiskLevel } from '../types/audit';

export function RiskLevelText({ level }: { level: RiskLevel }) {
  if (level === 'high') {
    return (
      <span className="text-xs font-semibold text-[#DC2626] dark:text-[#F87171] whitespace-nowrap">
        Высокий риск
      </span>
    );
  }
  if (level === 'medium') {
    return (
      <span className="text-xs font-semibold text-[#9A7B00] dark:text-[#E6C800] whitespace-nowrap">
        Внимание
      </span>
    );
  }
  if (level === 'whitelist') {
    return (
      <span className="text-xs font-medium text-[#2E8B3C] dark:text-[#46B958] whitespace-nowrap">
        Белый список
      </span>
    );
  }
  return <span className="text-xs text-[#5B6470] dark:text-[#A7B0BA] whitespace-nowrap">Норма</span>;
}

export function CardStatusText({ status }: { status: CardStatus }) {
  if (status === 'whitelist') {
    return (
      <span className="text-xs font-medium text-[#2E8B3C] dark:text-[#46B958] whitespace-nowrap">
        Белый список
      </span>
    );
  }
  if (status === 'abuse') {
    return (
      <span className="text-xs font-semibold text-[#DC2626] dark:text-[#F87171] whitespace-nowrap">
        Нарушение
      </span>
    );
  }
  if (status === 'watch') {
    return (
      <span className="text-xs font-semibold text-[#9A7B00] dark:text-[#E6C800] whitespace-nowrap">
        На контроле
      </span>
    );
  }
  return <span className="text-xs text-[#5B6470] dark:text-[#A7B0BA] whitespace-nowrap">Обычная</span>;
}

export function shiftTypeRuLabel(shiftType: 'day' | 'night' | 'custom', raw?: string): string {
  if (shiftType === 'custom') return raw || '00:00–08:00';
  if (shiftType === 'day') return 'День';
  return 'Ночь';
}
