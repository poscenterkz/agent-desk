'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Plus, Sparkles, Wrench } from 'lucide-react';
import { FunctionDrawer } from '@/components/agents/function-drawer';
import {
  FUNCTION_TEMPLATES,
  type FunctionTemplateItem,
} from '@/components/agents/function-templates';
import { Badge, Button, Switch, buttonClasses } from '@/components/ui';
import { api } from '@/lib/api';
import { useCurrentRole } from '@/lib/hooks/use-current-role';
import type { Agent, AgentFunction, AgentFunctionInput } from '@/lib/types';

export default function AgentFunctionsPage() {
  const { isOperator } = useCurrentRole();
  const params = useParams<{ id: string }>();
  const agentId = params.id;

  const [agent, setAgent] = useState<Agent | null>(null);
  const [functions, setFunctions] = useState<AgentFunction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selectedFunction, setSelectedFunction] = useState<
    AgentFunction | AgentFunctionInput | null
  >(null);

  const loadData = useCallback(async () => {
    if (!agentId) return;
    setLoading(true);
    setError('');
    try {
      const [agentRes, funcsRes] = await Promise.all([
        api.agent(agentId),
        api.functions(agentId),
      ]);
      setAgent(agentRes);
      setFunctions(funcsRes);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Не удалось загрузить функции',
      );
    } finally {
      setLoading(false);
    }
  }, [agentId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleToggleActive(fn: AgentFunction) {
    if (togglingId) return;
    const nextState = !fn.isActive;
    setTogglingId(fn.id);
    setFunctions(current =>
      current.map(item =>
        item.id === fn.id ? { ...item, isActive: nextState } : item,
      ),
    );
    try {
      await api.updateFunction(agentId, fn.id, { isActive: nextState });
    } catch (err) {
      setFunctions(current =>
        current.map(item =>
          item.id === fn.id ? { ...item, isActive: fn.isActive } : item,
        ),
      );
      alert(
        err instanceof Error
          ? err.message
          : 'Не удалось обновить статус функции',
      );
    } finally {
      setTogglingId(null);
    }
  }

  function handleCreateNew() {
    setSelectedFunction(null);
    setDrawerOpen(true);
  }

  function handleEdit(fn: AgentFunction) {
    setSelectedFunction(fn);
    setDrawerOpen(true);
  }

  function handleUseTemplate(template: FunctionTemplateItem) {
    setSelectedFunction(template.data);
    setDrawerOpen(true);
  }

  const responseModeLabels: Record<AgentFunction['responseMode'], string> = {
    ai: 'Ответ: ИИ',
    template: 'Ответ: шаблон',
    silent: 'Ответ: молча',
  };

  return (
    <div className="mx-auto max-w-[1240px] px-4 py-8 md:px-10 md:pb-12">
      <div className="flex flex-col gap-6">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <nav
              aria-label="Хлебные крошки"
              className="break-words text-[13px] text-secondary"
            >
              <Link href="/dashboard/agents" className="text-accent">
                Агенты
              </Link>{' '}
              /{' '}
              <Link
                href={`/dashboard/agents/${encodeURIComponent(agentId)}`}
                className="text-accent"
              >
                {agent ? agent.name : 'Агент'}
              </Link>{' '}
              / Функции
            </nav>
            <h1 className="mt-1 break-words text-[28px] font-extrabold tracking-tight">
              Функции · {functions.length}
            </h1>
          </div>

          <div className="flex flex-wrap gap-2">
            <Link
              href={`/dashboard/agents/${encodeURIComponent(agentId)}`}
              className={buttonClasses('ghost')}
            >
              ← К настройкам агента
            </Link>
            {!isOperator && (
              <Button type="button" onClick={handleCreateNew}>
                <Plus size={16} aria-hidden="true" />
                Создать функцию
              </Button>
            )}
          </div>
        </header>

        {error && (
          <div
            role="alert"
            className="rounded-card border border-border bg-surface p-5"
          >
            <p className="text-sm text-error-ink">{error}</p>
            <Button
              variant="ghost"
              className="mt-3"
              onClick={() => void loadData()}
            >
              Повторить
            </Button>
          </div>
        )}

        {loading ? (
          <p className="p-8 text-sm text-secondary">
            Загрузка функций агента…
          </p>
        ) : functions.length === 0 ? (
          <div className="rounded-card border border-border bg-surface p-8 text-center sm:p-12">
            <div
              className={
                'mx-auto mb-4 flex h-12 w-12 items-center ' +
                'justify-center rounded-full bg-accent-soft text-accent'
              }
            >
              <Wrench size={24} aria-hidden="true" />
            </div>
            <h2 className="text-lg font-extrabold text-ink">
              У агента пока нет функций
            </h2>
            <p className="mx-auto mb-6 mt-2 max-w-lg text-sm text-secondary leading-relaxed">
              Функции (tool calling) позволяют модели собирать контакты,
              передавать лиды в CRM или ставить диалог на паузу.
              Выберите готовый шаблон для быстрого старта:
            </p>

            <div className="mx-auto flex max-w-xl flex-col gap-3 sm:flex-row">
              {FUNCTION_TEMPLATES.map(tpl => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => handleUseTemplate(tpl)}
                  className={
                    'flex flex-1 flex-col items-start gap-2 ' +
                    'rounded-card border border-border bg-background ' +
                    'p-4 text-left transition-colors hover:border-accent'
                  }
                >
                  <div className="flex items-center gap-1.5 text-xs font-bold text-accent">
                    <Sparkles size={14} aria-hidden="true" />
                    <span>{tpl.title}</span>
                  </div>
                  <p className="text-xs text-secondary leading-relaxed">
                    {tpl.description}
                  </p>
                </button>
              ))}
            </div>

            <div className="mt-6">
              <Button
                type="button"
                variant="ghost"
                onClick={handleCreateNew}
              >
                Создать пустую функцию с нуля
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-secondary">
                Нажмите на функцию для редактирования параметров
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-secondary">
                  Шаблоны:
                </span>
                {FUNCTION_TEMPLATES.map(tpl => (
                  <Button
                    key={tpl.id}
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => handleUseTemplate(tpl)}
                  >
                    <Sparkles size={13} aria-hidden="true" />
                    {tpl.title}
                  </Button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {functions.map(fn => (
                <article
                  key={fn.id}
                  className={
                    'flex min-w-0 flex-col justify-between ' +
                    'rounded-card border border-border bg-surface p-5 ' +
                    'transition-colors hover:border-accent'
                  }
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => handleEdit(fn)}
                        className={
                          'text-left font-mono text-[15px] font-extrabold ' +
                          'text-ink hover:text-accent break-all'
                        }
                      >
                        {fn.name}
                      </button>
                      <Switch
                        pressed={fn.isActive}
                        disabled={togglingId === fn.id}
                        onPressedChange={() => void handleToggleActive(fn)}
                        aria-label={`Активность функции ${fn.name}`}
                      />
                    </div>

                    <p
                      onClick={() => handleEdit(fn)}
                      className={
                        'mt-2 cursor-pointer text-xs leading-relaxed ' +
                        'text-secondary line-clamp-2'
                      }
                      title={fn.description}
                    >
                      {fn.description}
                    </p>
                  </div>

                  <div className="mt-4 flex flex-wrap items-center gap-1.5 pt-3 border-t border-border/60">
                    <Badge tone="neutral">
                      {responseModeLabels[fn.responseMode]}
                    </Badge>
                    {fn.afterAction === 'pause' && (
                      <Badge tone="warning">После: пауза</Badge>
                    )}
                    {fn.afterAction === 'switch_prompt' && (
                      <Badge tone="neutral">
                        →{' '}
                        {fn.targetPromptId === 'main'
                          ? 'Основной'
                          : agent?.prompts?.find(
                              p => p.id === fn.targetPromptId,
                            )?.name ||
                            fn.targetPromptId ||
                            'Основной'}
                      </Badge>
                    )}
                    {Boolean(fn.webhook?.url) && (
                      <Badge tone="info">Вебхук</Badge>
                    )}
                  </div>
                </article>
              ))}
            </div>
          </div>
        )}
      </div>

      <FunctionDrawer
        open={drawerOpen}
        agentId={agentId}
        prompts={agent?.prompts ?? []}
        initial={selectedFunction}
        onClose={() => setDrawerOpen(false)}
        onSaved={loadData}
        readOnly={isOperator}
      />
    </div>
  );
}
