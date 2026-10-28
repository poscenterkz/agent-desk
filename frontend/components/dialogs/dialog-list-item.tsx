import { Badge } from '@/components/ui';
import { formatDialogTime } from '@/lib/format';
import type { Dialog } from '@/lib/types';

export function DialogListItem({ dialog, selected, onSelect }: {
  dialog: Dialog;
  selected: boolean;
  onSelect: () => void;
}) {
  const last = dialog.messages?.[0];
  const prefix = last?.senderType === 'OPERATOR' ? 'Оператор: ' : last?.senderType === 'AGENT' ? 'ИИ: ' : '';
  return (
    <button
      type="button"
      aria-current={selected ? 'true' : undefined}
      onClick={onSelect}
      className={`flex w-full flex-col gap-1 border-b border-border px-4 py-3.5 text-left ${
        selected ? 'bg-accent-soft' : 'bg-surface hover:bg-background'
      }`}
    >
      <span className="flex w-full justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5">
          {dialog.lastError && (
            <span
              role="img"
              aria-label="Ошибка ответа ИИ"
              className="h-2 w-2 shrink-0 rounded-full bg-error-ink"
            />
          )}
          <span className="min-w-0 truncate text-sm font-bold">
            {dialog.clientName || 'Без имени'}
          </span>
        </span>
        <span className="shrink-0 text-xs text-secondary">{formatDialogTime(dialog.lastMessageAt)}</span>
      </span>
      <span className="w-full truncate font-mono text-xs text-secondary">
        {dialog.clientPhone} · {dialog.agent.name}
      </span>
      <span className="flex w-full items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-[13px] text-tertiary">
          {last ? prefix + last.content : 'Диалог начат'}
        </span>
        {dialog.isBanned && <Badge tone="error">Заблокирован</Badge>}
        {dialog.isPaused && <Badge tone="warning">Пауза</Badge>}
      </span>
    </button>
  );
}
