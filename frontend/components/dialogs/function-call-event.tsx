'use client';

import { useState } from 'react';
import { ChevronDown, ChevronUp, Wrench } from 'lucide-react';
import { Badge } from '@/components/ui';
import type { FunctionCall } from '@/lib/types';

export function FunctionCallEvent({ call }: { call: FunctionCall }) {
  const [expanded, setExpanded] = useState(false);
  const [showFullResult, setShowFullResult] = useState(false);
  const time = new Date(call.createdAt).toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
  });

  const isSuccess = call.status === 'OK';
  const argEntries = Object.entries(call.arguments);
  const isResultLong = call.result && call.result.length > 500;
  const displayedResult =
    !isResultLong || showFullResult
      ? call.result
      : `${call.result.slice(0, 500)}…`;

  return (
    <div className="flex flex-col items-center self-center my-1.5 w-full max-w-xl">
      <button
        type="button"
        onClick={() => setExpanded(!expanded)}
        className={
          'inline-flex items-center gap-2 rounded-full border border-border ' +
          'bg-surface px-3 py-1 text-xs text-ink transition-colors ' +
          'hover:border-accent hover:bg-background'
        }
        aria-expanded={expanded}
      >
        <Wrench
          size={13}
          className="text-secondary shrink-0"
          aria-hidden="true"
        />
        <span className="font-medium">
          Функция <span className="font-mono font-bold">{call.name}</span>
        </span>
        <Badge tone={isSuccess ? 'accent' : 'error'}>
          {call.status}
        </Badge>
        <span className="text-[11px] text-secondary">
          {time}
        </span>
        {expanded ? (
          <ChevronUp
            size={13}
            className="text-secondary shrink-0"
            aria-hidden="true"
          />
        ) : (
          <ChevronDown
            size={13}
            className="text-secondary shrink-0"
            aria-hidden="true"
          />
        )}
      </button>

      {expanded && (
        <div
          className={
            'mt-2 flex w-full flex-col gap-2.5 rounded-control ' +
            'border border-border bg-surface p-3 text-xs shadow-sm'
          }
        >
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-secondary">
              Аргументы
            </span>
            {argEntries.length > 0 ? (
              <dl
                className={
                  'mt-1 flex flex-col gap-1 rounded bg-background ' +
                  'p-2 font-mono text-[11px]'
                }
              >
                {argEntries.map(([key, val]) => (
                  <div key={key} className="flex flex-wrap gap-1.5 break-all">
                    <dt className="text-secondary">{key}:</dt>
                    <dd className="font-bold text-ink">
                      {typeof val === 'string' ? val : JSON.stringify(val)}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="mt-1 text-secondary font-mono text-[11px]">
                нет аргументов
              </p>
            )}
          </div>

          <div>
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-secondary">
                Результат ({call.durationMs} мс)
              </span>
              {isResultLong && (
                <button
                  type="button"
                  onClick={() => setShowFullResult(!showFullResult)}
                  className="text-[11px] font-bold text-accent hover:underline"
                >
                  {showFullResult ? 'Скрыть' : 'Показать всё'}
                </button>
              )}
            </div>
            <pre
              className={
                'mt-1 max-h-60 overflow-y-auto whitespace-pre-wrap ' +
                'break-all rounded bg-background p-2 font-mono ' +
                'text-[11px] text-ink'
              }
            >
              {displayedResult || '<пустой ответ>'}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
