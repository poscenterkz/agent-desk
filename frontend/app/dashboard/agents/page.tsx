'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Plus } from 'lucide-react';
import { AgentCard } from '@/components/agents/agent-card';
import { AgentCardSkeleton } from '@/components/agents/agent-card-skeleton';
import { Button, Input, buttonClasses } from '@/components/ui';
import { api } from '@/lib/api';
import { pluralRu } from '@/lib/format';
import { useCurrentRole } from '@/lib/hooks/use-current-role';
import type { Agent, Dialog, WhatsAppConnection } from '@/lib/types';

export default function AgentsPage() {
  const { canManageAgents } = useCurrentRole();
  const [agents, setAgents] = useState<Agent[]>([]);
  const [dialogs, setDialogs] = useState<Dialog[]>([]);
  const [statuses, setStatuses] = useState<Record<string, WhatsAppConnection | null>>({});
  const [funcCounts, setFuncCounts] = useState<Record<string, number>>({});
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [list, conversations] = await Promise.all([api.agents(), api.dialogs()]);
      const [results, funcResults] = await Promise.all([
        Promise.allSettled(list.map(agent => api.whatsappStatus(agent.id))),
        Promise.allSettled(list.map(agent => api.functions(agent.id))),
      ]);
      const next: Record<string, WhatsAppConnection | null> = {};
      const nextFuncs: Record<string, number> = {};
      results.forEach((result, i) => {
        next[list[i].id] = result.status === 'fulfilled' ? result.value : null;
      });
      funcResults.forEach((result, i) => {
        nextFuncs[list[i].id] = result.status === 'fulfilled' ? result.value.length : 0;
      });
      setAgents(list);
      setDialogs(conversations);
      setStatuses(next);
      setFuncCounts(nextFuncs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить агентов');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  const filtered = agents.filter(agent =>
    agent.name.toLocaleLowerCase('ru').includes(query.trim().toLocaleLowerCase('ru')),
  );
  const connected = agents.filter(agent => statuses[agent.id]?.status === 'CONNECTED').length;
  const grid = 'grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3';

  return (
    <div className="mx-auto flex max-w-[1200px] flex-col gap-6 px-4 py-8 md:px-10 md:pb-12">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-extrabold tracking-tight">Агенты</h1>
          <p className="mt-1 text-sm text-secondary">
            Каждый агент — отдельный промпт, модель и свой номер WhatsApp
          </p>
        </div>
        {canManageAgents && (
          <Link href="/dashboard/agents/new" className={buttonClasses()}>
            <Plus size={16} aria-hidden="true" />
            Новый агент
          </Link>
        )}
      </header>
      <div className="flex flex-wrap items-center gap-3">
        <label className="w-full max-w-[360px]">
          <span className="sr-only">Поиск агентов</span>
          <Input
            type="search"
            placeholder="Поиск по названию"
            value={query}
            onChange={e => setQuery(e.target.value)}
          />
        </label>
        {!loading && !error && (
          <span className="text-[13px] text-secondary">
            {agents.length} {pluralRu(agents.length, ['агент', 'агента', 'агентов'])}
            {' · подключено к WhatsApp: '}{connected}
          </span>
        )}
      </div>
      {error ? (
        <div role="alert" className="rounded-card border border-border bg-surface p-5">
          <p className="text-sm text-error-ink">{error}</p>
          <Button variant="ghost" className="mt-3" onClick={() => void load()}>Повторить</Button>
        </div>
      ) : loading ? (
        <div aria-label="Загрузка агентов" aria-busy="true" className={grid}>
          {[0, 1, 2].map(i => <AgentCardSkeleton key={i} />)}
        </div>
      ) : agents.length === 0 ? (
        <div className="rounded-card border border-border bg-surface p-8 text-center">
          <h2 className="text-lg font-extrabold">Агентов пока нет</h2>
          <p className="mb-5 mt-2 text-sm text-secondary">
            Создайте первого агента, чтобы настроить его
            и подключить WhatsApp.
          </p>
          <Link href="/dashboard/agents/new" className={buttonClasses()}>Новый агент</Link>
        </div>
      ) : filtered.length === 0 ? (
        <p className="rounded-card border border-border bg-surface p-6 text-sm text-secondary">
          По вашему запросу агенты не найдены.
        </p>
      ) : (
        <div className={grid}>
          {filtered.map(agent => (
            <AgentCard
              key={agent.id}
              agent={agent}
              connection={statuses[agent.id]}
              dialogCount={dialogs.filter(dialog => dialog.agentId === agent.id).length}
              functionsCount={funcCounts[agent.id] ?? 0}
            />
          ))}
        </div>
      )}
    </div>
  );
}
