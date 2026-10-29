'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, Search, X } from 'lucide-react';
import { Button, ConfirmDialog, Input, Select } from '@/components/ui';
import type {
  Agent,
  Dialog,
  DialogBulkAction,
  DialogCounts,
  DialogStatus,
  TeamMember,
} from '@/lib/types';
import { DialogListItem } from './dialog-list-item';

const STATUS_ITEMS: {
  value: DialogStatus;
  label: string;
  countKey: keyof DialogCounts;
}[] = [
  { value: 'all', label: 'Все', countKey: 'all' },
  { value: 'active', label: 'Активные', countKey: 'active' },
  { value: 'paused', label: 'На паузе', countKey: 'paused' },
  { value: 'draft', label: 'Черновики', countKey: 'draft' },
  { value: 'error', label: 'С ошибкой', countKey: 'error' },
  { value: 'banned', label: 'Заблокированные', countKey: 'banned' },
];

export function DialogList({
  dialogs,
  counts,
  selectedId,
  onSelect,
  status,
  onStatusChange,
  assignee,
  onAssigneeChange,
  agentId,
  onAgentChange,
  agents,
  teamMembers,
  searchQuery,
  onSearchChange,
  onResetFilters,
  loading,
  error,
  onRetry,
  hasMore,
  loadingMore,
  onLoadMore,
  selectionMode,
  onToggleSelectionMode,
  selectedBulkIds,
  onToggleBulkSelect,
  onSelectAllLoaded,
  onBulkAction,
  bulkBusy,
  bulkStatusMessage,
}: {
  dialogs: Dialog[];
  counts: DialogCounts;
  selectedId: string | null;
  onSelect: (id: string) => void;
  status: DialogStatus;
  onStatusChange: (status: DialogStatus) => void;
  assignee: string;
  onAssigneeChange: (assignee: string) => void;
  agentId: string;
  onAgentChange: (agentId: string) => void;
  agents: Agent[];
  teamMembers: TeamMember[];
  searchQuery: string;
  onSearchChange: (query: string) => void;
  onResetFilters: () => void;
  loading: boolean;
  error: string;
  onRetry: () => void;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  selectionMode: boolean;
  onToggleSelectionMode: () => void;
  selectedBulkIds: string[];
  onToggleBulkSelect: (id: string) => void;
  onSelectAllLoaded: () => void;
  onBulkAction: (action: DialogBulkAction, assigneeId?: string | null) => Promise<void>;
  bulkBusy: boolean;
  bulkStatusMessage: string | null;
}) {
  const [localQuery, setLocalQuery] = useState(searchQuery);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [banConfirmOpen, setBanConfirmOpen] = useState(false);
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [bulkAssignee, setBulkAssignee] = useState<string>('');
  const moreMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setLocalQuery(searchQuery);
  }, [searchQuery]);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (localQuery !== searchQuery) {
        onSearchChange(localQuery);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [localQuery, searchQuery, onSearchChange]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        moreMenuRef.current &&
        !moreMenuRef.current.contains(event.target as Node)
      ) {
        setMoreMenuOpen(false);
      }
    }
    if (moreMenuOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      return () =>
        document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [moreMenuOpen]);

  function handleClearSearch() {
    setLocalQuery('');
    onSearchChange('');
  }

  function getEmptyMessage(): { text: string; showReset?: boolean } {
    if (searchQuery.trim().length >= 2) {
      return {
        text: `Ничего не найдено по запросу «${searchQuery.trim()}»`,
        showReset: true,
      };
    }
    if (status === 'error') {
      return { text: 'Нет диалогов с ошибкой' };
    }
    if (status === 'paused') {
      return { text: 'Нет диалогов на паузе' };
    }
    if (status === 'banned') {
      return { text: 'Нет заблокированных диалогов' };
    }
    if (status === 'active') {
      return { text: 'Нет активных диалогов' };
    }
    return { text: 'Диалогов пока нет' };
  }

  const emptyState = getEmptyMessage();

  return (
    <section
      aria-label="Список диалогов"
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface md:border-r md:border-border"
    >
      <div className="flex flex-col gap-3 border-b border-border px-4 pb-3 pt-5">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-[22px] font-extrabold text-ink">Диалоги</h1>
          <Button
            type="button"
            variant="ghost"
            className="text-xs"
            onClick={onToggleSelectionMode}
          >
            {selectionMode ? 'Отмена' : 'Выбрать'}
          </Button>
        </div>

        <div
          role="radiogroup"
          aria-label="Фильтр по статусу диалогов"
          className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4 py-0.5"
        >
          <button
            type="button"
            onClick={() => onAssigneeChange(assignee === 'me' ? '' : 'me')}
            className={
              'min-h-11 shrink-0 whitespace-nowrap rounded-full border px-3 text-[13px] font-bold ' +
              (assignee === 'me'
                ? 'border-ink bg-ink text-white'
                : 'border-field bg-surface text-tertiary hover:bg-background')
            }
          >
            Мои {(counts.mine ?? 0).toLocaleString('ru-RU')}
          </button>
          {STATUS_ITEMS.map(item => {
            const count = counts[item.countKey] ?? 0;
            const isSelected = status === item.value;
            return (
              <button
                key={item.value}
                type="button"
                role="radio"
                aria-checked={isSelected}
                onClick={() => onStatusChange(item.value)}
                className={
                  'min-h-11 shrink-0 whitespace-nowrap rounded-full border px-3 text-[13px] font-bold ' +
                  (isSelected
                    ? 'border-ink bg-ink text-white'
                    : 'border-field bg-surface text-tertiary hover:bg-background')
                }
              >
                {item.label} {count.toLocaleString('ru-RU')}
              </button>
            );
          })}
        </div>

        <div className="flex flex-col gap-2">
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs font-semibold text-secondary">
              Агент
              <Select
                value={agentId}
                onChange={event => onAgentChange(event.target.value)}
                className="mt-1 w-full text-xs"
              >
                <option value="">Все агенты</option>
                {agents.map(agent => (
                  <option key={agent.id} value={agent.id}>
                    {agent.name}
                  </option>
                ))}
              </Select>
            </label>

            <label className="text-xs font-semibold text-secondary">
              Ответственный
              <Select
                value={assignee}
                onChange={event => onAssigneeChange(event.target.value)}
                className="mt-1 w-full text-xs"
              >
                <option value="">Все</option>
                <option value="me">Мои</option>
                <option value="none">Без ответственного</option>
                {teamMembers.map(member => (
                  <option key={member.userId} value={member.userId}>
                    {member.email}
                  </option>
                ))}
              </Select>
            </label>
          </div>

          <label className="relative block">
            <span className="sr-only">Поиск по диалогам</span>
            <Input
              type="text"
              placeholder="Имя, номер или текст сообщения"
              value={localQuery}
              onChange={event => setLocalQuery(event.target.value)}
              className="pr-8 text-xs"
            />
            {localQuery ? (
              <button
                type="button"
                onClick={handleClearSearch}
                aria-label="Очистить поиск"
                className={
                  'absolute right-2.5 top-1/2 flex h-5 w-5 -translate-y-1/2 ' +
                  'items-center justify-center text-secondary hover:text-ink'
                }
              >
                <X size={14} aria-hidden="true" />
              </button>
            ) : (
              <span
                className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-secondary"
              >
                <Search size={14} aria-hidden="true" />
              </span>
            )}
          </label>
        </div>

        {bulkStatusMessage && (
          <div
            role="status"
            className="rounded-control bg-accent-soft px-3 py-2 text-xs font-medium text-accent-ink"
          >
            {bulkStatusMessage}
          </div>
        )}
      </div>

      {selectionMode && (
        <div
          className={
            'fixed left-0 right-0 z-30 border-t border-border bg-surface p-2.5 shadow-lg ' +
            'md:static md:border-b md:border-t-0 md:p-3 md:shadow-none'
          }
          style={{ bottom: 'calc(56px + env(safe-area-inset-bottom, 0px))' }}
        >
          <div className="mb-2 flex items-center justify-between text-xs">
            <span className="font-semibold text-ink">
              Выбрано: {selectedBulkIds.length.toLocaleString('ru-RU')}
            </span>
            <button
              type="button"
              onClick={onSelectAllLoaded}
              className="text-accent underline hover:text-accent-hover"
            >
              Выбрать все загруженные
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              variant="ghost"
              disabled={selectedBulkIds.length === 0 || bulkBusy}
              onClick={() => void onBulkAction('resume')}
              className="min-h-9 px-2.5 text-xs"
            >
              Снять с паузы
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={selectedBulkIds.length === 0 || bulkBusy}
              onClick={() => void onBulkAction('pause')}
              className="min-h-9 px-2.5 text-xs"
            >
              На паузу
            </Button>

            <div className="relative inline-block" ref={moreMenuRef}>
              <Button
                type="button"
                variant="ghost"
                disabled={selectedBulkIds.length === 0 || bulkBusy}
                onClick={() => setMoreMenuOpen(prev => !prev)}
                className="min-h-9 px-2.5 text-xs"
                aria-expanded={moreMenuOpen}
              >
                Ещё
                <ChevronDown size={14} className="ml-1" aria-hidden="true" />
              </Button>

              {moreMenuOpen && (
                <div
                  role="menu"
                  className={
                    'absolute bottom-full mb-1 left-0 z-40 min-w-[180px] rounded-control ' +
                    'border border-border bg-surface p-1 shadow-card md:bottom-auto md:top-full md:mt-1'
                  }
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      void onBulkAction('clear_error');
                    }}
                    className={
                      'flex w-full items-center rounded px-3 py-2 text-left text-xs ' +
                      'text-ink hover:bg-background'
                    }
                  >
                    Сбросить ошибку
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      void onBulkAction('unban');
                    }}
                    className={
                      'flex w-full items-center rounded px-3 py-2 text-left text-xs ' +
                      'text-ink hover:bg-background'
                    }
                  >
                    Разблокировать
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setAssignModalOpen(true);
                    }}
                    className={
                      'flex w-full items-center rounded px-3 py-2 text-left text-xs ' +
                      'text-ink hover:bg-background'
                    }
                  >
                    Назначить ответственного…
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setBanConfirmOpen(true);
                    }}
                    className={
                      'flex w-full items-center rounded px-3 py-2 text-left text-xs ' +
                      'font-semibold text-error-ink hover:bg-error'
                    }
                  >
                    Заблокировать
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <div
        className={`min-h-0 flex-1 overflow-y-auto ${
          selectionMode ? 'pb-32 md:pb-4' : 'pb-4'
        }`}
      >
        {loading ? (
          <p className="p-4 text-sm text-secondary">Загрузка диалогов…</p>
        ) : error && !dialogs.length ? (
          <div role="alert" className="space-y-3 p-4 text-sm text-error-ink">
            <p>{error}</p>
            <Button type="button" variant="ghost" onClick={onRetry}>
              Повторить
            </Button>
          </div>
        ) : dialogs.length === 0 ? (
          <div className="space-y-2 p-4 text-sm text-secondary">
            <p>{emptyState.text}</p>
            {emptyState.showReset && (
              <Button
                type="button"
                variant="ghost"
                onClick={onResetFilters}
                className="text-xs"
              >
                Сбросить фильтры
              </Button>
            )}
            {!emptyState.showReset && status === 'all' && (
              <p>
                <Link
                  className="text-accent underline"
                  href="/dashboard/simulator"
                >
                  отправьте сообщение в симуляторе
                </Link>
              </p>
            )}
          </div>
        ) : (
          <>
            {dialogs.map(dialog => (
              <DialogListItem
                key={dialog.id}
                dialog={dialog}
                selected={dialog.id === selectedId}
                onSelect={() => onSelect(dialog.id)}
                selectionMode={selectionMode}
                selectedForBulk={selectedBulkIds.includes(dialog.id)}
                onToggleBulk={() => onToggleBulkSelect(dialog.id)}
                searchQuery={searchQuery}
              />
            ))}

            {hasMore && (
              <div className="p-4 text-center">
                <Button
                  type="button"
                  variant="ghost"
                  disabled={loadingMore}
                  onClick={onLoadMore}
                  className="w-full text-xs"
                >
                  {loadingMore ? 'Загрузка…' : 'Показать ещё'}
                </Button>
              </div>
            )}
          </>
        )}
      </div>

      <ConfirmDialog
        open={banConfirmOpen}
        title="Заблокировать выбранные диалоги?"
        description={
          `Будет заблокировано: ` +
          `${selectedBulkIds.length.toLocaleString('ru-RU')} диалогов. ` +
          'ИИ и оператор перестанут получать ' +
          'сообщения от этих клиентов.'
        }
        confirmLabel="Заблокировать"
        busyLabel="Блокировка…"
        onOpenChange={setBanConfirmOpen}
        onConfirm={async () => {
          await onBulkAction('ban');
        }}
      />

      {assignModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="assign-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="w-full max-w-sm rounded-panel bg-surface p-6 shadow-modal">
            <h2 id="assign-modal-title" className="text-base font-bold text-ink">
              Назначить ответственного
            </h2>
            <p className="mt-2 text-sm text-secondary">
              {`Выбрано диалогов: ${selectedBulkIds.length}. Укажите участника:`}
            </p>
            <label className="mt-4 block text-xs font-semibold text-secondary">
              Сотрудник
              <Select
                value={bulkAssignee}
                onChange={e => setBulkAssignee(e.target.value)}
                className="mt-1 w-full text-sm"
              >
                <option value="">Без ответственного</option>
                {teamMembers.map(m => (
                  <option key={m.userId} value={m.userId}>
                    {m.email} ({m.role})
                  </option>
                ))}
              </Select>
            </label>
            <div className="mt-6 flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setAssignModalOpen(false)}
              >
                Отмена
              </Button>
              <Button
                type="button"
                onClick={async () => {
                  setAssignModalOpen(false);
                  await onBulkAction('assign', bulkAssignee || null);
                }}
              >
                Назначить
              </Button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
