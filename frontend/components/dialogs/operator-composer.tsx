'use client';

import { useState, type FormEvent, type KeyboardEvent } from 'react';
import { ChevronDown, ChevronUp, Loader2, RefreshCw, Send, Trash2 } from 'lucide-react';
import { Button, Textarea } from '@/components/ui';
import { ApiError } from '@/lib/api';

export function OperatorComposer({
  onSend,
  pauseOnSend,
  disabled = false,
  aiDraft,
  aiDraftAt,
  onRegenerateDraft,
  onDeleteDraft,
}: {
  onSend: (text: string, options?: { fromDraft?: boolean }) => Promise<void>;
  pauseOnSend: boolean;
  disabled?: boolean;
  aiDraft?: string | null;
  aiDraftAt?: string | null;
  onRegenerateDraft?: () => Promise<void>;
  onDeleteDraft?: () => Promise<void>;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [isFromDraft, setIsFromDraft] = useState(false);
  const [mobileExpanded, setMobileExpanded] = useState(false);
  const [draftBusy, setDraftBusy] = useState(false);
  const [draftError, setDraftError] = useState('');

  const draftTime = aiDraftAt
    ? new Date(aiDraftAt).toLocaleTimeString('ru-RU', {
        hour: '2-digit',
        minute: '2-digit',
      })
    : '';

  async function send(sendText = text, fromDraft = isFromDraft) {
    if (disabled || !sendText.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      await onSend(sendText, { fromDraft });
      setText('');
      setIsFromDraft(false);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Не удалось отправить сообщение',
      );
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void send();
  }

  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      event.key === 'Enter' &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      void send();
    }
  }

  async function handleRegenerate() {
    if (!onRegenerateDraft || draftBusy) return;
    setDraftBusy(true);
    setDraftError('');
    try {
      await onRegenerateDraft();
    } catch (err) {
      const isLlmError =
        (err instanceof ApiError && (err.status === 502 || err.status === 500)) ||
        (err instanceof Error && (
          err.message.includes('502') ||
          err.message.includes('500') ||
          err.message.toLowerCase().includes('llm') ||
          err.message.toLowerCase().includes('openai') ||
          err.message.toLowerCase().includes('anthropic') ||
          err.message.toLowerCase().includes('gemini') ||
          err.message.toLowerCase().includes('rate limit') ||
          err.message.toLowerCase().includes('api key') ||
          err.message.includes('провайдер')
        ));
      setDraftError(
        isLlmError
          ? 'Ошибка LLM-провайдера: не удалось сгенерировать ответ. ' +
            'Попробуйте ещё раз или ' +
            'выберите другую модель в настройках агента'
          : err instanceof Error ? err.message : 'Ошибка генерации',
      );
    } finally {
      setDraftBusy(false);
    }
  }

  async function handleDelete() {
    if (!onDeleteDraft || draftBusy) return;
    setDraftBusy(true);
    setDraftError('');
    try {
      await onDeleteDraft();
    } catch (err) {
      setDraftError(
        err instanceof Error ? err.message : 'Не удалось удалить',
      );
    } finally {
      setDraftBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      className="flex flex-col gap-2 border-t border-border bg-surface px-4 py-4 sm:px-6"
    >
      {(aiDraft || draftError) && (
        <div className="flex flex-col gap-2 rounded-card border border-info bg-info/10 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-ink">
              Черновик ИИ {draftTime ? `· ${draftTime}` : ''}
            </span>
            {aiDraft && (
              <button
                type="button"
                onClick={() => setMobileExpanded(prev => !prev)}
                className="flex items-center gap-1 text-xs text-secondary hover:text-ink md:hidden"
              >
                <span>{mobileExpanded ? 'Скрыть' : 'Показать'}</span>
                {mobileExpanded ? (
                  <ChevronUp size={14} aria-hidden="true" />
                ) : (
                  <ChevronDown size={14} aria-hidden="true" />
                )}
              </button>
            )}
          </div>

          <div className={`${!aiDraft || mobileExpanded ? 'flex' : 'hidden'} flex-col gap-2 md:flex`}>
            {aiDraft && (
              <p className="whitespace-pre-line text-xs text-ink">{aiDraft}</p>
            )}
            {draftError && (
              <span role="alert" className="break-words text-xs text-error-ink">
                {draftError}
              </span>
            )}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {aiDraft && (
                <>
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-7 px-2 text-xs"
                    disabled={draftBusy || busy}
                    onClick={() => {
                      setText(aiDraft);
                      setIsFromDraft(true);
                    }}
                  >
                    Вставить в поле
                  </Button>
                  <Button
                    type="button"
                    className="h-7 px-2.5 text-xs"
                    disabled={draftBusy || busy}
                    onClick={() => void send(aiDraft, true)}
                  >
                    Отправить как есть
                  </Button>
                </>
              )}
              {onRegenerateDraft && (
                <Button
                  type="button"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  disabled={draftBusy || busy}
                  onClick={() => void handleRegenerate()}
                >
                  {draftBusy ? (
                    <Loader2 size={13} className="mr-1 animate-spin" aria-hidden="true" />
                  ) : (
                    <RefreshCw size={13} className="mr-1" aria-hidden="true" />
                  )}
                  {aiDraft ? 'Перегенерировать' : 'Сгенерировать черновик'}
                </Button>
              )}
              {aiDraft && onDeleteDraft && (
                <button
                  type="button"
                  disabled={draftBusy || busy}
                  onClick={() => void handleDelete()}
                  className="p-1 text-secondary hover:text-error-ink"
                  aria-label="Удалить черновик"
                >
                  <Trash2 size={14} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {!aiDraft && !draftError && onRegenerateDraft && (
        <div className="flex items-center">
          <Button
            type="button"
            variant="ghost"
            className="h-7 px-2 text-xs text-secondary hover:text-ink"
            disabled={draftBusy || busy || disabled}
            onClick={() => void handleRegenerate()}
          >
            {draftBusy ? (
              <Loader2 size={13} className="mr-1 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw size={13} className="mr-1" aria-hidden="true" />
            )}
            Сгенерировать черновик
          </Button>
        </div>
      )}

      {error && <p role="alert" className="text-xs text-error-ink">{error}</p>}
      <div className="flex items-end gap-2">
        <label className="min-w-0 flex-1">
          <span className="sr-only">Ответ оператора</span>
          <Textarea
            rows={2}
            placeholder="Ответить клиенту от имени оператора"
            value={text}
            disabled={busy || disabled}
            onChange={event => {
              setText(event.target.value);
              if (isFromDraft && !event.target.value) {
                setIsFromDraft(false);
              }
            }}
            onKeyDown={keyDown}
          />
        </label>
        <Button
          type="submit"
          aria-label="Отправить"
          disabled={disabled || busy || !text.trim()}
        >
          <Send size={18} aria-hidden="true" />
        </Button>
      </div>
      <p className="text-xs text-secondary">
        {disabled
          ? 'Клиент заблокирован — отправка недоступна'
          : pauseOnSend
          ? 'Ваше сообщение поставит ИИ на паузу ' +
            'и отменит его запланированные ответы'
          : 'Сообщение отправится клиенту от имени оператора'}
      </p>
    </form>
  );
}
