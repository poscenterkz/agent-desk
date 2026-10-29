'use client';

import { useState, type KeyboardEvent } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Button, Input, Switch } from '@/components/ui';
import { normalizePhone, pluralize } from '@/lib/format';
import type { ReplyFilter } from '@/lib/types';

interface AgentReplyFilterSectionProps {
  value: ReplyFilter;
  onChange: (value: ReplyFilter) => void;
  disabled?: boolean;
  error?: string;
}

export function AgentReplyFilterSection({
  value,
  onChange,
  disabled = false,
  error,
}: AgentReplyFilterSectionProps) {
  const [phoneInput, setPhoneInput] = useState('');
  const [inputError, setInputError] = useState('');

  function handleToggleSkip(skipExistingChats: boolean) {
    onChange({
      ...value,
      skipExistingChats,
    });
  }

  function handleAddNumbers() {
    const rawTokens = phoneInput
      .split(/[\n,;]+/)
      .map(token => token.trim())
      .filter(Boolean);

    if (rawTokens.length === 0) {
      setInputError('Введите номер телефона');
      return;
    }

    const invalidTokens: string[] = [];
    const validNumbers: string[] = [];

    for (const token of rawTokens) {
      const normalized = normalizePhone(token);
      if (!normalized) {
        invalidTokens.push(token);
      } else {
        validNumbers.push(normalized);
      }
    }

    if (invalidTokens.length > 0) {
      if (invalidTokens.length === 1) {
        setInputError(
          `Неверный номер: «${invalidTokens[0]}». ` +
          'Ожидается от 10 до 15 цифр',
        );
      } else {
        const formatted = invalidTokens.map(t => `«${t}»`).join(', ');
        setInputError(
          `Неверные номера: ${formatted}. ` +
          'Ожидается от 10 до 15 цифр',
        );
      }
      return;
    }

    const toAdd: string[] = [];
    let duplicateCount = 0;

    for (const num of validNumbers) {
      if (value.stopList.includes(num) || toAdd.includes(num)) {
        duplicateCount++;
      } else {
        toAdd.push(num);
      }
    }

    if (toAdd.length === 0) {
      setInputError(
        duplicateCount === 1
          ? 'Этот номер уже добавлен в стоп-лист'
          : 'Все указанные номера уже есть в стоп-листе',
      );
      return;
    }

    onChange({
      ...value,
      stopList: [...value.stopList, ...toAdd],
    });
    setPhoneInput('');
    setInputError('');
  }

  function handleRemoveNumber(phone: string) {
    onChange({
      ...value,
      stopList: value.stopList.filter(p => p !== phone),
    });
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleAddNumbers();
    }
  }

  return (
    <section className="flex flex-col gap-4 rounded-panel border border-border bg-surface p-5">
      <div className="flex flex-col gap-1">
        <h2 className="text-sm font-bold text-ink">Кому отвечать</h2>
        <p className="text-xs text-secondary">
          {'Фильтрация входящих сообщений и '}
          {'ограничение аудитории агента'}
        </p>
      </div>

      <div className="flex items-start justify-between gap-4 rounded-control border border-border bg-background p-3.5">
        <div className="flex flex-col gap-1">
          <label
            htmlFor="skip-existing-chats-switch"
            className="cursor-pointer text-[13px] font-semibold text-ink"
          >
            Не отвечать в старых чатах
          </label>
          <p className="text-xs leading-relaxed text-secondary">
            {'Агент молчит в чатах, которые были в WhatsApp '}
            {'до подключения номера. Новые клиенты получают ответ.'}
          </p>
        </div>
        <Switch
          id="skip-existing-chats-switch"
          pressed={value.skipExistingChats}
          onPressedChange={handleToggleSkip}
          disabled={disabled}
          aria-label="Не отвечать в старых чатах"
        />
      </div>

      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <label
            htmlFor="reply-filter-phone-input"
            className="text-[13px] font-semibold text-ink"
          >
            Стоп-лист
          </label>
          <p className="text-xs leading-relaxed text-secondary">
            {'Этим номерам агент не отвечает никогда. '}
            {'Сообщения от них видны в «Диалогах».'}
          </p>
        </div>

        {!disabled && (
          <div className="flex flex-col gap-2">
            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="min-w-0 flex-1">
                <Input
                  id="reply-filter-phone-input"
                  type="text"
                  value={phoneInput}
                  disabled={disabled}
                  placeholder="+7 701 123 45 67 (или несколько через запятую)"
                  onChange={e => {
                    setPhoneInput(e.target.value);
                    if (inputError) setInputError('');
                  }}
                  onKeyDown={handleKeyDown}
                  aria-invalid={Boolean(inputError || error)}
                />
              </div>
              <Button
                type="button"
                variant="ghost"
                disabled={!phoneInput.trim()}
                onClick={handleAddNumbers}
                className="shrink-0"
              >
                <Plus size={16} className="mr-1.5" aria-hidden="true" />
                Добавить
              </Button>
            </div>
            {inputError && (
              <p role="alert" className="text-xs text-error-ink">
                {inputError}
              </p>
            )}
            {error && !inputError && (
              <p role="alert" className="text-xs text-error-ink">
                {error}
              </p>
            )}
          </div>
        )}

        {disabled && error && (
          <p role="alert" className="text-xs text-error-ink">
            {error}
          </p>
        )}

        {value.stopList.length > 0 ? (
          <div className="flex flex-col gap-2 pt-1">
            <span className="text-xs text-secondary">
              В стоп-листе: {value.stopList.length}{' '}
              {pluralize(value.stopList.length, ['номер', 'номера', 'номеров'])}
            </span>
            <ul
              className="flex flex-wrap gap-2"
              aria-label="Номера в стоп-листе"
            >
              {value.stopList.map(phone => (
                <li
                  key={phone}
                  className={
                    'inline-flex items-center gap-1.5 rounded-md ' +
                    'border border-border bg-background px-2.5 py-1 ' +
                    'font-mono text-xs text-ink'
                  }
                >
                  <span>{phone}</span>
                  {!disabled && (
                    <button
                      type="button"
                      onClick={() => handleRemoveNumber(phone)}
                      className={
                        'flex h-5 w-5 items-center justify-center ' +
                        'rounded text-secondary transition-colors ' +
                        'hover:bg-error/10 hover:text-error-ink focus:outline-none'
                      }
                      aria-label={`Удалить ${phone} из стоп-листа`}
                    >
                      <Trash2 size={12} aria-hidden="true" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="text-xs text-secondary">В стоп-листе пока нет номеров</p>
        )}
      </div>
    </section>
  );
}
