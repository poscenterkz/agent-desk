'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { cn } from '@/components/ui/cn';

// The closing block: the panel's own "new workspace" step, already open.
// Its button carries the typed company name into sign-up.

export function CtaDialog() {
  const router = useRouter();
  const [org, setOrg] = useState('Дента Плюс');
  const [mode, setMode] = useState<'auto' | 'copilot'>('auto');

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const params = new URLSearchParams({ mode: 'register', org: org.trim() || 'Моя компания' });
    router.push(`/login?${params.toString()}`);
  }

  return (
    <form
      onSubmit={submit}
      data-ui
      // taste-skill-ignore: the open dialog floats above the page
      className="w-full max-w-[440px] rounded-lg bg-white p-6 text-ink shadow-[0_24px_60px_rgba(10,61,48,0.35)]"
      aria-labelledby="cta-dialog-title"
    >
      <h3 id="cta-dialog-title" className="text-[18px] font-extrabold">Новое рабочее пространство</h3>
      <label htmlFor="cta-org" className="mt-5 block text-[13px] font-semibold text-tertiary">
        Название компании
      </label>
      <input
        id="cta-org"
        value={org}
        maxLength={120}
        onChange={e => setOrg(e.target.value)}
        className="mt-1.5 w-full rounded-md border border-[#CDD2D9] px-3 py-2.5 text-[15px] focus:border-accent
          focus:outline-none"
      />
      <p className="mt-5 text-[13px] font-semibold text-tertiary" id="cta-mode-label">Как агент начнёт работу</p>
      <div className="mt-1.5 grid grid-cols-2 rounded-md bg-[#F5F6F8] p-1" role="radiogroup" aria-labelledby="cta-mode-label">
        {([
          ['auto', 'Отвечает сам'],
          ['copilot', 'Готовит черновики'],
        ] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={mode === value}
            onClick={() => setMode(value)}
            className={cn(
              'rounded px-3 py-2 text-[14px] font-semibold transition-colors',
              mode === value ? 'bg-white text-ink' : 'text-secondary hover:text-ink',
            )}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="mt-2 text-[13px] leading-snug text-secondary">
        {mode === 'auto'
          ? 'Агент сразу ведёт диалоги, вы подключаетесь когда нужно.'
          : 'Агент пишет черновик, оператор проверяет и отправляет.'}
      </p>
      <button
        type="submit"
        className="mt-6 flex min-h-[52px] w-full items-center justify-center rounded-md bg-accent text-[16px] font-bold
          text-white transition-colors hover:bg-accent-hover active:scale-[0.99]"
      >
        Создать агента
      </button>
    </form>
  );
}
