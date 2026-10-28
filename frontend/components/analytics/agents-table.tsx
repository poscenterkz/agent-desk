'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { Card } from '@/components/ui';
import type { AnalyticsByAgent } from '@/lib/types';

type SortKey =
  | 'agentName'
  | 'dialogsActive'
  | 'messagesAi'
  | 'tokens'
  | 'functionCalls';

export function AgentsTable({ byAgent }: { byAgent: AnalyticsByAgent[] }) {
  const [sortKey, setSortKey] = useState<SortKey>('tokens');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir(sortDir === 'asc' ? 'desc' : 'asc');
    } else {
      setSortKey(key);
      setSortDir('desc');
    }
  }

  const sorted = [...byAgent].sort((a, b) => {
    let diff = 0;
    if (sortKey === 'agentName') {
      diff = a.agentName.localeCompare(b.agentName, 'ru');
    } else {
      diff = a[sortKey] - b[sortKey];
    }
    return sortDir === 'asc' ? diff : -diff;
  });

  const columns: { key: SortKey; label: string; align?: 'right' }[] = [
    { key: 'agentName', label: 'Агент' },
    { key: 'dialogsActive', label: 'Активных диалогов', align: 'right' },
    { key: 'messagesAi', label: 'Ответов ИИ', align: 'right' },
    { key: 'tokens', label: 'Токены', align: 'right' },
    { key: 'functionCalls', label: 'Вызовы функций', align: 'right' },
  ];

  return (
    <Card className="flex flex-col gap-3 p-5">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-extrabold text-ink">По агентам</h2>
        <span className="text-xs text-secondary">
          Всего агентов: {byAgent.length}
        </span>
      </div>

      <div className="overflow-x-auto max-w-full rounded-control border border-border">
        <table className="w-full text-left text-xs">
          <thead className="bg-background text-secondary border-b border-border">
            <tr>
              {columns.map(col => {
                const isActive = sortKey === col.key;
                const ariaSort = isActive
                  ? sortDir === 'asc'
                    ? 'ascending'
                    : 'descending'
                  : 'none';

                return (
                  <th
                    key={col.key}
                    aria-sort={ariaSort}
                    className={`px-3.5 py-2.5 font-bold ${
                      col.align === 'right' ? 'text-right' : ''
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => toggleSort(col.key)}
                      className={
                        'inline-flex items-center gap-1 font-bold hover:text-ink ' +
                        (isActive ? 'text-ink' : 'text-secondary')
                      }
                    >
                      <span>{col.label}</span>
                      {isActive ? (
                        sortDir === 'asc' ? (
                          <ArrowUp size={12} aria-hidden="true" />
                        ) : (
                          <ArrowDown size={12} aria-hidden="true" />
                        )
                      ) : (
                        <ArrowUpDown
                          size={12}
                          className="opacity-40"
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {sorted.length === 0 ? (
              <tr>
                <td
                  colSpan={columns.length}
                  className="px-3.5 py-6 text-center text-secondary"
                >
                  Нет данных по агентам
                </td>
              </tr>
            ) : (
              sorted.map(row => (
                <tr key={row.agentId} className="hover:bg-background/60">
                  <td className="px-3.5 py-2.5 font-semibold text-ink">
                    <Link
                      href={`/dashboard/agents/${encodeURIComponent(row.agentId)}`}
                      className="text-accent hover:underline"
                    >
                      {row.agentName}
                    </Link>
                  </td>
                  <td className="px-3.5 py-2.5 text-right font-mono text-ink">
                    {row.dialogsActive.toLocaleString('ru-RU')}
                  </td>
                  <td className="px-3.5 py-2.5 text-right font-mono text-ink">
                    {row.messagesAi.toLocaleString('ru-RU')}
                  </td>
                  <td className="px-3.5 py-2.5 text-right font-mono text-ink">
                    {row.tokens.toLocaleString('ru-RU')}
                  </td>
                  <td className="px-3.5 py-2.5 text-right font-mono text-ink">
                    <span>{row.functionCalls.toLocaleString('ru-RU')}</span>
                    {row.functionCallsFailed > 0 && (
                      <span className="text-error-ink ml-1 font-semibold">
                        ({row.functionCallsFailed} ош.)
                      </span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
