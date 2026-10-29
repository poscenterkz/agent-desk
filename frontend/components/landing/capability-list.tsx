// Everything else the panel does, as a narrow two-ended list.

const GROUPS: { name: string; color: string; rows: [string, string][] }[] = [
  {
    name: 'Переписка',
    color: '#0B6E55',
    rows: [
      ['Склеивает сообщения, которые клиент шлёт по частям', 'буфер до 60 с'],
      ['Делит длинный ответ на короткие сообщения', 'паузы как у человека'],
      ['Пишет «печатает…», пока готовит ответ', 'WhatsApp'],
      ['Голосовые, фото и файлы отмечает в ленте', 'для оператора'],
      ['Напоминает о себе, если клиент пропал', 'до 3 шагов'],
    ],
  },
  {
    name: 'Ваши правила',
    color: '#1D4F9E',
    rows: [
      ['Несколько промптов и переключение между ними', 'на агента'],
      ['База знаний из файлов и текста', 'TXT, MD или текст'],
      ['Расписание и сообщение в нерабочее время', 'по часовому поясу'],
      ['Вызывает ваши сервисы: CRM, запись, склад', 'функции и API'],
      ['Модели на выбор', 'GPT, Claude и другие'],
    ],
  },
  {
    name: 'Команда',
    color: '#C27A0E',
    rows: [
      ['Оператор подхватывает диалог в один клик', 'ИИ на паузе'],
      ['Режим копилота: ИИ готовит черновик, человек отправляет', 'для новичков'],
      ['Роли и приглашения по ссылке', 'владелец, админ, оператор'],
      ['Рассылки по списку из CSV', 'с лимитами'],
      ['Аналитика по диалогам и токенам', 'за 7 и 30 дней'],
    ],
  },
];

export function CapabilityList() {
  return (
    <div className="mx-auto w-full max-w-[560px]">
      <h2 className="mb-8 text-[clamp(32px,3.4vw,48px)] font-extrabold leading-[1.05] tracking-[-0.03em]" data-reveal>
        И ещё
      </h2>
      {GROUPS.map(group => (
        <div key={group.name} className="mb-10 last:mb-0" data-reveal>
          <h3 className="mb-2 text-[16px] font-semibold text-secondary">{group.name}</h3>
          <ul>
            {group.rows.map(([name, value]) => (
              <li key={name} className="flex min-h-11 items-start justify-between gap-4 py-2 sm:min-h-[38px]">
                <span className="flex items-start gap-2 text-[16px] leading-snug text-ink">
                  <span className="mt-[5px] h-3 w-3 shrink-0 rounded-full" style={{ background: group.color }} />
                  {name}
                </span>
                <span className="shrink-0 pt-0.5 text-right text-[14px] tabular-nums text-secondary">{value}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
