import Link from 'next/link';
import { Card } from '@/components/ui';
import type { AnalyticsPausedNow } from '@/lib/types';

export function PausedCard({ pausedNow }: { pausedNow: AnalyticsPausedNow }) {
  const total =
    pausedNow.OPERATOR_INTERVENTION +
    pausedNow.MANUAL_OPERATOR +
    pausedNow.STOP_PHRASE +
    pausedNow.FUNCTION;

  const reasons = [
    {
      label: 'Оператор ответил',
      value: pausedNow.OPERATOR_INTERVENTION,
      hint: 'Вмешательство оператора',
    },
    {
      label: 'Пауза вручную',
      value: pausedNow.MANUAL_OPERATOR,
      hint: 'Остановлен оператором',
    },
    {
      label: 'Стоп-фраза клиента',
      value: pausedNow.STOP_PHRASE,
      hint: 'Ключевое слово в тексте',
    },
    {
      label: 'Сработала функция',
      value: pausedNow.FUNCTION,
      hint: 'Действие после tool call',
    },
  ];

  return (
    <Card className="flex flex-col gap-4 p-5">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-sm font-extrabold text-ink">Сейчас на паузе</h2>
          <p className="text-xs text-secondary mt-0.5">
            Всего диалогов на паузе: {total.toLocaleString('ru-RU')}
          </p>
        </div>
        <Link
          href="/dashboard/dialogs?filter=paused"
          className="text-xs font-bold text-accent hover:underline"
        >
          Открыть диалоги →
        </Link>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {reasons.map((r, i) => (
          <div
            key={i}
            className="flex flex-col gap-1 rounded-control border border-border bg-background p-3"
          >
            <span className="text-[11px] font-semibold text-secondary">
              {r.label}
            </span>
            <span className="font-mono text-xl font-extrabold text-ink">
              {r.value.toLocaleString('ru-RU')}
            </span>
            <span className="text-[10px] text-secondary">
              {r.hint}
            </span>
          </div>
        ))}
      </div>
    </Card>
  );
}
