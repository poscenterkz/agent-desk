'use client';

import { useState } from 'react';
import Link from 'next/link';
import { X } from 'lucide-react';
import { Button, Input } from '@/components/ui';
import type { Dialog } from '@/lib/types';
import { DialogListItem } from './dialog-list-item';

type DialogFilter = 'all' | 'paused' | 'banned';

export function DialogList({
  dialogs, selectedId, onSelect, agentId, agentName, onClearAgent,
  loading, error, onRetry, initialFilter = 'all',
}: {
  dialogs: Dialog[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  agentId: string | null;
  agentName: string;
  onClearAgent: () => void;
  loading: boolean;
  error: string;
  onRetry: () => void;
  initialFilter?: DialogFilter;
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<DialogFilter>(initialFilter);
  const normalized = query.trim().toLocaleLowerCase('ru');
  const filtered = dialogs.filter(dialog => {
    const matches = `${dialog.clientName || ''} ${dialog.clientPhone}`.toLocaleLowerCase('ru').includes(normalized);
    const matchesFilter = filter === 'all' ||
      (filter === 'paused' && dialog.isPaused) ||
      (filter === 'banned' && dialog.isBanned);
    return matches && matchesFilter;
  });

  return (
    <section aria-label="Список диалогов"
      className="flex w-full min-h-0 min-w-0 flex-1 flex-col bg-surface md:border-r md:border-border">
      <div className="flex flex-col gap-3 border-b border-border px-4 pb-3 pt-5">
        <h1 className="text-[22px] font-extrabold">Диалоги</h1>
        {agentId && (
          <div className="flex w-fit max-w-full items-center gap-1 rounded-full bg-accent-soft
            px-3 text-sm text-accent-ink">
            <span className="min-w-0 truncate">Агент: {agentName}</span>
            <button type="button" onClick={onClearAgent} aria-label="Снять фильтр по агенту"
              className="flex h-11 w-8 shrink-0 items-center justify-center">
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        )}
        <label>
          <span className="sr-only">Поиск по номеру или имени</span>
          <Input type="search" placeholder="Номер или имя клиента" value={query}
            onChange={event => setQuery(event.target.value)} />
        </label>
        <div className="flex flex-wrap gap-1.5">
          {([
            { value: 'all', label: 'Все' },
            { value: 'paused', label: 'На паузе' },
            { value: 'banned', label: 'Заблокированные' },
          ] as const).map(item => (
            <button
              key={item.value}
              type="button"
              aria-pressed={filter === item.value}
              onClick={() => setFilter(item.value)}
              className={`min-h-11 rounded-full border px-3 text-[13px] font-bold ${
                filter === item.value ? 'border-ink bg-ink text-white' : 'border-field bg-surface text-tertiary'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {loading ? (
          <p className="p-4 text-sm text-secondary">Загрузка диалогов…</p>
        ) : error && !dialogs.length ? (
          <div role="alert" className="space-y-3 p-4 text-sm text-error-ink">
            <p>{error}</p>
            <Button type="button" variant="ghost" onClick={onRetry}>Повторить</Button>
          </div>
        ) : dialogs.length === 0 ? (
          <p className="p-4 text-sm text-secondary">
            Диалогов пока нет — <Link className="text-accent underline" href="/dashboard/simulator">
              отправьте сообщение в симуляторе
            </Link>
          </p>
        ) : filtered.length === 0 ? (
          <p className="p-4 text-sm text-secondary">Ничего не найдено</p>
        ) : filtered.map(dialog => (
          <DialogListItem key={dialog.id} dialog={dialog} selected={dialog.id === selectedId}
            onSelect={() => onSelect(dialog.id)} />
        ))}
      </div>
    </section>
  );
}
