import { Badge } from '@/components/ui';
import { formatDialogTime, formatMediaPreview } from '@/lib/format';
import type { Dialog } from '@/lib/types';
import { UserRound } from 'lucide-react';

function highlightMatch(text: string, query?: string) {
  if (!query || !query.trim()) return text;
  const words = query
    .trim()
    .split(/\s+/)
    .filter(w => w.length >= 3)
    .map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (words.length === 0) return text;

  const regex = new RegExp(`(?<![\\p{L}\\p{N}])(${words.join('|')})`, 'giu');
  const parts = text.split(regex);
  if (parts.length <= 1) return text;

  const wordSet = new Set(
    query
      .trim()
      .split(/\s+/)
      .filter(w => w.length >= 3)
      .map(w => w.toLowerCase()),
  );

  return parts.map((part, index) =>
    wordSet.has(part.toLowerCase()) ? (
      <mark
        key={index}
        className="rounded bg-accent-soft px-0.5 font-medium text-accent-ink"
      >
        {part}
      </mark>
    ) : (
      part
    ),
  );
}

export function DialogListItem({
  dialog,
  selected,
  onSelect,
  selectionMode = false,
  selectedForBulk = false,
  onToggleBulk,
  searchQuery,
}: {
  dialog: Dialog;
  selected: boolean;
  onSelect: () => void;
  selectionMode?: boolean;
  selectedForBulk?: boolean;
  onToggleBulk?: () => void;
  searchQuery?: string;
}) {
  const last = dialog.messages?.[0];
  const prefix =
    last?.senderType === 'OPERATOR'
      ? 'Оператор: '
      : last?.senderType === 'AGENT'
      ? 'ИИ: '
      : '';

  const matched = dialog.matchedMessage;

  return (
    <button
      type="button"
      aria-current={!selectionMode && selected ? 'true' : undefined}
      aria-pressed={selectionMode ? selectedForBulk : undefined}
      onClick={selectionMode ? onToggleBulk : onSelect}
      className={`flex w-full items-start gap-2 border-b border-border px-4 py-3.5 text-left transition-colors ${
        selected && !selectionMode
          ? 'bg-accent-soft'
          : selectedForBulk && selectionMode
          ? 'bg-accent-soft/60'
          : 'bg-surface hover:bg-background'
      }`}
    >
      {selectionMode && (
        <span className="flex h-5 w-5 shrink-0 items-center justify-center pt-0.5">
          <input
            type="checkbox"
            checked={selectedForBulk}
            onChange={onToggleBulk}
            onClick={e => e.stopPropagation()}
            aria-label={`Выбрать ${dialog.clientName || dialog.clientPhone}`}
            className="h-4 w-4 rounded border-field text-accent accent-accent focus:ring-accent"
          />
        </span>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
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
          <span className="flex shrink-0 items-center gap-1.5">
            {dialog.assignee ? (
              <span
                title={`Ответственный: ${dialog.assignee.email}`}
                className={
                  'inline-flex h-5 w-5 shrink-0 items-center justify-center ' +
                  'rounded-full bg-accent-soft text-[10px] font-bold text-accent'
                }
              >
                {dialog.assignee.email.slice(0, 2).toUpperCase()}
              </span>
            ) : (
              <span
                title="Без ответственного"
                className={
                  'inline-flex h-5 w-5 shrink-0 items-center justify-center ' +
                  'rounded-full bg-background text-secondary opacity-50'
                }
              >
                <UserRound size={12} aria-hidden="true" />
              </span>
            )}
            <span className="shrink-0 text-xs text-secondary">
              {formatDialogTime(dialog.lastMessageAt)}
            </span>
          </span>
        </span>
        <span className="w-full truncate font-mono text-xs text-secondary">
          {dialog.clientPhone} · {dialog.agent.name}
        </span>
        <span className="flex w-full items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-[13px] text-tertiary">
            {matched ? (
              <span>{highlightMatch(matched.content, searchQuery)}</span>
            ) : last ? (
              prefix + formatMediaPreview(last.content)
            ) : (
              'Диалог начат'
            )}
          </span>
          <span className="flex shrink-0 items-center gap-1">
            {dialog.aiDraft && <Badge tone="info">Черновик</Badge>}
            {dialog.lastError && <Badge tone="error">Ошибка</Badge>}
            {dialog.isBanned && <Badge tone="error">Бан</Badge>}
            {dialog.isPaused && <Badge tone="warning">Пауза</Badge>}
          </span>
        </span>
      </div>
    </button>
  );
}
