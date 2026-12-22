import { CardStatus, RiskLevel } from '../types/audit';

export function RiskLevelText({ level }: { level: RiskLevel }) {
  if (level === 'high') {
    return <span className="text-xs font-semibold text-[#DC2626] whitespace-nowrap">Высокий риск</span>;
  }
  if (level === 'medium') {
    return <span className="text-xs font-semibold text-[#D97706] whitespace-nowrap">Внимание</span>;
  }
  if (level === 'whitelist') {
    return <span className="text-xs font-medium text-[#16A34A] whitespace-nowrap">Белый список</span>;
  }
  return <span className="text-xs text-[#64748B] whitespace-nowrap">Норма</span>;
}

export function CardStatusText({ status }: { status: CardStatus }) {
  if (status === 'whitelist') {
    return <span className="text-xs font-medium text-[#16A34A] whitespace-nowrap">Белый список</span>;
  }
  if (status === 'abuse') {
    return <span className="text-xs font-semibold text-[#DC2626] whitespace-nowrap">Нарушение</span>;
  }
  if (status === 'watch') {
    return <span className="text-xs font-semibold text-[#D97706] whitespace-nowrap">На контроле</span>;
  }
  return <span className="text-xs text-[#64748B] whitespace-nowrap">Обычная</span>;
}

export function shiftTypeRuLabel(shiftType: 'day' | 'night' | 'custom', raw?: string): string {
  if (shiftType === 'custom') return raw || '00:00–08:00';
  if (shiftType === 'day') return 'День';
  return 'Ночь';
}
