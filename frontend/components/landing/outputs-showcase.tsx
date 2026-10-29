'use client';

import { useState } from 'react';
import { cn } from '@/components/ui/cn';
import { Bubble, CHAT_BG, ChatHeader, type ChatLine } from './wa';

// "What the agent writes": one name per scenario on the left, the real chat for it on the right.

const OUTPUTS: { name: string; client: string; status: string; lines: ChatLine[] }[] = [
  {
    name: 'Ответ по прайсу',
    client: 'Айгерим',
    status: 'ИИ-агент · в сети',
    lines: [
      { kind: 'day', text: 'Сегодня' },
      { kind: 'client', text: 'добрый день', time: '11:02' },
      { kind: 'client', text: 'сколько у вас отбеливание?', time: '11:02' },
      { kind: 'agent', text: 'Добрый день, Айгерим! Отбеливание ZOOM — 65 000 ₸ за один сеанс.', time: '11:03' },
      {
        kind: 'agent',
        text: 'Перед ним нужна чистка — 18 000 ₸. Если делать в один день, вместе выйдет 78 000 ₸.',
        time: '11:03',
      },
      { kind: 'client', text: 'ок, спасибо, подумаю', time: '11:05' },
    ],
  },
  {
    name: 'Запись на время',
    client: 'Ерлан',
    status: 'ИИ-агент · в сети',
    lines: [
      { kind: 'day', text: 'Сегодня' },
      { kind: 'client', text: 'Зуб болит, можно сегодня?', time: '09:14' },
      { kind: 'agent', text: 'Сочувствую! Сегодня есть 16:40 у Сауле Маратовны, терапевт.', time: '09:15' },
      { kind: 'client', text: 'да', time: '09:15' },
      {
        kind: 'agent',
        text: 'Записала: сегодня, 16:40, кабинет 3.\nОсмотр и снимок — 7 000 ₸. До встречи!',
        time: '09:15',
      },
    ],
  },
  {
    name: 'Передача человеку',
    client: 'Марина',
    status: 'на связи администратор',
    lines: [
      { kind: 'day', text: 'Сегодня' },
      { kind: 'client', text: 'Мне поставили коронку и она шатается', time: '13:20' },
      {
        kind: 'agent',
        text: 'Это лучше решить с врачом. Передаю администратору — он ответит в течение 10 минут.',
        time: '13:20',
      },
      { kind: 'note', text: 'Диалог передан администратору · ИИ на паузе' },
      {
        kind: 'agent',
        by: 'Администратор · с телефона',
        text: 'Марина, здравствуйте! Приходите завтра в 10:00, врач посмотрит бесплатно.',
        time: '13:26',
      },
    ],
  },
  {
    name: 'Напоминание через день',
    client: 'Данияр',
    status: 'ИИ-агент · в сети',
    lines: [
      { kind: 'day', text: 'Вчера' },
      { kind: 'client', text: 'Сколько стоит имплант?', time: '18:40' },
      { kind: 'agent', text: 'Имплант под ключ — от 280 000 ₸, точнее скажет врач после снимка.', time: '18:41' },
      { kind: 'day', text: 'Сегодня' },
      {
        kind: 'agent',
        text: 'Данияр, добрый день! Консультация хирурга бесплатная — подобрать вам время на этой неделе?',
        time: '18:41',
      },
      { kind: 'client', text: 'Давайте в четверг вечером', time: '19:02' },
    ],
  },
  {
    name: 'Ответ ночью',
    client: 'Асель',
    status: 'ИИ-агент · вне графика',
    lines: [
      { kind: 'day', text: 'Сегодня' },
      { kind: 'client', text: 'Здравствуйте, вы завтра работаете?', time: '23:47' },
      {
        kind: 'agent',
        text: 'Здравствуйте! Мы открыты с 9:00 до 20:00, без выходных. Утром администратор свяжется с вами.',
        time: '23:47',
      },
    ],
  },
];

export function OutputsShowcase() {
  const [active, setActive] = useState(0);
  const current = OUTPUTS[active];

  return (
    <div className="grid gap-8 lg:grid-cols-12 lg:gap-6">
      <div className="lg:col-span-5">
        <h2 className="mb-8 text-[clamp(32px,3.4vw,48px)] font-extrabold leading-[1.05] tracking-[-0.03em]" data-reveal>
          Что агент пишет клиентам
        </h2>
        <div
          role="tablist"
          aria-label="Сценарии переписки"
          className="flex flex-wrap gap-x-5 gap-y-2 lg:flex-col lg:gap-1"
          data-reveal
        >
          {OUTPUTS.map((o, i) => (
            <button
              key={o.name}
              type="button"
              role="tab"
              id={`out-tab-${i}`}
              aria-selected={i === active}
              aria-controls="out-panel"
              onClick={() => setActive(i)}
              onMouseEnter={() => setActive(i)}
              onFocus={() => setActive(i)}
              className={cn(
                'text-left text-[22px] font-bold leading-[1.15] tracking-[-0.02em]',
                'transition-colors lg:text-[28px]',
                i === active ? 'text-ink' : 'text-secondary hover:text-tertiary',
              )}
            >
              {o.name}
            </button>
          ))}
        </div>
      </div>
      <div
        className="relative h-[560px] overflow-hidden bg-[#E7EAEE] lg:col-span-7 lg:h-[640px]"
        data-reveal
      >
        <div
          id="out-panel"
          role="tabpanel"
          aria-labelledby={`out-tab-${active}`}
          key={active}
          data-ui
          className="fade-swap absolute left-4 top-[72px] w-[min(400px,calc(100%-32px))] overflow-hidden rounded-[4px]
            bg-white lg:left-16"
        >
          <ChatHeader name={current.client} status={current.status} />
          <div className={`${CHAT_BG} flex min-h-[520px] flex-col gap-1.5 px-3 py-3`}>
            {current.lines.map((line, i) => (
              <Bubble key={i} line={line} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
