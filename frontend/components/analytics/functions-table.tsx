import { Card } from '@/components/ui';
import type { AnalyticsFunction } from '@/lib/types';

export function FunctionsTable({
  functions,
}: {
  functions: AnalyticsFunction[];
}) {
  return (
    <Card className="flex flex-col gap-3 p-5">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-extrabold text-ink">Функции</h2>
        <span className="text-xs text-secondary">
          Всего функций: {functions.length}
        </span>
      </div>

      <div className="overflow-x-auto max-w-full rounded-control border border-border">
        <table className="w-full text-left text-xs">
          <thead className="bg-background text-secondary border-b border-border">
            <tr>
              <th className="px-3.5 py-2.5 font-bold">Имя функции</th>
              <th className="px-3.5 py-2.5 font-bold text-right">Вызовов</th>
              <th className="px-3.5 py-2.5 font-bold text-right">Успешно</th>
              <th className="px-3.5 py-2.5 font-bold text-right">Ошибок</th>
              <th className="px-3.5 py-2.5 font-bold text-right">Неверных аргументов</th>
              <th className="px-3.5 py-2.5 font-bold text-right">Среднее время</th>
              <th className="px-3.5 py-2.5 font-bold">Успешность</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {functions.length === 0 ? (
              <tr>
                <td
                  colSpan={7}
                  className="px-3.5 py-6 text-center text-secondary"
                >
                  В выбранный период вызовов функций не зафиксировано
                </td>
              </tr>
            ) : (
              functions.map(fn => {
                const rate =
                  fn.calls > 0 ? Math.round((fn.ok / fn.calls) * 100) : 0;

                return (
                  <tr key={fn.name} className="hover:bg-background/60">
                    <td className="px-3.5 py-2.5 font-mono font-bold text-ink">
                      {fn.name}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono text-ink">
                      {fn.calls.toLocaleString('ru-RU')}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono text-accent">
                      {fn.ok.toLocaleString('ru-RU')}
                    </td>
                    <td
                      className={
                        'px-3.5 py-2.5 text-right font-mono ' +
                        (fn.errors > 0 ? 'text-error-ink font-bold' : 'text-secondary')
                      }
                    >
                      {fn.errors.toLocaleString('ru-RU')}
                    </td>
                    <td
                      className={
                        'px-3.5 py-2.5 text-right font-mono ' +
                        (fn.invalidArgs > 0 ? 'text-error-ink font-bold' : 'text-secondary')
                      }
                    >
                      {fn.invalidArgs.toLocaleString('ru-RU')}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono text-ink">
                      {Math.round(fn.avgDurationMs)} мс
                    </td>
                    <td className="px-3.5 py-2.5">
                      <div className="flex items-center gap-2">
                        <div
                          className="h-2 w-20 rounded-full bg-border overflow-hidden"
                          role="progressbar"
                          aria-valuenow={rate}
                          aria-valuemin={0}
                          aria-valuemax={100}
                        >
                          <div
                            className={
                              'h-full rounded-full transition-all ' +
                              (rate >= 90
                                ? 'bg-accent'
                                : rate >= 70
                                ? 'bg-amber-500'
                                : 'bg-error-ink')
                            }
                            style={{ width: `${rate}%` }}
                          />
                        </div>
                        <span className="font-mono text-[11px] text-secondary">
                          {rate}%
                        </span>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
