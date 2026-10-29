// Capabilities set as text: Agent Desk against the two usual ways of handling WhatsApp.

const COLUMNS = ['Agent Desk', 'Бот на кнопках', 'Менеджер вручную'] as const;

const ROWS: { name: string; cells: [string, string, string] }[] = [
  {
    name: 'Клиент пишет тремя сообщениями',
    cells: ['Ждёт, пока допишет, и отвечает на всё сразу', 'Отвечает на каждое отдельно', 'Да, если не отвлёкся'],
  },
  {
    name: 'Вопрос не по сценарию',
    cells: ['Понимает и отвечает по вашим правилам', 'Предлагает нажать кнопку', 'Да'],
  },
  {
    name: 'Ответ ночью и в выходные',
    cells: ['Сразу, или сообщение вне графика', 'Да, по меню', 'Утром'],
  },
  {
    name: 'Цены и условия',
    cells: ['Из вашего прайса и документов', 'Только то, что зашито в меню', 'По памяти'],
  },
  {
    name: 'Длинный ответ',
    cells: ['Делит на короткие сообщения с паузами', 'Одним полотном', 'Как привык'],
  },
  {
    name: 'Менеджер вмешался',
    cells: ['ИИ сразу встаёт на паузу', 'Продолжает писать', '—'],
  },
  {
    name: 'Клиент замолчал',
    cells: ['Напомнит о себе по цепочке', 'Нет', 'Если вспомнит'],
  },
  {
    name: 'Много диалогов сразу',
    cells: ['Все параллельно', 'Да', 'По одному'],
  },
];

export function CompareTable() {
  return (
    <div>
      <h2 className="mb-12 text-[clamp(32px,3.4vw,48px)] font-extrabold leading-[1.05] tracking-[-0.03em]" data-reveal>
        Чем отличается
      </h2>

      {/* Desktop: a grid with the featured column as one filled block */}
      <div className="relative hidden lg:block" data-reveal role="table" aria-label="Сравнение способов вести WhatsApp">
        <div className="relative grid grid-cols-[5fr_repeat(3,7fr)]" role="row">
          <span role="columnheader"><span className="sr-only">Задача</span></span>
          {COLUMNS.map((c, i) => (
            <span
              key={c}
              role="columnheader"
              className={`flex h-16 items-end px-5 pb-3 text-[17px] font-bold ${
                i === 0 ? 'bg-accent text-white' : 'text-ink'
              }`}
            >
              {c}
            </span>
          ))}
        </div>
        {ROWS.map((row, r) => (
          <div
            key={row.name}
            role="row"
            className={`relative grid min-h-[72px] grid-cols-[5fr_repeat(3,7fr)] items-stretch ${
              r % 2 === 0 ? 'bg-[#ECEEF1]' : ''
            }`}
          >
            <span role="rowheader" className="flex items-center px-5 text-[22px] font-semibold leading-tight tracking-[-0.01em]">
              {row.name}
            </span>
            {row.cells.map((cell, i) => (
              <span
                key={i}
                role="cell"
                className={`flex items-center px-5 py-3 text-[17px] leading-snug ${
                  i === 0 ? 'bg-accent font-semibold text-white' : 'text-ink'
                }`}
              >
                {cell}
              </span>
            ))}
          </div>
        ))}
      </div>

      {/* Phone: one block per capability */}
      <div className="lg:hidden">
        {ROWS.map((row, r) => (
          <div key={row.name} className={`px-4 py-5 ${r % 2 === 0 ? 'bg-[#ECEEF1]' : ''}`} data-reveal>
            <h3 className="mb-3 text-[20px] font-bold leading-tight">{row.name}</h3>
            {row.cells.map((cell, i) => (
              <p
                key={i}
                className={`text-[16px] leading-snug ${
                  i === 0 ? '-mx-4 mb-2 bg-accent px-4 py-2 text-white' : 'mb-1 text-ink'
                }`}
              >
                <span className="font-bold">{COLUMNS[i]}:</span> {cell}
              </p>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
