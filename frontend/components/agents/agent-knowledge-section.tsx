'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Card, Input, Switch } from '@/components/ui';
import { api } from '@/lib/api';
import { pluralize } from '@/lib/format';
import type { AgentKnowledgeConfig, KnowledgeSourceSummary } from '@/lib/types';

interface AgentKnowledgeSectionProps {
  value: AgentKnowledgeConfig;
  onChange: (cfg: AgentKnowledgeConfig) => void;
  errors: {
    knowledge?: string;
    knowledgeTopK?: string;
    knowledgeMaxChars?: string;
  };
}

export function AgentKnowledgeSection({
  value,
  onChange,
  errors,
}: AgentKnowledgeSectionProps) {
  const [sources, setSources] = useState<KnowledgeSourceSummary[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .knowledgeSources()
      .then(res => {
        if (active) setSources(res);
      })
      .catch(() => {
        if (active) setSources([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  function toggleSource(id: string) {
    const nextIds = value.sourceIds.includes(id)
      ? value.sourceIds.filter(sId => sId !== id)
      : [...value.sourceIds, id];
    onChange({ ...value, sourceIds: nextIds });
  }

  const headingClass = 'text-[17px] font-extrabold';
  const labelClass =
    'flex min-w-0 flex-col gap-1.5 text-[13px] font-semibold text-tertiary';
  const hintClass = 'text-xs font-normal leading-relaxed text-secondary';
  const errorClass = 'text-xs text-error-ink';
  const switchContainer =
    'flex min-h-11 items-center justify-between gap-3 rounded-control ' +
    'border border-border bg-background px-3 py-2';

  return (
    <Card className="flex flex-col gap-[18px]">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className={headingClass}>База знаний</h2>
        <span className={hintClass}>
          Поиск по текстам компании и вставка в промпт
        </span>
      </div>

      <div className={switchContainer}>
        <span
          id="knowledge-enabled"
          className="text-[13px] font-semibold text-tertiary"
        >
          Отвечать по базе знаний
        </span>
        <Switch
          aria-labelledby="knowledge-enabled"
          pressed={value.enabled}
          onPressedChange={enabled => onChange({ ...value, enabled })}
        />
      </div>

      {value.enabled && (
        <div className="flex flex-col gap-4 pt-1">
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-semibold text-tertiary">
                Источники знаний организации
              </span>
              <Link
                href="/dashboard/knowledge"
                className="text-xs font-bold text-accent hover:underline"
              >
                Управлять источниками →
              </Link>
            </div>

            {loading ? (
              <p className="text-xs text-secondary">
                Загрузка источников…
              </p>
            ) : sources.length === 0 ? (
              <div className="rounded-control border border-border bg-background p-3 text-xs text-secondary">
                {'В организации пока нет источников знаний. '}
                <Link
                  href="/dashboard/knowledge/new"
                  className="font-bold text-accent hover:underline"
                >
                  Создать первый источник
                </Link>
              </div>
            ) : (
              <div className="flex flex-col gap-1.5 rounded-control border border-border bg-background p-3">
                {sources.map(src => {
                  const isChecked = value.sourceIds.includes(src.id);
                  return (
                    <label
                      key={src.id}
                      className={
                        'flex items-center gap-2.5 text-xs text-ink ' +
                        'cursor-pointer select-none py-1'
                      }
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => toggleSource(src.id)}
                        className="h-4 w-4 rounded accent-accent"
                      />
                      <span className="font-semibold">{src.name}</span>
                      <span className="text-secondary text-[11px]">
                        ({src.chunkCount}{' '}
                        {pluralize(src.chunkCount, [
                          'фрагмент',
                          'фрагмента',
                          'фрагментов',
                        ])}
                        )
                      </span>
                    </label>
                  );
                })}
              </div>
            )}

            {errors.knowledge && (
              <span role="alert" className={errorClass}>
                {errors.knowledge}
              </span>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className={labelClass}>
              Сколько фрагментов подставлять
              <Input
                type="number"
                min="1"
                max="10"
                value={Number.isNaN(value.topK) ? '' : value.topK}
                onChange={e =>
                  onChange({
                    ...value,
                    topK: e.target.valueAsNumber,
                  })
                }
              />
              <span className={hintClass}>От 1 до 10 (по умолчанию 4)</span>
              {errors.knowledgeTopK && (
                <span role="alert" className={errorClass}>
                  {errors.knowledgeTopK}
                </span>
              )}
            </label>

            <label className={labelClass}>
              Максимум символов из базы
              <Input
                type="number"
                min="500"
                max="8000"
                step="100"
                value={Number.isNaN(value.maxChars) ? '' : value.maxChars}
                onChange={e =>
                  onChange({
                    ...value,
                    maxChars: e.target.valueAsNumber,
                  })
                }
              />
              <span className={hintClass}>
                Чем больше, тем дороже ответ (500–8000)
              </span>
              {errors.knowledgeMaxChars && (
                <span role="alert" className={errorClass}>
                  {errors.knowledgeMaxChars}
                </span>
              )}
            </label>
          </div>
        </div>
      )}
    </Card>
  );
}
