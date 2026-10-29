'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Bubble, CHAT_BG, ChatHeader, type ChatLine } from './wa';

// The hero's live fragment: the visitor plays the client, the agent waits for
// the client to finish typing, then answers in two messages, or hands over to a person.
// Sample business: a dental clinic in Almaty.

type Reply = { lines: ChatLine[]; handoff?: boolean };

const PRICE: Reply = {
  lines: [
    { kind: 'agent', text: 'Здравствуйте! Профессиональная чистка — 18 000 ₸, вместе с полировкой.', time: '' },
    { kind: 'agent', text: 'В субботу свободно 10:30 и 14:00. Записать вас?', time: '' },
  ],
};

const SUGGESTIONS: { ask: string; reply: Reply }[] = [
  {
    ask: 'Давайте на 10:30',
    reply: {
      lines: [
        { kind: 'agent', text: 'Записала вас на субботу, 10:30.', time: '' },
        { kind: 'agent', text: 'Адрес: Абая, 52, второй этаж. Накануне пришлю напоминание.', time: '' },
      ],
    },
  },
  {
    ask: 'А ребёнка 6 лет примете?',
    reply: {
      lines: [
        { kind: 'agent', text: 'Да, детей принимаем с трёх лет.', time: '' },
        { kind: 'agent', text: 'Детская чистка — 12 000 ₸, около 30 минут. Подобрать время?', time: '' },
      ],
    },
  },
  {
    ask: 'Хочу поговорить с врачом',
    reply: {
      handoff: true,
      lines: [
        { kind: 'agent', text: 'Передаю ваш вопрос администратору, он ответит в течение 10 минут.', time: '' },
        { kind: 'note', text: 'Диалог передан администратору · ИИ на паузе' },
      ],
    },
  },
];

const OPENING: string[] = ['Здравствуйте', 'сколько стоит чистка?', 'и можно в субботу?'];

function now() {
  return new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
}

function replyFor(text: string): Reply {
  const t = text.toLowerCase();
  const hit = SUGGESTIONS.find(s => s.ask.toLowerCase() === t);
  if (hit) return hit.reply;
  if (/(цен|стоит|сколько|прайс)/.test(t)) return PRICE;
  if (/(суббот|время|запис|когда|завтра)/.test(t)) {
    return { lines: [{ kind: 'agent', text: 'Ближайшие окна: суббота 10:30 и 14:00. Какое удобнее?', time: '' }] };
  }
  if (/(врач|человек|администратор|оператор|менеджер)/.test(t)) return SUGGESTIONS[2].reply;
  return {
    handoff: true,
    lines: [
      { kind: 'agent', text: 'Хороший вопрос. Уточню у администратора и вернусь с ответом.', time: '' },
      { kind: 'note', text: 'Диалог передан администратору · ИИ на паузе' },
    ],
  };
}

type Phase = 'online' | 'waiting' | 'typing' | 'paused';

const STATUS: Record<Phase, string> = {
  online: 'ИИ-агент · в сети',
  waiting: 'ждёт, вдруг клиент допишет…',
  typing: 'печатает…',
  paused: 'на связи администратор',
};

export function ChatDemo() {
  const [lines, setLines] = useState<ChatLine[]>([]);
  const [phase, setPhase] = useState<Phase>('online');
  const [draft, setDraft] = useState('');
  const [used, setUsed] = useState<string[]>([]);
  const timers = useRef<number[]>([]);
  const pending = useRef<string[]>([]);
  const scroller = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);

  const later = (ms: number, fn: () => void) => {
    timers.current.push(window.setTimeout(fn, ms));
  };

  // After the client's last fragment the agent waits, then answers everything at once.
  function scheduleAnswer(reduced: boolean) {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    if (reduced) {
      const reply = replyFor(pending.current.join(' '));
      pending.current = [];
      setLines(l => [...l, ...reply.lines.map(x => ('time' in x ? { ...x, time: now() } : x))]);
      setPhase(reply.handoff ? 'paused' : 'online');
      return;
    }
    setPhase('waiting');
    later(1800, () => {
      const reply = replyFor(pending.current.join(' '));
      pending.current = [];
      setPhase('typing');
      reply.lines.forEach((line, i) => {
        later(1100 + i * 1300, () => {
          setLines(l => [...l, 'time' in line ? { ...line, time: now() } : line]);
          if (i === reply.lines.length - 1) setPhase(reply.handoff ? 'paused' : 'online');
        });
      });
    });
  }

  function sendClient(text: string) {
    const clean = text.trim().slice(0, 200);
    if (!clean || phase === 'paused') return;
    setLines(l => [...l, { kind: 'client', text: clean, time: now() }]);
    pending.current.push(clean);
    scheduleAnswer(window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  // Start the opening exchange once the fragment is on screen.
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    const node = root.current;
    if (!node) return;
    const io = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        io.disconnect();
        setPlaying(true);
      }
    }, { threshold: 0.3 });
    io.observe(node);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!playing) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setLines([
        ...OPENING.map(text => ({ kind: 'client' as const, text, time: now() })),
        ...PRICE.lines.map(x => ('time' in x ? { ...x, time: now() } : x)),
      ]);
      return;
    }
    const own = OPENING.map((text, i) => window.setTimeout(() => {
      setLines(l => [...l, { kind: 'client', text, time: now() }]);
      pending.current.push(text);
      if (i === OPENING.length - 1) scheduleAnswer(false);
    }, 400 + i * 900));
    return () => {
      own.forEach(clearTimeout);
      pending.current = [];
      setLines([]);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines, phase]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    sendClient(draft);
    setDraft('');
  }

  function restart() {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    pending.current = [];
    setUsed([]);
    setPhase('online');
    setLines([]);
    OPENING.forEach((text, i) => later(300 + i * 700, () => {
      setLines(l => [...l, { kind: 'client', text, time: now() }]);
      pending.current.push(text);
      if (i === OPENING.length - 1) {
        scheduleAnswer(window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      }
    }));
  }

  const busy = phase === 'waiting' || phase === 'typing';
  const chips = SUGGESTIONS.filter(s => !used.includes(s.ask));

  return (
    <div
      ref={root}
      data-ui
      className="flex h-full w-full flex-col overflow-hidden rounded-[4px] bg-white text-left"
      aria-label="Пример переписки: вы пишете как клиент, ИИ-агент отвечает"
      role="group"
    >
      <ChatHeader name="Дента Плюс · Алматы" status={STATUS[phase]} />
      <div ref={scroller} className={`${CHAT_BG} flex flex-1 flex-col gap-1.5 overflow-y-auto px-3 py-3`}>
        <Bubble line={{ kind: 'day', text: 'Сегодня' }} />
        {lines.map((line, i) => (
          <div key={i} className="chat-in">
            <Bubble line={line} />
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-2 bg-[#F0F2F5] px-3 py-2.5">
        {phase === 'paused' ? (
          <div className="flex items-center justify-between gap-3 text-[13px] text-[#3B4A54]">
            <span>Дальше отвечает человек, так и задумано.</span>
            <button
              type="button"
              onClick={restart}
              className="shrink-0 rounded-md bg-white px-3 py-2 font-bold text-accent transition-colors
                hover:bg-accent-soft active:scale-[0.98]"
            >
              Начать заново
            </button>
          </div>
        ) : (
          <>
            {chips.length > 0 && (
              <div className="flex gap-2 overflow-x-auto pb-0.5">
                {chips.map(s => (
                  <button
                    key={s.ask}
                    type="button"
                    disabled={busy || lines.length === 0}
                    onClick={() => {
                      setUsed(u => [...u, s.ask]);
                      sendClient(s.ask);
                    }}
                    className="shrink-0 rounded-full bg-white px-3 py-1.5 text-[13px] font-semibold text-accent
                      transition-colors hover:bg-accent-soft active:scale-[0.97] disabled:opacity-50"
                  >
                    {s.ask}
                  </button>
                ))}
              </div>
            )}
            <form onSubmit={submit} className="flex gap-2">
              <label htmlFor="demo-input" className="sr-only">Сообщение от имени клиента</label>
              <input
                id="demo-input"
                value={draft}
                onChange={e => setDraft(e.target.value)}
                maxLength={200}
                placeholder="Напишите как клиент…"
                className="min-w-0 flex-1 rounded-lg bg-white px-3 py-2 text-[15px] text-[#111B21]
                  placeholder:text-[#667781] focus:outline-none focus-visible:outline-2"
              />
              <button
                type="submit"
                className="rounded-lg bg-accent px-3 text-[14px] font-bold text-white transition-colors
                  hover:bg-accent-hover active:scale-[0.97]"
              >
                Отправить
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
