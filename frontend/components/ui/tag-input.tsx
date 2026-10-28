'use client';

import { useId, useState, type KeyboardEvent } from 'react';

type TagInputProps = {
  value: string[];
  onChange: (value: string[]) => void;
  label: string;
  placeholder?: string;
};

export function TagInput({ value, onChange, label, placeholder }: TagInputProps) {
  const [draft, setDraft] = useState('');
  const [message, setMessage] = useState('');
  const messageId = useId();

  function addTag() {
    const phrase = draft.trim();
    if (!phrase) {
      setDraft('');
      return;
    }
    if (phrase.length > 100) {
      setMessage('Фраза не должна превышать 100 символов');
      return;
    }
    const duplicate = value.some(tag =>
      tag.trim().toLocaleLowerCase('ru') === phrase.toLocaleLowerCase('ru'),
    );
    if (duplicate) {
      setDraft('');
      setMessage('');
      return;
    }
    if (value.length >= 50) {
      setMessage('Можно добавить не более 50 фраз');
      return;
    }
    onChange([...value, phrase]);
    setDraft('');
    setMessage('');
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      addTag();
    } else if (event.key === 'Backspace' && draft === '' && value.length) {
      event.preventDefault();
      onChange(value.slice(0, -1));
      setMessage('');
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex min-h-11 flex-wrap items-center gap-1.5 rounded-control border border-field
        bg-surface p-1.5 focus-within:outline focus-within:outline-2 focus-within:outline-accent">
        {value.map((phrase, index) => (
          <span
            key={`${index}-${phrase}`}
            className="inline-flex max-w-full items-center gap-1 rounded-control bg-background pl-2 text-xs"
          >
            <span className="break-words">{phrase}</span>
            <button
              type="button"
              aria-label={`Удалить фразу ${phrase}`}
              onClick={() => {
                onChange(value.filter((_, itemIndex) => itemIndex !== index));
                setMessage('');
              }}
              className="flex h-8 w-8 shrink-0 items-center justify-center text-secondary hover:text-ink"
            >
              ×
            </button>
          </span>
        ))}
        <input
          type="text"
          aria-label={label}
          aria-describedby={message ? messageId : undefined}
          value={draft}
          placeholder={placeholder || 'Введите фразу и нажмите Enter'}
          onChange={event => {
            setDraft(event.target.value);
            setMessage('');
          }}
          onKeyDown={onKeyDown}
          className="min-w-[8ch] flex-1 bg-transparent px-2 py-2 text-sm text-ink outline-none"
        />
      </div>
      <p className="text-xs text-secondary">{value.length}/50 фраз · до 100 символов каждая</p>
      {message && (
        <p id={messageId} role="alert" className="text-xs text-error-ink">
          {message}
        </p>
      )}
    </div>
  );
}
