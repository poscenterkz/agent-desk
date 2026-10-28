import { Card } from '@/components/ui';
import type { AnalyticsTotals } from '@/lib/types';
import { formatTokensDisplay } from './analytics-helpers';

export function KpiCards({ totals }: { totals: AnalyticsTotals }) {
  const operatorPct =
    totals.dialogsActive > 0
      ? Math.round((totals.dialogsWithOperator / totals.dialogsActive) * 100)
      : 0;

  const kpis = [
    {
      label: 'Новые диалоги',
      value: totals.dialogsNew.toLocaleString('ru-RU'),
      hint: `Всего активных: ${totals.dialogsActive.toLocaleString('ru-RU')}`,
    },
    {
      label: 'Ответов ИИ',
      value: totals.messagesAi.toLocaleString('ru-RU'),
      hint: 'Сгенерировано агентом',
    },
    {
      label: 'Передано оператору',
      value: totals.dialogsWithOperator.toLocaleString('ru-RU'),
      hint: `${operatorPct}% от активных диалогов`,
    },
    {
      label: 'Токены',
      value: formatTokensDisplay(totals.tokens),
      title: `${totals.tokens.toLocaleString('ru-RU')} токенов`,
      hint: 'Расход LLM',
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {kpis.map((kpi, i) => (
          <Card key={i} className="flex flex-col gap-1 p-5">
            <span className="text-xs font-semibold text-secondary">
              {kpi.label}
            </span>
            <span
              className="font-mono text-2xl font-extrabold text-ink tracking-tight"
              title={kpi.title}
            >
              {kpi.value}
            </span>
            <span className="text-[11px] text-secondary">
              {kpi.hint}
            </span>
          </Card>
        ))}
      </div>

      <div
        className={
          'flex flex-wrap items-center justify-between gap-y-2 gap-x-6 ' +
          'rounded-card border border-border bg-surface px-5 py-3 text-xs'
        }
      >
        <div className="flex items-center gap-1.5">
          <span className="text-secondary">Входящих сообщений:</span>
          <span className="font-mono font-bold text-ink">
            {totals.messagesInbound.toLocaleString('ru-RU')}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-secondary">Ответов оператора:</span>
          <span className="font-mono font-bold text-ink">
            {totals.messagesOperator.toLocaleString('ru-RU')}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-secondary">Ошибок доставки:</span>
          <span
            className={
              'font-mono font-bold ' +
              (totals.messagesFailed > 0 ? 'text-error-ink' : 'text-ink')
            }
          >
            {totals.messagesFailed.toLocaleString('ru-RU')}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-secondary">Вызовов функций:</span>
          <span className="font-mono font-bold text-ink">
            {totals.functionCalls.toLocaleString('ru-RU')}
          </span>
          {totals.functionCallsFailed > 0 && (
            <span className="text-error-ink font-semibold">
              ({totals.functionCallsFailed.toLocaleString('ru-RU')} с ошибкой)
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
