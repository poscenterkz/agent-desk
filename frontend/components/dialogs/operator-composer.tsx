'use client';

import { useState, type FormEvent, type KeyboardEvent } from 'react';
import { Send } from 'lucide-react';
import { Button, Textarea } from '@/components/ui';

export function OperatorComposer({ onSend, pauseOnSend, disabled = false }: {
  onSend: (text: string) => Promise<void>;
  pauseOnSend: boolean;
  disabled?: boolean;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function send() {
    if (disabled || !text.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      await onSend(text);
      setText('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось отправить сообщение');
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void send();
  }

  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2 border-t border-border bg-surface px-4 py-4 sm:px-6">
      {error && <p role="alert" className="text-xs text-error-ink">{error}</p>}
      <div className="flex items-end gap-2">
        <label className="min-w-0 flex-1">
          <span className="sr-only">Ответ оператора</span>
          <Textarea rows={2} placeholder="Ответить клиенту от имени оператора"
            value={text} disabled={busy || disabled}
            onChange={event => setText(event.target.value)} onKeyDown={keyDown} />
        </label>
        <Button type="submit" aria-label="Отправить" disabled={disabled || busy || !text.trim()}>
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
