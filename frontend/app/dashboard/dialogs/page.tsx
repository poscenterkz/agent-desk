'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { X } from 'lucide-react';
import { Button, ConfirmDialog } from '@/components/ui';
import { ChatView } from '@/components/dialogs/chat-view';
import { DialogDetails } from '@/components/dialogs/dialog-details';
import { DialogList } from '@/components/dialogs/dialog-list';
import { ApiError, api } from '@/lib/api';
import { usePolling } from '@/lib/hooks/use-polling';
import type {
  Agent,
  Dialog,
  DialogBulkAction,
  DialogCounts,
  DialogStatus,
  FunctionCall,
  Message,
  TeamMember,
} from '@/lib/types';

function DialogsScreen() {
  const router = useRouter();
  const search = useSearchParams();
  const id = search.get('id');
  const agentId = search.get('agentId') || '';
  const assigneeParam = search.get('assignee') || '';
  const rawStatus = search.get('status') as DialogStatus | null;
  const rawFilter = search.get('filter');
  const status: DialogStatus =
    rawStatus || (rawFilter === 'paused' ? 'paused' : 'all');
  const queryParam = search.get('q') || '';

  const [dialogs, setDialogs] = useState<Dialog[]>([]);
  const [counts, setCounts] = useState<DialogCounts>({
    all: 0,
    active: 0,
    paused: 0,
    banned: 0,
    error: 0,
    mine: 0,
    draft: 0,
  });
  const [agents, setAgents] = useState<Agent[]>([]);
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [functionCalls, setFunctionCalls] = useState<FunctionCall[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [listError, setListError] = useState('');
  const [messagesError, setMessagesError] = useState('');
  const [pauseError, setPauseError] = useState('');
  const [banError, setBanError] = useState('');
  const [pauseBusy, setPauseBusy] = useState(false);
  const [banBusy, setBanBusy] = useState(false);
  const [banConfirmOpen, setBanConfirmOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [isDesktop, setIsDesktop] = useState(false);
  const [selectedAgent, setSelectedAgent] = useState<Agent | null>(null);

  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedBulkIds, setSelectedBulkIds] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkStatusMessage, setBulkStatusMessage] = useState<string | null>(
    null,
  );

  const currentId = useRef(id);
  const panelRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const fullLoadCounter = useRef(0);
  const isFullLoadingRef = useRef(false);
  const pendingPause = useRef<{
    id: string;
    isPaused: boolean;
    pauseReason: Dialog['pauseReason'];
    pausedAt: string | null;
  } | null>(null);
  const pendingBan = useRef<{ id: string; isBanned: boolean } | null>(null);
  currentId.current = id;
  const selected = dialogs.find(dialog => dialog.id === id);

  const updateFilters = useCallback(
    (next: {
      status?: DialogStatus;
      agentId?: string;
      q?: string;
      assignee?: string;
    }) => {
      const nextStatus = next.status !== undefined ? next.status : status;
      const nextAgentId = next.agentId !== undefined ? next.agentId : agentId;
      const nextQ = next.q !== undefined ? next.q : queryParam;
      const nextAssignee =
        next.assignee !== undefined ? next.assignee : assigneeParam;

      const params = new URLSearchParams();
      if (id) params.set('id', id);
      if (nextStatus && nextStatus !== 'all') {
        params.set('status', nextStatus);
      }
      if (nextAgentId) params.set('agentId', nextAgentId);
      if (nextAssignee) params.set('assignee', nextAssignee);
      if (nextQ && nextQ.trim().length >= 2) {
        params.set('q', nextQ.trim());
      }
      const qs = params.toString();
      router.replace(
        qs ? `/dashboard/dialogs?${qs}` : '/dashboard/dialogs',
        { scroll: false },
      );
    },
    [router, id, status, agentId, queryParam, assigneeParam],
  );

  const selectDialog = useCallback(
    (dialogId: string | null) => {
      const params = new URLSearchParams(search.toString());
      if (dialogId) params.set('id', dialogId);
      else params.delete('id');
      const qs = params.toString();
      router.replace(
        qs ? `/dashboard/dialogs?${qs}` : '/dashboard/dialogs',
        { scroll: false },
      );
    },
    [router, search],
  );

  const resetFilters = useCallback(() => {
    const params = new URLSearchParams();
    if (id) params.set('id', id);
    const qs = params.toString();
    router.replace(
      qs ? `/dashboard/dialogs?${qs}` : '/dashboard/dialogs',
      { scroll: false },
    );
  }, [router, id]);

  useEffect(() => {
    const media = window.matchMedia('(min-width: 1280px)');
    const updateViewport = () => setIsDesktop(media.matches);
    updateViewport();
    media.addEventListener('change', updateViewport);
    return () => media.removeEventListener('change', updateViewport);
  }, []);

  useEffect(() => {
    if (isDesktop && detailsOpen) setDetailsOpen(false);
  }, [detailsOpen, isDesktop]);

  useEffect(() => {
    setMessages([]);
    setFunctionCalls([]);
    setMessagesLoading(Boolean(id));
    setMessagesError('');
    setPauseError('');
    setBanError('');
    setBanConfirmOpen(false);
    setDetailsOpen(false);
  }, [id]);

  useEffect(() => {
    let cancelled = false;
    api
      .agents()
      .then(items => {
        if (!cancelled) setAgents(items);
      })
      .catch(() => {});
    api
      .teamMembers()
      .then(items => {
        if (!cancelled) setTeamMembers(items);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    setSelectedAgent(null);
    if (!selected?.agentId) return;
    let cancelled = false;
    api
      .agent(selected.agentId)
      .then(agent => {
        if (!cancelled) setSelectedAgent(agent);
      })
      .catch(() => {
        if (!cancelled) setSelectedAgent(null);
      });
    return () => {
      cancelled = true;
    };
  }, [selected?.agentId]);

  useEffect(() => {
    if (!bulkStatusMessage) return;
    const timer = setTimeout(() => setBulkStatusMessage(null), 5000);
    return () => clearTimeout(timer);
  }, [bulkStatusMessage]);

  useEffect(() => {
    if (!detailsOpen) return;
    closeRef.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setDetailsOpen(false);
      }
      if (event.key !== 'Tab') return;
      const focusable = Array.from(
        panelRef.current?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), ' +
            'select:not([disabled]), textarea:not([disabled]), ' +
            '[tabindex]:not([tabindex="-1"])',
        ) || [],
      ).filter(el => el.getClientRects().length > 0);
      if (!focusable.length) {
        event.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (
        event.shiftKey &&
        (document.activeElement === first ||
          !panelRef.current?.contains(document.activeElement))
      ) {
        event.preventDefault();
        last.focus();
      } else if (
        !event.shiftKey &&
        (document.activeElement === last ||
          !panelRef.current?.contains(document.activeElement))
      ) {
        event.preventDefault();
        first.focus();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (triggerRef.current?.getClientRects().length) {
        triggerRef.current.focus();
      }
    };
  }, [detailsOpen]);

  const loadFullList = useCallback(async () => {
    const reqId = ++fullLoadCounter.current;
    isFullLoadingRef.current = true;
    setListLoading(true);
    setListError('');
    setDialogs([]);
    setSelectedBulkIds([]);

    try {
      const [result, countsRes] = await Promise.all([
        api.dialogs({
          agentId: agentId || undefined,
          status,
          assignee: assigneeParam || undefined,
          q: queryParam.trim().length >= 2 ? queryParam.trim() : undefined,
          limit: 100,
        }),
        api.dialogCounts(agentId || undefined).catch(() => null),
      ]);

      if (reqId !== fullLoadCounter.current) return;

      if (countsRes) setCounts(countsRes);
      setHasMore(result.length === 100);

      const pending = pendingPause.current;
      const pendingBanUpdate = pendingBan.current;
      const merged = result.map(dialog => {
        let d = dialog;
        if (pending && d.id === pending.id) {
          d = {
            ...d,
            isPaused: pending.isPaused,
            pauseReason: pending.pauseReason,
            pausedAt: pending.pausedAt,
          };
        }
        if (pendingBanUpdate && d.id === pendingBanUpdate.id) {
          d = { ...d, isBanned: pendingBanUpdate.isBanned };
        }
        return d;
      });

      setDialogs(merged);
      setListError('');
    } catch (err) {
      if (reqId === fullLoadCounter.current) {
        setListError(
          err instanceof Error
            ? err.message
            : 'Не удалось загрузить диалоги',
        );
      }
    } finally {
      if (reqId === fullLoadCounter.current) {
        isFullLoadingRef.current = false;
        setListLoading(false);
      }
    }
  }, [agentId, status, queryParam, assigneeParam]);

  useEffect(() => {
    void loadFullList();
  }, [loadFullList]);

  const pollListAndCounts = useCallback(async () => {
    if (isFullLoadingRef.current) return;
    try {
      const [result, countsRes] = await Promise.all([
        api.dialogs({
          agentId: agentId || undefined,
          status,
          assignee: assigneeParam || undefined,
          q: queryParam.trim().length >= 2 ? queryParam.trim() : undefined,
          limit: 100,
        }),
        api.dialogCounts(agentId || undefined).catch(() => null),
      ]);

      if (isFullLoadingRef.current) return;
      if (countsRes) setCounts(countsRes);

      const pending = pendingPause.current;
      const pendingBanUpdate = pendingBan.current;
      const polledMerged = result.map(dialog => {
        let d = dialog;
        if (pending && d.id === pending.id) {
          d = {
            ...d,
            isPaused: pending.isPaused,
            pauseReason: pending.pauseReason,
            pausedAt: pending.pausedAt,
          };
        }
        if (pendingBanUpdate && d.id === pendingBanUpdate.id) {
          d = { ...d, isBanned: pendingBanUpdate.isBanned };
        }
        return d;
      });

      setDialogs(current => {
        let nextList: Dialog[];
        if (current.length > 100) {
          const polledIds = new Set(polledMerged.map(d => d.id));
          const extra = current.slice(100).filter(d => !polledIds.has(d.id));
          nextList = [...polledMerged, ...extra];
        } else {
          nextList = polledMerged;
        }
        const nextIds = new Set(nextList.map(d => d.id));
        setSelectedBulkIds(prev => prev.filter(x => nextIds.has(x)));
        return nextList;
      });
    } catch {
      // Keep previous state on polling error
    }
  }, [agentId, status, queryParam, assigneeParam]);

  const handleLoadMore = useCallback(async () => {
    if (loadingMore || dialogs.length === 0) return;
    const last = dialogs[dialogs.length - 1];
    if (!last.lastMessageAt) return;
    setLoadingMore(true);
    try {
      const res = await api.dialogs({
        agentId: agentId || undefined,
        status,
        assignee: assigneeParam || undefined,
        q: queryParam.trim().length >= 2 ? queryParam.trim() : undefined,
        limit: 100,
        before: last.lastMessageAt,
      });
      setHasMore(res.length === 100);
      setDialogs(prev => {
        const seen = new Set(prev.map(d => d.id));
        const newOnes = res.filter(d => !seen.has(d.id));
        return [...prev, ...newOnes];
      });
    } catch (err) {
      setListError(
        err instanceof Error
          ? err.message
          : 'Не удалось загрузить следующие диалоги',
      );
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, dialogs, agentId, status, queryParam, assigneeParam]);

  const fetchMessages = useCallback(async () => {
    if (!id) return;
    try {
      const [result, calls] = await Promise.all([
        api.messages(id),
        api.functionCalls(id).catch(() => []),
      ]);
      if (currentId.current !== id) return;
      setMessages(result);
      setFunctionCalls(calls);
      setMessagesError('');
    } catch (err) {
      if (currentId.current === id) {
        const message =
          err instanceof Error
            ? err.message
            : 'Не удалось загрузить сообщения';
        setMessagesError(message);
      }
    } finally {
      if (currentId.current === id) setMessagesLoading(false);
    }
  }, [id]);

  const refreshList = usePolling(pollListAndCounts, 4000, true);
  const refreshMessages = usePolling(fetchMessages, 3000, Boolean(id));

  const handleToggleSelectionMode = useCallback(() => {
    setSelectionMode(prev => {
      if (prev) setSelectedBulkIds([]);
      return !prev;
    });
  }, []);

  const handleToggleBulkSelect = useCallback((idToToggle: string) => {
    setSelectedBulkIds(prev =>
      prev.includes(idToToggle)
        ? prev.filter(x => x !== idToToggle)
        : [...prev, idToToggle],
    );
  }, []);

  const handleSelectAllLoaded = useCallback(() => {
    setSelectedBulkIds(dialogs.map(d => d.id));
  }, [dialogs]);

  const handleBulkAction = useCallback(
    async (action: DialogBulkAction, assigneeId?: string | null) => {
      if (selectedBulkIds.length === 0 || bulkBusy) return;
      setBulkBusy(true);
      try {
        const res = await api.bulkDialogs({
          ids: selectedBulkIds,
          action,
          ...(action === 'assign' ? { assigneeId: assigneeId ?? null } : {}),
        });
        setBulkStatusMessage(
          `Обновлено ${res.updated}, пропущено ${res.skipped}`,
        );
        setSelectedBulkIds([]);
        setSelectionMode(false);
        await loadFullList();
      } catch (err) {
        setBulkStatusMessage(
          err instanceof Error
            ? err.message
            : 'Ошибка выполнения группового действия',
        );
      } finally {
        setBulkBusy(false);
      }
    },
    [selectedBulkIds, bulkBusy, loadFullList],
  );

  async function togglePause() {
    if (!selected || pauseBusy) return;
    const before = {
      isPaused: selected.isPaused,
      pauseReason: selected.pauseReason,
      pausedAt: selected.pausedAt,
    };
    const next = !selected.isPaused;
    const pausedAt = next ? new Date().toISOString() : null;
    pendingPause.current = {
      id: selected.id,
      isPaused: next,
      pauseReason: next ? 'MANUAL_OPERATOR' : null,
      pausedAt,
    };
    setPauseBusy(true);
    setPauseError('');
    setDialogs(rows =>
      rows.map(row =>
        row.id === selected.id
          ? {
              ...row,
              isPaused: next,
              pauseReason: next ? 'MANUAL_OPERATOR' : null,
              pausedAt,
            }
          : row,
      ),
    );
    try {
      await api.pause(selected.id, next);
      await refreshList();
    } catch (err) {
      pendingPause.current = null;
      setDialogs(rows =>
        rows.map(row => (row.id === selected.id ? { ...row, ...before } : row)),
      );
      setPauseError(
        err instanceof Error ? err.message : 'Не удалось изменить паузу',
      );
    } finally {
      setPauseBusy(false);
    }
  }

  async function toggleBan() {
    if (!selected || banBusy) return;
    const dialog = selected;
    const next = !dialog.isBanned;
    pendingBan.current = { id: dialog.id, isBanned: next };
    setBanBusy(true);
    setDialogs(rows =>
      rows.map(row => (row.id === dialog.id ? { ...row, isBanned: next } : row)),
    );
    try {
      const updated = await api.banDialog(dialog.id, next);
      pendingBan.current = null;
      setDialogs(rows =>
        rows.map(row => (row.id === dialog.id ? { ...row, ...updated } : row)),
      );
      await refreshList();
    } catch (err) {
      pendingBan.current = null;
      setDialogs(rows =>
        rows.map(row =>
          row.id === dialog.id ? { ...row, isBanned: dialog.isBanned } : row,
        ),
      );
      throw err;
    } finally {
      setBanBusy(false);
    }
  }

  function requestBanToggle() {
    if (!selected || banBusy) return;
    if (selected.isBanned) {
      setBanError('');
      void toggleBan().catch(err => {
        setBanError(
          err instanceof Error ? err.message : 'Не удалось изменить блокировку',
        );
      });
      return;
    }
    setBanError('');
    setBanConfirmOpen(true);
  }

  async function send(text: string, options?: { fromDraft?: boolean }) {
    if (!selected) return;
    let settings = selectedAgent;
    if (!settings) {
      try {
        settings = await api.agent(selected.agentId);
        setSelectedAgent(settings);
      } catch {
        settings = null;
      }
    }
    const isCopilot = settings?.replyMode === 'copilot';
    const pauseOnSend =
      !isCopilot && settings?.pauseConfig?.userIntervention === true;
    const before = {
      isPaused: selected.isPaused,
      pauseReason: selected.pauseReason,
      pausedAt: selected.pausedAt,
    };
    if (pauseOnSend) {
      const pausedAt = new Date().toISOString();
      pendingPause.current = {
        id: selected.id,
        isPaused: true,
        pauseReason: 'OPERATOR_INTERVENTION',
        pausedAt,
      };
      setDialogs(rows =>
        rows.map(row =>
          row.id === selected.id
            ? {
                ...row,
                isPaused: true,
                pauseReason: 'OPERATOR_INTERVENTION',
                pausedAt,
              }
            : row,
        ),
      );
    }
    try {
      await api.sendMessage(selected.id, text, {
        fromDraft: options?.fromDraft,
      });
      if (options?.fromDraft) {
        setDialogs(rows =>
          rows.map(r =>
            r.id === selected.id
              ? { ...r, aiDraft: null, aiDraftAt: null }
              : r,
          ),
        );
      }
    } catch (err) {
      if (pauseOnSend && err instanceof ApiError && err.status === 502) {
        await refreshList();
      } else if (pauseOnSend) {
        pendingPause.current = null;
        setDialogs(rows =>
          rows.map(row => (row.id === selected.id ? { ...row, ...before } : row)),
        );
      }
      throw err;
    }
    await Promise.all([refreshMessages(), refreshList()]);
  }

  async function handleRegenerateDraft() {
    if (!selected) return;
    const res = await api.regenerateDraft(selected.id);
    setDialogs(rows =>
      rows.map(r =>
        r.id === selected.id
          ? { ...r, aiDraft: res.aiDraft, aiDraftAt: res.aiDraftAt }
          : r,
      ),
    );
  }

  async function handleDeleteDraft() {
    if (!selected) return;
    await api.deleteDraft(selected.id);
    setDialogs(rows =>
      rows.map(r =>
        r.id === selected.id
          ? { ...r, aiDraft: null, aiDraftAt: null }
          : r,
      ),
    );
  }

  async function retryMessage(message: Message) {
    await send(message.content);
  }

  return (
    <div className="relative flex h-full min-h-0 min-w-0">
      <div
        className={`${
          id ? 'hidden md:flex' : 'flex'
        } w-full min-w-0 flex-col md:w-[320px] md:shrink-0`}
      >
        {listError && dialogs.length > 0 && (
          <div
            role="status"
            className="bg-warning px-4 py-1 text-xs text-warning-dark"
          >
            Нет связи с сервером
          </div>
        )}
        <DialogList
          dialogs={dialogs}
          counts={counts}
          selectedId={id}
          onSelect={value => selectDialog(value)}
          status={status}
          onStatusChange={nextStatus => updateFilters({ status: nextStatus })}
          assignee={assigneeParam}
          onAssigneeChange={assignee => updateFilters({ assignee })}
          agentId={agentId}
          onAgentChange={nextAgent => updateFilters({ agentId: nextAgent })}
          agents={agents}
          teamMembers={teamMembers}
          searchQuery={queryParam}
          onSearchChange={q => updateFilters({ q })}
          onResetFilters={resetFilters}
          loading={listLoading}
          error={listError}
          onRetry={() => void loadFullList()}
          hasMore={hasMore}
          loadingMore={loadingMore}
          onLoadMore={() => void handleLoadMore()}
          selectionMode={selectionMode}
          onToggleSelectionMode={handleToggleSelectionMode}
          selectedBulkIds={selectedBulkIds}
          onToggleBulkSelect={handleToggleBulkSelect}
          onSelectAllLoaded={handleSelectAllLoaded}
          onBulkAction={handleBulkAction}
          bulkBusy={bulkBusy}
          bulkStatusMessage={bulkStatusMessage}
        />
      </div>

      <div
        className={`${
          id ? 'flex' : 'hidden md:flex'
        } min-h-0 min-w-0 flex-1 flex-col`}
      >
        {(listError || messagesError) &&
          (dialogs.length > 0 || messages.length > 0) && (
            <div
              role="status"
              className="bg-warning px-4 py-1 text-xs text-warning-dark"
            >
              Нет связи с сервером
            </div>
          )}
        {(pauseError || banError) && (
          <div
            role="alert"
            className="bg-error px-4 py-2 text-sm text-error-dark"
          >
            {pauseError || banError}
          </div>
        )}
        {selected ? (
          <ChatView
            dialog={selected}
            messages={messages}
            functionCalls={functionCalls}
            loading={messagesLoading}
            error={messagesError}
            onRetry={() => void refreshMessages()}
            onPause={() => void togglePause()}
            pauseBusy={pauseBusy}
            onSend={send}
            onRegenerateDraft={handleRegenerateDraft}
            onDeleteDraft={handleDeleteDraft}
            onRetryMessage={retryMessage}
            autoResumeHours={selectedAgent?.pauseConfig?.autoResumeHours ?? 0}
            pauseOnOperatorMessage={
              selectedAgent?.replyMode !== 'copilot' &&
              selectedAgent?.pauseConfig?.userIntervention === true
            }
            onBack={() => selectDialog(null)}
            onDetails={() => {
              triggerRef.current = document.activeElement as HTMLElement;
              setDetailsOpen(true);
            }}
          />
        ) : (
          <div className="flex flex-1 items-center justify-center p-4 text-sm text-secondary">
            {id && listLoading
              ? 'Загрузка диалога…'
              : id
              ? 'Диалог не найден'
              : 'Выберите диалог слева'}
            {id && (
              <Button
                variant="ghost"
                className="ml-3 md:hidden"
                onClick={() => selectDialog(null)}
              >
                ← Назад
              </Button>
            )}
          </div>
        )}
      </div>

      {selected && isDesktop && (
        <aside
          aria-label="Карточка диалога"
          className="w-[280px] shrink-0 border-l border-border bg-surface"
        >
          <DialogDetails
            dialog={selected}
            agent={selectedAgent}
            messageCount={messages.length}
            autoResumeHours={selectedAgent?.pauseConfig?.autoResumeHours ?? 0}
            banBusy={banBusy}
            onToggleBan={requestBanToggle}
          />
        </aside>
      )}

      {selected && detailsOpen && !isDesktop && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-ink/40 xl:hidden"
          onClick={() => setDetailsOpen(false)}
        >
          <aside
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-label="О диалоге"
            onClick={event => event.stopPropagation()}
            className="h-full w-full max-w-[320px] overflow-y-auto bg-surface"
          >
            <div className="flex justify-end px-4 pt-3">
              <button
                ref={closeRef}
                type="button"
                aria-label="Закрыть карточку диалога"
                className="flex h-11 w-11 items-center justify-center rounded-control border border-field"
                onClick={() => setDetailsOpen(false)}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <DialogDetails
              dialog={selected}
              agent={selectedAgent}
              messageCount={messages.length}
              autoResumeHours={selectedAgent?.pauseConfig?.autoResumeHours ?? 0}
              banBusy={banBusy}
              onToggleBan={requestBanToggle}
            />
          </aside>
        </div>
      )}

      {selected && (
        <ConfirmDialog
          open={banConfirmOpen}
          title="Заблокировать клиента?"
          description={
            'ИИ и оператор перестанут получать сообщения ' +
            'этого клиента'
          }
          confirmLabel="Заблокировать"
          busyLabel="Блокировка…"
          onOpenChange={setBanConfirmOpen}
          onConfirm={toggleBan}
        />
      )}
    </div>
  );
}

export default function DialogsPage() {
  return (
    <Suspense
      fallback={
        <p className="p-6 text-sm text-secondary">Загрузка диалогов…</p>
      }
    >
      <DialogsScreen />
    </Suspense>
  );
}
