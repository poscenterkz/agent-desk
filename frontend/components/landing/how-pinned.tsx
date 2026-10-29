'use client';

import { useEffect, useRef, useState } from 'react';
import { cn } from '@/components/ui/cn';

// Three statements scroll past one pinned fragment of the panel, which changes state with them.

const STEPS = [
  {
    title: 'Подключите номер по QR-коду.',
    text: 'WhatsApp → Связанные устройства → сканируете код. Телефон остаётся у вас и работает как раньше.',
  },
  {
    title: 'Затем расскажите агенту о бизнесе.',
    text: 'Правила общения своими словами, прайс и документы. Агент отвечает строго по ним.',
  },
  {
    title: 'Включите — и он начнёт отвечать.',
    text: 'Все диалоги в одной ленте: видно, где отвечает ИИ, где ждут человека, где пауза.',
  },
];

// A fixed 21×21 pattern so the code looks like a code and never changes between renders.
const QR = Array.from({ length: 21 * 21 }, (_, i) => {
  const x = i % 21;
  const y = Math.floor(i / 21);
  const finder = (cx: number, cy: number) => {
    const dx = x - cx;
    const dy = y - cy;
    if (dx < 0 || dy < 0 || dx > 6 || dy > 6) return null;
    const edge = dx === 0 || dy === 0 || dx === 6 || dy === 6;
    const core = dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4;
    return edge || core;
  };
  const f = finder(0, 0) ?? finder(14, 0) ?? finder(0, 14);
  if (f !== null) return f;
  return ((x * 7 + y * 13 + x * y) % 5) < 2;
});

function QrState() {
  return (
    <div className="flex h-full flex-col gap-4 p-6">
      <div className="flex items-center justify-between">
        <p className="text-[15px] font-bold text-ink">WhatsApp</p>
        <span className="flex items-center gap-1.5 rounded-full bg-[#FCF1E1] px-2.5 py-1 text-[13px] font-semibold
          text-[#8A4B05]">
          <span className="h-2 w-2 rounded-full bg-[#C27A0E]" /> Ожидает сканирования
        </span>
      </div>
      <div className="flex rounded-md border border-[#E3E6EB] text-[13px] font-semibold">
        <span className="flex-1 border-b-2 border-accent py-2 text-center text-accent">QR-код</span>
        <span className="flex-1 py-2 text-center text-secondary">По номеру телефона</span>
      </div>
      <div className="grid flex-1 place-items-center">
        <div className="grid grid-cols-[repeat(21,1fr)] gap-0 bg-white p-3" style={{ width: 210, height: 210 }}>
          {QR.map((on, i) => (
            <span key={i} className={on ? 'bg-ink' : 'bg-white'} />
          ))}
        </div>
      </div>
      <p className="text-[13px] leading-snug text-secondary">
        Откройте WhatsApp → Связанные устройства → Привязка устройства и наведите камеру на код.
      </p>
    </div>
  );
}

function SetupState() {
  return (
    <div className="flex h-full flex-col gap-4 p-6 text-[13px]">
      <p className="text-[15px] font-bold text-ink">Администратор клиники</p>
      <div>
        <p className="mb-1.5 font-semibold text-tertiary">Основной промпт</p>
        <div className="rounded-md border border-[#CDD2D9] bg-white p-3 leading-relaxed text-ink">
          Ты администратор стоматологии «Дента Плюс» в Алматы. Отвечай коротко и тепло, на «вы».
          Цены называй только из прайса. Если спрашивают про боль после лечения — сразу передавай администратору.
        </div>
      </div>
      <div>
        <p className="mb-1.5 font-semibold text-tertiary">База знаний</p>
        <div className="flex items-center justify-between rounded-md bg-[#F5F6F8] px-3 py-2.5">
          <span className="font-semibold text-ink">Прайс 2026.txt</span>
          <span className="tabular-nums text-secondary">42 позиции</span>
        </div>
        <div className="mt-1.5 flex items-center justify-between rounded-md bg-[#E6F2EE] px-3 py-2.5">
          <span className="font-semibold text-ink">Врачи и график.md</span>
          <span className="text-accent">загружается…</span>
        </div>
      </div>
      <div className="mt-auto grid grid-cols-2 gap-3">
        <div>
          <p className="mb-1.5 font-semibold text-tertiary">Модель</p>
          <div className="rounded-md border border-[#CDD2D9] bg-white px-3 py-2 text-ink">GPT-4o mini · быстрая</div>
        </div>
        <div>
          <p className="mb-1.5 font-semibold text-tertiary">Режим</p>
          <div className="rounded-md border border-[#CDD2D9] bg-white px-3 py-2 text-ink">Отвечает сам</div>
        </div>
      </div>
    </div>
  );
}

const DIALOGS = [
  { name: 'Айгерим', text: 'ок, спасибо, подумаю', state: 'ИИ отвечает', tone: 'ok', time: '11:05' },
  { name: 'Марина', text: 'Мне поставили коронку и она…', state: 'Ждёт человека', tone: 'warn', time: '13:20' },
  { name: 'Ерлан', text: 'Записала: сегодня, 16:40…', state: 'ИИ отвечает', tone: 'ok', time: '09:15' },
  { name: '+7 701 448 21 09', text: 'А в воскресенье работаете?', state: 'ИИ печатает', tone: 'ok', time: '13:31' },
  { name: 'Данияр', text: 'Давайте в четверг вечером', state: 'Пауза · оператор', tone: 'muted', time: 'вчера' },
];

function InboxState() {
  return (
    <div className="flex h-full flex-col text-[13px]">
      <div className="flex gap-2 px-6 pb-3 pt-6">
        <span className="rounded-full bg-ink px-3 py-1 font-semibold text-white">Все · 5</span>
        <span className="rounded-full bg-[#FCF1E1] px-3 py-1 font-semibold text-[#8A4B05]">Ждут человека · 1</span>
        <span className="rounded-full bg-[#F5F6F8] px-3 py-1 font-semibold text-secondary">Мои</span>
      </div>
      <ul className="flex-1">
        {DIALOGS.map((d, i) => (
          <li
            key={d.name}
            className={cn('flex items-start gap-3 px-6 py-3', i === 1 && 'bg-[#F5F6F8]')}
          >
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#E6F2EE] font-bold text-accent">
              {d.name.slice(0, 1)}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex justify-between gap-2">
                <span className="truncate text-[14px] font-bold text-ink">{d.name}</span>
                <span className="shrink-0 tabular-nums text-secondary">{d.time}</span>
              </span>
              <span className="block truncate text-secondary">{d.text}</span>
              <span
                className={cn(
                  'mt-1 inline-block rounded px-1.5 py-0.5 text-[12px] font-semibold',
                  d.tone === 'ok' && 'bg-[#E6F2EE] text-accent',
                  d.tone === 'warn' && 'bg-[#FCF1E1] text-[#8A4B05]',
                  d.tone === 'muted' && 'bg-[#F5F6F8] text-secondary',
                )}
              >
                {d.state}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const STATES = [QrState, SetupState, InboxState];

export function HowPinned() {
  const [active, setActive] = useState(0);
  const blocks = useRef<(HTMLDivElement | null)[]>([]);

  useEffect(() => {
    const io = new IntersectionObserver(
      entries => {
        entries.forEach(e => {
          if (e.isIntersecting) setActive(Number((e.target as HTMLElement).dataset.step));
        });
      },
      { rootMargin: '-45% 0px -45% 0px' },
    );
    blocks.current.forEach(b => b && io.observe(b));
    return () => io.disconnect();
  }, []);

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      <div className="lg:col-span-5">
        <h2 className="mb-2 text-[clamp(32px,3.4vw,48px)] font-extrabold leading-[1.05] tracking-[-0.03em]" data-reveal>
          Запуск за вечер
        </h2>
        {STEPS.map((s, i) => (
          <div
            key={s.title}
            ref={el => {
              blocks.current[i] = el;
            }}
            data-step={i}
            className="flex min-h-[60svh] flex-col justify-center lg:min-h-[80vh]"
          >
            <h3
              className={cn(
                'text-[22px] font-bold leading-[1.15] tracking-[-0.02em] transition-colors duration-300',
                'lg:text-[28px]',
                i === active ? 'text-ink' : 'text-secondary',
              )}
            >
              {s.title}
            </h3>
            <p className="mt-3 max-w-[44ch] text-[17px] leading-relaxed text-ink">{s.text}</p>
            {/* On a phone the fragment for each step follows its text */}
            <div className="mt-6 h-[420px] overflow-hidden rounded-[4px] bg-white lg:hidden" data-ui>
              {(() => {
                const State = STATES[i];
                return <State />;
              })()}
            </div>
          </div>
        ))}
      </div>
      <div className="hidden lg:col-span-7 lg:block">
        <div className="sticky top-[14vh] grid h-[72vh] place-items-center bg-[#E7EAEE]">
          <div className="relative h-[520px] w-[min(520px,90%)] overflow-hidden rounded-[4px] bg-white" data-ui>
            {STATES.map((State, i) => (
              <div
                key={i}
                aria-hidden={i !== active}
                className={cn(
                  'absolute inset-0 transition-[opacity,transform] duration-500',
                  i === active ? 'opacity-100' : 'pointer-events-none translate-y-4 opacity-0',
                )}
              >
                <State />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
