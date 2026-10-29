'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { BookOpen, Plus } from 'lucide-react';
import { Button, Card, Input, buttonClasses } from '@/components/ui';
import { api } from '@/lib/api';
import { pluralize } from '@/lib/format';
import { useCurrentRole } from '@/lib/hooks/use-current-role';
import type { KnowledgeSourceSummary } from '@/lib/types';

export default function KnowledgePage() {
  const { isOperator } = useCurrentRole();
  const [sources, setSources] = useState<KnowledgeSourceSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');

  const loadSources = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api.knowledgeSources();
      setSources(data);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Не удалось загрузить базу знаний',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSources();
  }, [loadSources]);

  const filtered = sources.filter(s =>
    s.name.toLowerCase().includes(query.trim().toLowerCase()),
  );

  return (
    <div className="mx-auto flex max-w-[1200px] flex-col gap-6 px-4 py-8 md:px-10 md:pb-12">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-extrabold tracking-tight">
            База знаний
          </h1>
          <p className="mt-1 text-sm text-secondary">
            Справочные материалы, по которым ИИ отвечает клиентам
          </p>
        </div>
        {!isOperator && (
          <Link href="/dashboard/knowledge/new" className={buttonClasses()}>
            <Plus size={16} aria-hidden="true" />
            Новый источник
          </Link>
        )}
      </header>

      <div className="flex flex-wrap items-center gap-3">
        <label className="w-full max-w-[360px]">
          <span className="sr-only">Поиск источников по названию</span>
          <Input
            type="search"
            placeholder="Поиск по названию"
            value={query}
            onChange={e => setQuery(e.target.value)}
          />
        </label>
        {!loading && !error && sources.length > 0 && (
          <span className="text-[13px] text-secondary">
            {sources.length}{' '}
            {pluralize(sources.length, [
              'источник',
              'источника',
              'источников',
            ])}
          </span>
        )}
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-card border border-border bg-surface p-5"
        >
          <p className="text-sm text-error-ink">{error}</p>
          <Button
            variant="ghost"
            className="mt-3"
            onClick={() => void loadSources()}
          >
            Повторить
          </Button>
        </div>
      ) : loading ? (
        <div
          aria-label="Загрузка базы знаний"
          aria-busy="true"
          className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3"
        >
          {[0, 1, 2].map(i => (
            <div
              key={i}
              className="h-44 animate-pulse rounded-card border border-border bg-surface p-5"
            />
          ))}
        </div>
      ) : sources.length === 0 ? (
        <div className="rounded-card border border-border bg-surface p-8 text-center">
          <div
            className={
              'mx-auto mb-3 flex h-12 w-12 items-center justify-center ' +
              'rounded-control bg-accent-soft text-accent'
            }
          >
            <BookOpen size={24} aria-hidden="true" />
          </div>
          <h2 className="text-lg font-extrabold">В базе знаний пока нет источников</h2>
          <p className="mx-auto mb-5 mt-2 max-w-md text-sm text-secondary">
            Добавьте прайс-лист, условия доставки или частые вопросы —
            ИИ будет находить нужные фрагменты и отвечать по ним.
          </p>
          <Link href="/dashboard/knowledge/new" className={buttonClasses()}>
            <Plus size={16} aria-hidden="true" />
            Создать первый источник
          </Link>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-card border border-border bg-surface p-8 text-center">
          <p className="text-sm text-secondary">
            Ничего не найдено по запросу «{query}»
          </p>
          <Button
            variant="ghost"
            className="mt-3"
            onClick={() => setQuery('')}
          >
            Сбросить поиск
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {filtered.map(source => (
            <article
              key={source.id}
              className="flex min-w-0 flex-col gap-3 rounded-card border border-border bg-surface p-5 justify-between"
            >
              <div>
                <h2 className="break-words text-[17px] font-extrabold text-ink">
                  {source.name}
                </h2>
                <p className="mt-1.5 text-xs text-secondary">
                  {source.chunkCount}{' '}
                  {pluralize(source.chunkCount, [
                    'фрагмент',
                    'фрагмента',
                    'фрагментов',
                  ])}{' '}
                  · {source.charCount.toLocaleString('ru-RU')} симв.
                </p>
                <p className="mt-1 text-xs text-secondary">
                  Используют:{' '}
                  <span className="font-semibold text-ink">
                    {source.agentCount}{' '}
                    {pluralize(source.agentCount, [
                      'агент',
                      'агента',
                      'агентов',
                    ])}
                  </span>
                </p>
              </div>

              <div className="pt-2 border-t border-border/60 flex items-center justify-between gap-2">
                <span className="text-[11px] text-secondary">
                  {new Date(source.updatedAt).toLocaleDateString('ru-RU', {
                    day: 'numeric',
                    month: 'short',
                  })}
                </span>
                <Link
                  href={`/dashboard/knowledge/${encodeURIComponent(source.id)}`}
                  className={buttonClasses('ghost')}
                >
                  Настроить
                </Link>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
