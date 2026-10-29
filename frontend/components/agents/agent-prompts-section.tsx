'use client';

import { useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Card, ConfirmDialog, Input, Textarea } from '@/components/ui';
import type { AgentPrompt } from '@/lib/types';

const variables = [
  'client_name',
  'client_phone',
  'current_date',
  'current_time',
];

export interface PromptErrorMap {
  [promptId: string]: {
    name?: string;
    content?: string;
  };
}

interface AgentPromptsSectionProps {
  systemPrompt: string;
  prompts: AgentPrompt[];
  onSystemPromptChange: (val: string) => void;
  onPromptsChange: (prompts: AgentPrompt[]) => void;
  activeTabId: string;
  onActiveTabChange: (id: string) => void;
  errors: {
    systemPrompt?: string;
    prompts?: PromptErrorMap;
  };
}

export function AgentPromptsSection({
  systemPrompt,
  prompts,
  onSystemPromptChange,
  onPromptsChange,
  activeTabId,
  onActiveTabChange,
  errors,
}: AgentPromptsSectionProps) {
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const isMain = activeTabId === 'main';
  const currentPromptIndex = prompts.findIndex(p => p.id === activeTabId);
  const currentPrompt =
    currentPromptIndex >= 0 ? prompts[currentPromptIndex] : null;

  function handleAddPrompt() {
    if (prompts.length >= 10) return;
    const randomSuffix =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID().replace(/-/g, '').slice(0, 8)
        : Math.random().toString(36).slice(2, 10);
    const newId = `p_${randomSuffix}`;
    const newPrompt: AgentPrompt = {
      id: newId,
      name: '',
      content: '',
    };
    onPromptsChange([...prompts, newPrompt]);
    onActiveTabChange(newId);
  }

  function handleDeletePrompt() {
    if (!currentPrompt) return;
    onPromptsChange(prompts.filter(p => p.id !== currentPrompt.id));
    onActiveTabChange('main');
    setDeleteConfirmOpen(false);
  }

  function handleInsertVariable(variable: string) {
    const value = `{{${variable}}}`;
    const textarea = textareaRef.current;
    if (!textarea) return;

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;

    if (isMain) {
      const next =
        systemPrompt.slice(0, start) + value + systemPrompt.slice(end);
      onSystemPromptChange(next);
    } else if (currentPrompt) {
      const nextContent =
        currentPrompt.content.slice(0, start) +
        value +
        currentPrompt.content.slice(end);
      const updated = [...prompts];
      updated[currentPromptIndex] = {
        ...currentPrompt,
        content: nextContent,
      };
      onPromptsChange(updated);
    }

    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(start + value.length, start + value.length);
    });
  }

  const currentContent = isMain
    ? systemPrompt
    : currentPrompt?.content || '';

  const currentContentError = isMain
    ? errors.systemPrompt
    : currentPrompt
      ? errors.prompts?.[currentPrompt.id]?.content
      : undefined;

  const currentNameError =
    !isMain && currentPrompt
      ? errors.prompts?.[currentPrompt.id]?.name
      : undefined;

  const headingClass = 'text-[17px] font-extrabold';
  const labelClass =
    'flex min-w-0 flex-col gap-1.5 text-[13px] font-semibold text-tertiary';
  const hintClass = 'text-xs font-normal leading-relaxed text-secondary';
  const chipClass =
    'min-h-8 rounded-md border border-field bg-background px-2.5 font-mono ' +
    'text-xs hover:bg-accent-soft text-ink transition-colors';
  const errorClass = 'text-xs text-error-ink';

  const promptTitle =
    currentPrompt?.name.trim() || 'Без названия';

  return (
    <Card className="flex flex-col gap-[18px]">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className={headingClass}>Промпты</h2>
        <span className={hintClass}>
          {currentContent.length} / 16 000 символов
        </span>
      </div>

      <p className={hintClass}>
        {'Основной промпт используется в начале каждого диалога. ' +
          'На другой промпт агент переключается функцией ' +
          'с действием «Сменить промпт» или вручную оператором ' +
          'в карточке диалога.'}
      </p>

      {/* Tabs navigation */}
      <div className="w-full overflow-x-auto border-b border-border pb-1">
        <div
          role="tablist"
          aria-label="Список промптов"
          className="flex items-center gap-1.5 min-w-max"
        >
          <button
            type="button"
            role="tab"
            aria-selected={isMain}
            onClick={() => onActiveTabChange('main')}
            className={
              'flex min-h-9 items-center gap-1.5 rounded-control px-3 ' +
              'text-xs font-bold transition-colors ' +
              (isMain
                ? 'bg-accent-soft text-accent'
                : 'text-secondary hover:bg-background hover:text-ink') +
              (errors.systemPrompt ? ' border border-error-ink' : '')
            }
          >
            Основной
          </button>

          {prompts.map((p, idx) => {
            const selected = activeTabId === p.id;
            const hasError = Boolean(
              errors.prompts?.[p.id]?.name ||
                errors.prompts?.[p.id]?.content,
            );
            return (
              <button
                key={p.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => onActiveTabChange(p.id)}
                className={
                  'flex min-h-9 items-center gap-1.5 rounded-control px-3 ' +
                  'text-xs font-bold transition-colors ' +
                  (selected
                    ? 'bg-accent-soft text-accent'
                    : 'text-secondary hover:bg-background hover:text-ink') +
                  (hasError ? ' border border-error-ink' : '')
                }
              >
                {p.name.trim() || `Промпт #${idx + 1}`}
              </button>
            );
          })}

          <button
            type="button"
            disabled={prompts.length >= 10}
            title={
              prompts.length >= 10
                ? 'Не больше 10 дополнительных промптов'
                : 'Добавить промпт'
            }
            onClick={handleAddPrompt}
            className={
              'flex min-h-9 items-center gap-1 rounded-control border ' +
              'border-border px-2.5 text-xs font-semibold text-secondary ' +
              'hover:text-ink disabled:opacity-40 ' +
              'disabled:cursor-not-allowed transition-colors'
            }
          >
            <Plus size={14} aria-hidden="true" />
            Промпт
          </button>
        </div>
      </div>

      {/* Tab content */}
      {!isMain && currentPrompt && (
        <div
          className={
            'flex flex-wrap items-end justify-between gap-3 ' +
            'border-b border-border/60 pb-3'
          }
        >
          <label className={`${labelClass} flex-1 max-w-[360px]`}>
            Название промпта
            <Input
              value={currentPrompt.name}
              placeholder="Например, Запись на приём"
              aria-invalid={Boolean(currentNameError)}
              aria-describedby={
                currentNameError ? 'prompt-name-error' : undefined
              }
              onChange={e => {
                const updated = [...prompts];
                updated[currentPromptIndex] = {
                  ...currentPrompt,
                  name: e.target.value,
                };
                onPromptsChange(updated);
              }}
            />
            {currentNameError && (
              <span id="prompt-name-error" role="alert" className={errorClass}>
                {currentNameError}
              </span>
            )}
          </label>

          <button
            type="button"
            onClick={() => setDeleteConfirmOpen(true)}
            className={
              'inline-flex min-h-10 items-center gap-1.5 rounded-control ' +
              'px-3 text-xs font-semibold text-error-ink ' +
              'hover:bg-error transition-colors'
            }
          >
            <Trash2 size={14} aria-hidden="true" />
            Удалить промпт
          </button>
        </div>
      )}

      <label className={labelClass}>
        <span className="sr-only">
          {isMain
            ? 'Текст основного системного промпта'
            : `Текст промпта ${currentPrompt?.name || ''}`}
        </span>
        <Textarea
          ref={textareaRef}
          rows={10}
          value={currentContent}
          aria-invalid={Boolean(currentContentError)}
          aria-describedby={
            currentContentError ? 'prompt-content-error' : undefined
          }
          onChange={e => {
            const nextVal = e.target.value;
            if (isMain) {
              onSystemPromptChange(nextVal);
            } else if (currentPrompt) {
              const updated = [...prompts];
              updated[currentPromptIndex] = {
                ...currentPrompt,
                content: nextVal,
              };
              onPromptsChange(updated);
            }
          }}
        />
        {currentContentError && (
          <span id="prompt-content-error" role="alert" className={errorClass}>
            {currentContentError}
          </span>
        )}
      </label>

      {/* Variables row */}
      <div className="flex flex-col gap-2">
        <span className="text-[13px] font-semibold text-tertiary">
          Переменные — нажмите, чтобы вставить
        </span>
        <div className="flex flex-wrap gap-2">
          {variables.map(variable => (
            <button
              key={variable}
              type="button"
              onClick={() => handleInsertVariable(variable)}
              className={chipClass}
            >
              {`{{${variable}}}`}
            </button>
          ))}
        </div>
      </div>

      <ConfirmDialog
        open={deleteConfirmOpen}
        title="Удалить промпт?"
        description={
          `Вы уверены, что хотите удалить промпт «${promptTitle}»?`
        }
        confirmLabel="Удалить"
        busyLabel="Удаление…"
        onOpenChange={setDeleteConfirmOpen}
        onConfirm={async () => {
          handleDeletePrompt();
        }}
      />
    </Card>
  );
}
