'use client';

import { type FormEvent, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { Button, Input, Select, Textarea, buttonClasses } from '@/components/ui';
import type { Agent } from '@/lib/types';

export interface InboundFields {
  agentId: string;
  senderPhone: string;
  senderName: string;
  text: string;
  messageId: string;
}

export function splitFragments(text: string): string[] {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const parts = lines.length >= 3 ? lines : text.trim().split(/\s+/).filter(Boolean);
  if (parts.length < 3) return [];
  const result: string[] = [];
  let offset = 0;
  for (let i = 0; i < 3; i++) {
    const count = Math.ceil((parts.length - offset) / (3 - i));
    result.push(parts.slice(offset, offset + count).join(lines.length >= 3 ? '\n' : ' '));
    offset += count;
  }
  return result;
}

const fieldClass = 'flex min-w-0 flex-col gap-1.5 text-[13px] font-semibold text-tertiary';
const EXAMPLE_TOOL_CALL = '[[call:save_user_data {"name":"Иван","phone":"+79991234567"}]]';

export function InboundForm({ agents, fields, onChange, onSend, busy, loading, error, onRetry }: {
  agents: Agent[];
  fields: InboundFields;
  onChange: (fields: InboundFields) => void;
  onSend: (burst: boolean) => void;
  busy: boolean;
  loading: boolean;
  error: string;
  onRetry: () => void;
}) {
  const fragments = splitFragments(fields.text);
  const selectedAgent = agents.find(agent => agent.id === fields.agentId);
  const valid = Boolean(fields.agentId && fields.senderPhone && fields.text.trim());

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (valid && !busy) onSend(false);
  }

  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (valid && !busy) onSend(false);
    }
  }

  if (loading) {
    return <p className="rounded-card border border-border bg-surface p-6">Загрузка агентов…</p>;
  }
  if (error) {
    return (
      <div role="alert" className="space-y-3 rounded-card border border-border bg-surface p-6">
        <p className="text-sm text-error-ink">{error}</p>
        <Button type="button" variant="ghost" onClick={onRetry}>Повторить</Button>
      </div>
    );
  }
  if (!agents.length) {
    return (
      <div className="space-y-4 rounded-card border border-border bg-surface p-6">
        <p className="text-sm text-secondary">
          Агентов пока нет. Создайте агента,
          чтобы отправить сообщение.
        </p>
        <Link href="/dashboard/agents/new" className={buttonClasses()}>Создать агента</Link>
      </div>
    );
  }

  return (
    <form onSubmit={submit}
      className="flex min-w-0 flex-col gap-[18px] rounded-card border border-border bg-surface p-6">
      <label className={fieldClass}>
        Агент
        <Select value={fields.agentId} disabled={busy}
          onChange={event => onChange({ ...fields, agentId: event.target.value })}>
          {agents.map(agent => (
            <option key={agent.id} value={agent.id}>
              {agent.name} ({agent.bufferSeconds ? `буфер ${agent.bufferSeconds} с` : 'без буфера'}
              {!agent.isActive ? ', выключен' : ''})
            </option>
          ))}
        </Select>
        {selectedAgent?.bufferSeconds === 0 && (
          <span className="text-xs font-normal text-secondary">
            Буфер выключен — каждое сообщение обрабатывается сразу.
            3 фрагмента дадут 3 ответа
          </span>
        )}
      </label>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className={fieldClass}>
          Телефон клиента
          <Input type="tel" inputMode="numeric" required className="font-mono" value={fields.senderPhone}
            disabled={busy} onChange={event => onChange({
              ...fields, senderPhone: event.target.value.replace(/\D/g, ''),
            })} />
        </label>
        <label className={fieldClass}>
          Имя
          <Input value={fields.senderName} disabled={busy}
            onChange={event => onChange({ ...fields, senderName: event.target.value })} />
        </label>
      </div>
      <label className={fieldClass}>
        Сообщение
        <Textarea rows={4} placeholder="Здравствуйте, хочу заказать сайт"
          value={fields.text} disabled={busy}
          onKeyDown={keyDown} onChange={event => onChange({ ...fields, text: event.target.value })} />
      </label>
      <details className="rounded-control border border-border bg-background p-3 text-xs">
        <summary className="cursor-pointer font-semibold text-secondary hover:text-ink">
          Как вызвать функцию в тестовом режиме
        </summary>
        <div className="mt-2 flex flex-col gap-2 text-secondary">
          <p>
            Мок-LLM вызывает функцию по метке в тексте:
          </p>
          <code className="block rounded bg-surface p-2 font-mono text-[11px] text-ink break-all">
            {EXAMPLE_TOOL_CALL}
          </code>
          <div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => onChange({ ...fields, text: EXAMPLE_TOOL_CALL })}
            >
              Вставить пример
            </Button>
          </div>
        </div>
      </details>
      <label className={fieldClass}>
        ID сообщения (необязательно)
        <Input className="font-mono" placeholder="MSG_1001" value={fields.messageId} disabled={busy}
          onChange={event => onChange({ ...fields, messageId: event.target.value })} />
        <span className="text-xs font-normal text-secondary">
          Повторите тот же ID, чтобы проверить защиту от дублей.
        </span>
      </label>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className="flex-1" disabled={busy || !valid}>
          {busy ? 'Отправка…' : 'Отправить'}
        </Button>
        <Button type="button" variant="ghost" className="flex-1" disabled={busy || !valid || !fragments.length}
          aria-describedby={!fragments.length ? 'burst-hint' : undefined} onClick={() => onSend(true)}>
          3 фрагмента подряд
        </Button>
      </div>
      {!fragments.length && (
        <p id="burst-hint" className="text-xs text-secondary">
          Для отправки трёх фрагментов
          введите не менее трёх слов или строк.
        </p>
      )}
    </form>
  );
}
