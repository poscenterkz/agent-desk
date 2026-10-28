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
import type { Agent, Dialog, FunctionCall, Message } from '@/lib/types';

function DialogsScreen() {
  const router = useRouter();
  const search = useSearchParams();
  const id = search.get('id');
  const agentId = search.get('agentId');
  const filterParam = search.get('filter') as 'all' | 'paused' | 'banned' | null;
  const [dialogs, setDialogs] = useState<Dialog[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [functionCalls, setFunctionCalls] = useState<FunctionCall[]>([]);
  const [listLoading, setListLoading] = useState(true);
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
  const [agentName, setAgentName] = useState('');
  const [selectedAgent, setSelectedAgent] = useState<Agent | null>(null);
  const currentId = useRef(id);
  const panelRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const pendingPause = useRef<{
    id: string;
    isPaused: boolean;
    pauseReason: Dialog['pauseReason'];
    pausedAt: string | null;
  } | null>(null);
  const pendingBan = useRef<{ id: string; isBanned: boolean } | null>(null);
  currentId.current = id;
  const selected = dialogs.find(dialog => dialog.id === id);

  const replaceParam = useCallback((key: 'id' | 'agentId', value: string | null) => {
    const params = new URLSearchParams(search.toString());
    if (value) params.set(key, value);
    else params.delete(key);
    const query = params.toString();
    router.replace(query ? `/dashboard/dialogs?${query}` : '/dashboard/dialogs', { scroll: false });
  }, [router, search]);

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
    if (!agentId) {
      setAgentName('');
      return;
    }
    let cancelled = false;
    setAgentName('Загрузка…');
    api.agent(agentId).then(agent => {
      if (!cancelled) setAgentName(agent.name);
    }).catch(() => {
      if (!cancelled) setAgentName(agentId);
    });
    return () => { cancelled = true; };
  }, [agentId]);


  useEffect(() => {
    setSelectedAgent(null);
    if (!selected?.agentId) return;
    let cancelled = false;
    api.agent(selected.agentId).then(agent => {
      if (!cancelled) setSelectedAgent(agent);
    }).catch(() => {
      if (!cancelled) setSelectedAgent(null);
    });
    return () => { cancelled = true; };
  }, [selected?.agentId]);

  useEffect(() => {
    if (!detailsOpen) return;
    closeRef.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setDetailsOpen(false);
      }
      if (event.key !== 'Tab') return;
      const focusable = Array.from(panelRef.current?.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), ' +
        'textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ) || []).filter(element => element.getClientRects().length > 0);
      if (!focusable.length) {
        event.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || !panelRef.current?.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey &&
        (document.activeElement === last || !panelRef.current?.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (triggerRef.current?.getClientRects().length) triggerRef.current.focus();
    };
  }, [detailsOpen]);

  const fetchList = useCallback(async () => {
    try {
      const result = await api.dialogs();
      const pending = pendingPause.current;
      const actual = pending && result.find(dialog => dialog.id === pending.id);
      if (pending && actual?.isPaused === pending.isPaused) pendingPause.current = null;
      const pendingBanUpdate = pendingBan.current;
      const actualBan = pendingBanUpdate && result.find(dialog => dialog.id === pendingBanUpdate.id);
      if (pendingBanUpdate && actualBan?.isBanned === pendingBanUpdate.isBanned) {
        pendingBan.current = null;
      }
      const remaining = pendingPause.current;
      const remainingBan = pendingBan.current;
      setDialogs(result.map(dialog => {
        const withPause = remaining && dialog.id === remaining.id ? {
          ...dialog,
          isPaused: remaining.isPaused,
          pauseReason: remaining.pauseReason,
          pausedAt: remaining.pausedAt,
        } : dialog;
        return remainingBan && dialog.id === remainingBan.id
          ? { ...withPause, isBanned: remainingBan.isBanned }
          : withPause;
      }));
      setListError('');
    } catch (err) {
      setListError(err instanceof Error ? err.message : 'Не удалось загрузить диалоги');
    } finally {
      setListLoading(false);
    }
  }, []);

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
        const message = err instanceof Error ? err.message :
          'Не удалось загрузить сообщения';
        setMessagesError(message);
      }
    } finally {
      if (currentId.current === id) setMessagesLoading(false);
    }
  }, [id]);

  const refreshList = usePolling(fetchList, 4000, true);
  const refreshMessages = usePolling(fetchMessages, 3000, Boolean(id));
  const filteredDialogs = agentId ? dialogs.filter(dialog => dialog.agentId === agentId) : dialogs;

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
    setDialogs(rows => rows.map(row => row.id === selected.id ? {
      ...row,
      isPaused: next,
      pauseReason: next ? 'MANUAL_OPERATOR' : null,
      pausedAt,
    } : row));
    try {
      await api.pause(selected.id, next);
      await refreshList();
    } catch (err) {
      pendingPause.current = null;
      setDialogs(rows => rows.map(row => row.id === selected.id ? { ...row, ...before } : row));
      setPauseError(err instanceof Error ? err.message : 'Не удалось изменить паузу');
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
    setDialogs(rows => rows.map(row => row.id === dialog.id ? { ...row, isBanned: next } : row));
    try {
      const updated = await api.banDialog(dialog.id, next);
      pendingBan.current = null;
      setDialogs(rows => rows.map(row => row.id === dialog.id ? { ...row, ...updated } : row));
      await refreshList();
    } catch (err) {
      pendingBan.current = null;
      setDialogs(rows => rows.map(row =>
        row.id === dialog.id ? { ...row, isBanned: dialog.isBanned } : row,
      ));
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
        setBanError(err instanceof Error ? err.message : 'Не удалось изменить блокировку');
      });
      return;
    }
    setBanError('');
    setBanConfirmOpen(true);
  }

  async function send(text: string) {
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
    const pauseOnSend = settings?.pauseConfig?.userIntervention === true;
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
      setDialogs(rows => rows.map(row => row.id === selected.id ? {
        ...row,
        isPaused: true,
        pauseReason: 'OPERATOR_INTERVENTION',
        pausedAt,
      } : row));
    }
    try {
      await api.sendMessage(selected.id, text);
    } catch (err) {
      if (pauseOnSend && err instanceof ApiError && err.status === 502) {
        await refreshList();
      } else if (pauseOnSend) {
        pendingPause.current = null;
        setDialogs(rows => rows.map(row => row.id === selected.id ? { ...row, ...before } : row));
      }
      throw err;
    }
    await Promise.all([refreshMessages(), refreshList()]);
  }

  async function retryMessage(message: Message) {
    await send(message.content);
  }

  return (
    <div className="relative flex h-full min-h-0 min-w-0">
      <div className={`${id ? 'hidden md:flex' : 'flex'} w-full min-w-0 flex-col md:w-[320px] md:shrink-0`}>
        {listError && dialogs.length > 0 && (
          <div role="status" className="bg-warning px-4 py-1 text-xs text-warning-dark">
            Нет связи с сервером
          </div>
        )}
        <DialogList
          dialogs={filteredDialogs}
          selectedId={id}
          onSelect={value => replaceParam('id', value)}
          agentId={agentId}
          agentName={agentName}
          onClearAgent={() => replaceParam('agentId', null)}
          loading={listLoading}
          error={listError}
          onRetry={() => void refreshList()}
          initialFilter={filterParam || 'all'}
        />
      </div>
      <div className={`${id ? 'flex' : 'hidden md:flex'} min-h-0 min-w-0 flex-1 flex-col`}>
        {(listError || messagesError) && (dialogs.length > 0 || messages.length > 0) && (
          <div role="status" className="bg-warning px-4 py-1 text-xs text-warning-dark">
            Нет связи с сервером
          </div>
        )}
        {(pauseError || banError) && (
          <div role="alert" className="bg-error px-4 py-2 text-sm text-error-dark">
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
            onRetryMessage={retryMessage}
            autoResumeHours={selectedAgent?.pauseConfig?.autoResumeHours ?? 0}
            pauseOnOperatorMessage={selectedAgent?.pauseConfig?.userIntervention === true}
            onBack={() => replaceParam('id', null)}
            onDetails={() => {
              triggerRef.current = document.activeElement as HTMLElement;
              setDetailsOpen(true);
            }}
          />
        ) : (
          <div className="flex flex-1 items-center justify-center p-4 text-sm text-secondary">
            {id && listLoading ? 'Загрузка диалога…' :
              id ? 'Диалог не найден' : 'Выберите диалог слева'}
            {id && <Button variant="ghost" className="ml-3 md:hidden" onClick={() => replaceParam('id', null)}>
              ← Назад
            </Button>}
          </div>
        )}
      </div>
      {selected && isDesktop && (
        <aside aria-label="Карточка диалога"
          className="w-[280px] shrink-0 border-l border-border bg-surface">
          <DialogDetails
            dialog={selected}
            messageCount={messages.length}
            autoResumeHours={selectedAgent?.pauseConfig?.autoResumeHours ?? 0}
            banBusy={banBusy}
            onToggleBan={requestBanToggle}
          />
        </aside>
      )}
      {selected && detailsOpen && !isDesktop && (
        <div className="fixed inset-0 z-50 flex justify-end bg-ink/40 xl:hidden" onClick={() => setDetailsOpen(false)}>
          <aside ref={panelRef} role="dialog" aria-modal="true" aria-label="О диалоге"
            onClick={event => event.stopPropagation()}
            className="h-full w-full max-w-[320px] overflow-y-auto bg-surface">
            <div className="flex justify-end px-4 pt-3">
              <button ref={closeRef} type="button" aria-label="Закрыть карточку диалога"
                className="flex h-11 w-11 items-center justify-center rounded-control border border-field"
                onClick={() => setDetailsOpen(false)}>
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <DialogDetails
              dialog={selected}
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
          description={'ИИ и оператор перестанут получать сообщения ' +
            'этого клиента'}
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
    <Suspense fallback={<p className="p-6 text-sm text-secondary">Загрузка диалогов…</p>}>
      <DialogsScreen />
    </Suspense>
  );
}
