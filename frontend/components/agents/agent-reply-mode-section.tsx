'use client';

import { Bot, UserCheck } from 'lucide-react';
import type { AgentReplyMode } from '@/lib/types';

interface AgentReplyModeSectionProps {
  value: AgentReplyMode;
  onChange: (value: AgentReplyMode) => void;
  disabled?: boolean;
}

export function AgentReplyModeSection({
  value,
  onChange,
  disabled = false,
}: AgentReplyModeSectionProps) {
  return (
    <section className="flex flex-col gap-3 rounded-panel border border-border bg-surface p-5">
      <div>
        <h2 className="text-sm font-bold text-ink">Режим ответа</h2>
        <p className="text-xs text-secondary">
          {'Выберите, как ИИ будет взаимодействовать '}
          {'с входящими сообщениями'}
        </p>
      </div>

      <div
        role="radiogroup"
        aria-label="Режим ответа агента"
        className="grid gap-3 sm:grid-cols-2"
      >
        <label
          className={
            'flex cursor-pointer items-start gap-3 rounded-control border p-4 transition-colors ' +
            (value === 'auto'
              ? 'border-ink bg-surface shadow-sm ring-1 ring-ink'
              : 'border-border bg-background hover:border-field') +
            (disabled ? ' cursor-not-allowed opacity-60' : '')
          }
        >
          <input
            type="radio"
            name="replyMode"
            value="auto"
            checked={value === 'auto'}
            onChange={() => onChange('auto')}
            disabled={disabled}
            className="mt-1 h-4 w-4 text-accent accent-accent focus:ring-accent"
          />
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <Bot size={16} className="text-ink" aria-hidden="true" />
              <span className="text-xs font-bold text-ink">Автоматически</span>
            </div>
            <p className="text-xs text-secondary">
              {'ИИ отвечает сам без участия человека '}
              {'сразу после сообщения клиента'}
            </p>
          </div>
        </label>

        <label
          className={
            'flex cursor-pointer items-start gap-3 rounded-control border p-4 transition-colors ' +
            (value === 'copilot'
              ? 'border-ink bg-surface shadow-sm ring-1 ring-ink'
              : 'border-border bg-background hover:border-field') +
            (disabled ? ' cursor-not-allowed opacity-60' : '')
          }
        >
          <input
            type="radio"
            name="replyMode"
            value="copilot"
            checked={value === 'copilot'}
            onChange={() => onChange('copilot')}
            disabled={disabled}
            className="mt-1 h-4 w-4 text-accent accent-accent focus:ring-accent"
          />
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <UserCheck size={16} className="text-accent" aria-hidden="true" />
              <span className="text-xs font-bold text-ink">Копилот</span>
            </div>
            <p className="text-xs text-secondary">
              {'ИИ готовит черновик, а оператор '}
              {'проверяет, редактирует и отправляет вручную'}
            </p>
          </div>
        </label>
      </div>
    </section>
  );
}
