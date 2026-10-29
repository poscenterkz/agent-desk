'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { Badge, Button } from '@/components/ui';
import { formatDialogTime, formatMessageDay, pauseExpiry, pauseReasonLabel } from '@/lib/format';
import type { Dialog, FunctionCall, Message } from '@/lib/types';
import { FunctionCallEvent } from './function-call-event';
import { MessageBubble } from './message-bubble';
import { OperatorComposer } from './operator-composer';

export function ChatView({
  dialog,
  messages,
  functionCalls = [],
  loading,
  error,
  onRetry,
  onPause,
  pauseBusy,
  onSend,
  onRegenerateDraft,
  onDeleteDraft,
  onBack,
  onDetails,
  onRetryMessage,
  autoResumeHours,
  pauseOnOperatorMessage,
}: {
  dialog: Dialog;
  messages: Message[];
  functionCalls?: FunctionCall[];
  loading: boolean;
  error: string;
  onRetry: () => void;
  onPause: () => void;
  pauseBusy: boolean;
  onSend: (text: string, options?: { fromDraft?: boolean }) => Promise<void>;
  onRegenerateDraft?: () => Promise<void>;
  onDeleteDraft?: () => Promise<void>;
  onBack: () => void;
  onDetails: () => void;
  onRetryMessage: (message: Message) => Promise<void>;
  autoResumeHours: number;
  pauseOnOperatorMessage: boolean;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);
  const previousId = useRef('');
  const previousKey = useRef('');
  const [newMessages, setNewMessages] = useState(false);

  type TimelineItem =
    | { type: 'message'; id: string; createdAt: string; message: Message }
    | { type: 'call'; id: string; createdAt: string; call: FunctionCall };

  const timeline: TimelineItem[] = [
    ...messages.map(m => ({
      type: 'message' as const,
      id: `m-${m.id}`,
      createdAt: m.createdAt,
      message: m,
    })),
    ...functionCalls.map(c => ({
      type: 'call' as const,
      id: `c-${c.id}`,
      createdAt: c.createdAt,
      call: c,
    })),
  ].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

  const timelineKey = timeline.map(item => item.id).join('|');

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const changedDialog = previousId.current !== dialog.id;
    const changedItems = previousKey.current !== timelineKey;
    if (changedDialog || (changedItems && nearBottom.current)) {
      element.scrollTop = element.scrollHeight;
      nearBottom.current = true;
      setNewMessages(false);
    } else if (changedItems && previousKey.current) {
      setNewMessages(true);
    }
    previousId.current = dialog.id;
    previousKey.current = timelineKey;
  }, [dialog.id, timelineKey]);

  function onScroll() {
    const element = scrollRef.current;
    if (!element) return;
    nearBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight <= 80;
    if (nearBottom.current) setNewMessages(false);
  }

  function scrollToBottom() {
    const element = scrollRef.current;
    if (!element) return;
    element.scrollTop = element.scrollHeight;
    nearBottom.current = true;
    setNewMessages(false);
  }

  return (
    <section aria-label="Переписка" className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border
        bg-surface px-4 py-4 sm:px-6">
        <div className="min-w-0">
          <button type="button" onClick={onBack} className="mb-2 min-h-11 text-sm font-bold text-accent md:hidden">
            ← Назад
          </button>
          <h2 className="break-words text-[17px] font-extrabold">{dialog.clientName || 'Без имени'}</h2>
          <p className="break-all font-mono text-xs text-secondary">
            {dialog.clientPhone} · WhatsApp · {dialog.agent.name}
          </p>
          {dialog.isBanned && (
            <Badge tone="error" className="mt-2">
              Клиент заблокирован
            </Badge>
          )}
          {dialog.lastError && (
            <div className="mt-2 min-w-0">
              <Badge tone="error" className="mb-1.5">
                ИИ не смог ответить · {formatDialogTime(dialog.lastErrorAt)}
              </Badge>
              <p className="max-w-full break-words text-xs text-error-ink" title={dialog.lastError}>
                {dialog.lastError}
              </p>
            </div>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {!dialog.isBanned && (
            <Button
              type="button"
              variant={dialog.isPaused ? 'primary' : 'warn'}
              disabled={pauseBusy}
              onClick={onPause}
            >
              {dialog.isPaused ? 'Вернуть ИИ' : 'Поставить ИИ на паузу'}
            </Button>
          )}
          <Button type="button" variant="ghost" onClick={onDetails} className="xl:hidden">О диалоге</Button>
        </div>
      </header>
      {dialog.isPaused && (
        <div role="status" className="mx-4 mt-3 rounded-control bg-warning px-3.5 py-2.5 text-[13px] text-warning-dark">
          <p>
            ИИ на паузе: {pauseReasonLabel(dialog.pauseReason)}
            {dialog.pausedAt && ` · ${formatDialogTime(dialog.pausedAt)}`}.
            Входящие сохраняются, агент не отвечает.
          </p>
          {autoResumeHours > 0 && dialog.pausedAt && (
            <p>ИИ включится автоматически в
              {` ${pauseExpiry(dialog.pausedAt, autoResumeHours)}.`}</p>
          )}
        </div>
      )}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div ref={scrollRef} onScroll={onScroll}
          className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-5 sm:px-6">
          {loading && <p className="text-sm text-secondary">Загрузка сообщений…</p>}
          {error && !messages.length && !loading && (
            <div role="alert" className="space-y-2 text-sm text-error-ink">
              <p>{error}</p>
              <Button type="button" variant="ghost" onClick={onRetry}>Повторить</Button>
            </div>
          )}
          {!loading && !error && timeline.length === 0 && (
            <p className="text-sm text-secondary">Сообщений пока нет.</p>
          )}
          {timeline.map((item, index) => {
            const day = new Date(item.createdAt).toDateString();
            const previous = index ? new Date(timeline[index - 1].createdAt).toDateString() : null;
            return (
              <div key={item.id} className="contents">
                {day !== previous && (
                  <div className="self-center rounded-full bg-border px-3 py-1 text-xs text-secondary">
                    {formatMessageDay(item.createdAt)}
                  </div>
                )}
                {item.type === 'message' ? (
                  <MessageBubble
                    message={item.message}
                    onRetry={
                      dialog.isBanned ||
                      (item.message.status === 'FAILED' &&
                        messages
                          .slice(messages.findIndex(m => m.id === item.message.id) + 1)
                          .some(
                            nextMessage =>
                              nextMessage.senderType === 'OPERATOR' &&
                              nextMessage.status === 'SENT' &&
                              nextMessage.content === item.message.content,
                          ))
                        ? undefined
                        : onRetryMessage
                    }
                  />
                ) : (
                  <FunctionCallEvent call={item.call} />
                )}
              </div>
            );
          })}
        </div>
        {newMessages && (
          <Button type="button" onClick={scrollToBottom} className="absolute bottom-3 left-1/2 -translate-x-1/2">
            Новые сообщения ↓
          </Button>
        )}
      </div>
      <OperatorComposer
        key={dialog.id}
        onSend={onSend}
        pauseOnSend={pauseOnOperatorMessage}
        disabled={dialog.isBanned}
        aiDraft={dialog.aiDraft}
        aiDraftAt={dialog.aiDraftAt}
        onRegenerateDraft={onRegenerateDraft}
        onDeleteDraft={onDeleteDraft}
      />
    </section>
  );
}
