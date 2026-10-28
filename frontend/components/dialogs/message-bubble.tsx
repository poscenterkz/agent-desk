'use client';

import { useState } from 'react';
import { Button } from '@/components/ui';
import { pluralize } from '@/lib/format';
import type { Message } from '@/lib/types';

const authors = { CLIENT: 'Клиент', AGENT: 'ИИ', OPERATOR: 'Оператор' };

export function MessageBubble({ message, onRetry }: {
  message: Message;
  onRetry?: (message: Message) => Promise<void>;
}) {
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState('');
  const client = message.senderType === 'CLIENT';
  const color = client ? 'border border-border bg-surface text-ink rounded-bl-sm' :
    message.senderType === 'AGENT' ? 'bg-accent-soft text-accent-ink rounded-br-sm' :
      'bg-ink text-background rounded-br-sm';
  const time = new Date(message.createdAt).toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
  });
  const pending = message.status === 'PENDING';
  const failed = message.status === 'FAILED';

  async function retry() {
    if (!onRetry || retrying) return;
    setRetrying(true);
    setRetryError('');
    try {
      await onRetry(message);
    } catch (err) {
      setRetryError(err instanceof Error ? err.message : 'Не удалось повторить отправку');
    } finally {
      setRetrying(false);
    }
  }

  return (
    <div className={`flex max-w-[85%] flex-col gap-1 sm:max-w-[70%] ${
      client ? 'self-start' : 'self-end items-end'
    }`}>
      <span className="text-xs font-bold text-secondary">{authors[message.senderType]} · {time}</span>
      <div className={`max-w-full whitespace-pre-line break-words rounded-card px-3.5 py-2.5 text-sm ${
        color
      } ${pending ? 'opacity-60' : ''}`}>
        {message.content}
      </div>
      {message.senderType === 'AGENT' &&
        typeof message.tokensUsed === 'number' &&
        message.tokensUsed > 0 && (
          <span className="text-[11px] text-secondary">
            {message.tokensUsed}{' '}
            {pluralize(message.tokensUsed, ['токен', 'токена', 'токенов'])}
          </span>
        )}
      {pending && <span role="status" className="text-xs text-secondary">Отправка…</span>}
      {failed && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-error-ink">
          <span>Не доставлено</span>
          {onRetry && (
            <Button type="button" size="sm" variant="ghost" disabled={retrying} onClick={() => void retry()}>
              {retrying ? 'Отправка…' : 'Повторить'}
            </Button>
          )}
          {retryError && <span role="alert">{retryError}</span>}
        </div>
      )}
    </div>
  );
}
