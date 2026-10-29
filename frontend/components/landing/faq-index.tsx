'use client';

import { useState } from 'react';
import { cn } from '@/components/ui/cn';

const FAQ: { q: string; a: string }[] = [
  {
    q: 'Может ли WhatsApp заблокировать номер?',
    a: 'Может: подключение неофициальное, через «Связанные устройства». Риск растёт от массовых рассылок по холодным '
      + 'базам. Для агента лучше взять отдельный номер с историей и не спамить.',
  },
  {
    q: 'Что будет, если агент не знает ответа?',
    a: 'Он скажет, что уточнит, и передаст диалог человеку. ИИ встанет на паузу, пока оператор не вернёт его.',
  },
  {
    q: 'Можно ли ответить клиенту самому?',
    a: 'Да, из панели или прямо с телефона. Как только человек написал, ИИ замолкает в этом диалоге.',
  },
  {
    q: 'Какой ИИ отвечает клиентам?',
    a: 'На выбор: модели OpenAI, Anthropic Claude и модели через OpenRouter. Быструю ставят на простые вопросы, '
      + 'умную на сложные продажи.',
  },
  {
    q: 'Сколько времени займёт настройка?',
    a: 'Первого агента запускают за вечер: подключить номер, описать правила, загрузить прайс и проверить '
      + 'ответы в симуляторе.',
  },
  {
    q: 'Где хранятся переписки?',
    a: 'В базе на нашем сервере. Ключи сессии WhatsApp зашифрованы, диалоги видит только ваша команда.',
  },
];

export function FaqIndex() {
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState<number | null>(0);

  return (
    <div className="grid gap-8 lg:grid-cols-12 lg:gap-6">
      <div className="lg:col-span-5" data-reveal>
        <h2 className="mb-6 text-[clamp(32px,3.4vw,48px)] font-extrabold leading-[1.05] tracking-[-0.03em]">
          Частые вопросы
        </h2>
        <ul className="flex flex-col gap-1">
          {FAQ.map((item, i) => (
            <li key={item.q}>
              <button
                type="button"
                aria-expanded={open === i}
                onMouseEnter={() => setActive(i)}
                onFocus={() => setActive(i)}
                onClick={() => {
                  setActive(i);
                  setOpen(o => (o === i ? null : i));
                }}
                className={cn(
                  'flex w-full items-start gap-3 py-2 text-left text-[18px] font-semibold leading-snug transition-colors',
                  (active === i) ? 'text-ink' : 'text-secondary hover:text-tertiary',
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    'mt-[9px] h-2 w-2 shrink-0 rounded-full transition-colors',
                    active === i ? 'bg-accent' : 'bg-field',
                  )}
                />
                {item.q}
              </button>
              {open === i && (
                <p className="pb-3 pl-5 text-[17px] leading-relaxed text-ink lg:hidden">{item.a}</p>
              )}
            </li>
          ))}
        </ul>
      </div>
      <div className="hidden lg:col-span-7 lg:block">
        <div className="sticky top-[120px] bg-[#E7EAEE] px-12 py-14">
          <p className="mb-4 text-[17px] font-semibold text-secondary">{FAQ[active].q}</p>
          <p
            key={active}
            aria-live="polite"
            className="fade-swap max-w-[34ch] text-[28px] leading-[1.3] tracking-[-0.01em] text-ink"
          >
            {FAQ[active].a}
          </p>
        </div>
      </div>
    </div>
  );
}
