'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button, Card, Input, Select, Switch, Textarea, buttonClasses } from '@/components/ui';
import { WhatsAppPanel } from './whatsapp-panel';
import { defaultAgent, normalizeAgent } from '@/lib/agent';
import { api } from '@/lib/api';
import type { AgentInput } from '@/lib/types';

const variables = ['client_name', 'client_phone', 'current_date', 'current_time'];
type ErrorField = 'name' | 'systemPrompt' | 'buffer' | 'temperature' | 'delay' | 'resume' | 'delimiter';
type Errors = Partial<Record<ErrorField, string>>;
const labelClass = 'flex min-w-0 flex-col gap-1.5 text-[13px] font-semibold text-tertiary';
const hintClass = 'text-xs font-normal leading-relaxed text-secondary';
const headingClass = 'text-[17px] font-extrabold';

function validate(agent: AgentInput): Errors {
  const errors: Errors = {};
  if (!agent.name.trim()) errors.name = 'Введите название агента';
  if (!agent.systemPrompt.trim()) errors.systemPrompt = 'Введите системный промпт';
  if (agent.systemPrompt.length > 16000) errors.systemPrompt = 'Не более 16 000 символов';
  if (!Number.isInteger(agent.bufferSeconds) || agent.bufferSeconds < 0 || agent.bufferSeconds > 60) {
    errors.buffer = 'Введите целое число от 0 до 60';
  }
  if (!Number.isFinite(agent.temperature) || agent.temperature < 0 || agent.temperature > 1) {
    errors.temperature = 'Введите значение от 0 до 1';
  }
  if (agent.splittingConfig.enabled) {
    const delay = agent.splittingConfig.fixedDelaySeconds;
    if (!Number.isInteger(delay) || delay < 0 || delay > 30) {
      errors.delay = 'Введите целое число от 0 до 30';
    }
    if (agent.splittingConfig.delimiter === 'custom' && !agent.splittingConfig.customDelimiter?.trim()) {
      errors.delimiter = 'Введите разделитель';
    }
  }
  if (agent.pauseConfig.userIntervention &&
      (!Number.isFinite(agent.pauseConfig.autoResumeHours) || agent.pauseConfig.autoResumeHours < 0)) {
    errors.resume = 'Введите число не меньше 0';
  }
  return errors;
}

function FieldError({ text }: { text?: string }) {
  return text ? <span className="text-xs font-normal text-error-ink">{text}</span> : null;
}

export function AgentForm({ agentId }: { agentId?: string }) {
  const router = useRouter();
  const [agent, setAgent] = useState<AgentInput>(defaultAgent);
  const [initial, setInitial] = useState<AgentInput>(defaultAgent);
  const [loading, setLoading] = useState(Boolean(agentId));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [loadError, setLoadError] = useState('');
  const [revision, setRevision] = useState(0);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const dirty = JSON.stringify(agent) !== JSON.stringify(initial);
  const switchContainer = 'flex min-h-11 items-center justify-between gap-3 ' +
    'rounded-control border border-border px-3';
  const chipClass = 'min-h-11 rounded-md border border-field bg-background px-2.5 ' +
    'font-mono text-xs hover:bg-accent-soft';

  useEffect(() => {
    if (!agentId) return;
    let cancelled = false;
    setLoading(true);
    setLoadError('');
    api.agent(agentId).then(result => {
      if (cancelled) return;
      const normalized = normalizeAgent(result);
      setAgent(normalized);
      setInitial(normalized);
    }).catch((err: unknown) => {
      if (!cancelled) {
        setLoadError(err instanceof Error ? err.message : 'Не удалось загрузить агента');
      }
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [agentId, revision]);

  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [dirty]);

  function insertVariable(name: string) {
    const textarea = promptRef.current;
    if (!textarea) return;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const value = `{{${name}}}`;
    setAgent(current => ({
      ...current,
      systemPrompt: current.systemPrompt.slice(0, start) + value + current.systemPrompt.slice(end),
    }));
    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(start + value.length, start + value.length);
    });
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validation = validate(agent);
    setErrors(validation);
    if (Object.keys(validation).length) return;
    setSaving(true);
    setError('');
    try {
      const result = agentId ? await api.updateAgent(agentId, agent) : await api.createAgent(agent);
      const normalized = normalizeAgent(result);
      setAgent(normalized);
      setInitial(normalized);
      if (!agentId) router.replace(`/dashboard/agents/${encodeURIComponent(result.id)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось сохранить агента');
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!agentId || !window.confirm('Удалить агента?')) return;
    setSaving(true);
    setError('');
    try {
      await api.deleteAgent(agentId);
      setInitial(agent);
      router.replace('/dashboard/agents');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось удалить агента');
      setSaving(false);
    }
  }

  if (loading) return <p className="p-8 text-sm text-secondary">Загрузка агента…</p>;
  if (loadError) {
    return (
      <div className="space-y-4 p-8">
        <p role="alert" className="text-error-ink">{loadError}</p>
        <Button type="button" variant="ghost" onClick={() => setRevision(value => value + 1)}>
          Повторить
        </Button>
      </div>
    );
  }

  const title = agentId ? initial.name : 'Новый агент';
  return (
    <div className="mx-auto max-w-[1240px] px-4 py-8 md:px-10 md:pb-12">
      <form onSubmit={save} noValidate className="flex flex-col gap-6">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <nav aria-label="Хлебные крошки" className="break-words text-[13px] text-secondary">
              <Link href="/dashboard/agents" className="text-accent">Агенты</Link> / {title}
            </nav>
            <h1 className="mt-1 break-words text-[28px] font-extrabold tracking-tight">{title}</h1>
          </div>
          <div className="flex flex-wrap gap-2">
            {agentId && (
              <>
                <Button type="button" variant="danger" disabled={saving} onClick={() => void remove()}>
                  Удалить
                </Button>
                <Link href={`/dashboard/simulator?agentId=${encodeURIComponent(agentId)}`}
                  className={buttonClasses('ghost')}>
                  Проверить в симуляторе
                </Link>
              </>
            )}
            <Button type="submit" disabled={!dirty || saving}>
              {saving ? 'Сохранение…' : 'Сохранить'}
            </Button>
          </div>
        </header>
        {error && <div role="alert" className="rounded-control bg-error p-3 text-sm text-error-dark">{error}</div>}
        <div className="grid min-w-0 grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="flex min-w-0 flex-col gap-5">
            <Card className="flex flex-col gap-[18px]">
              <h2 className={headingClass}>Основное</h2>
              <div className="grid gap-4 sm:grid-cols-2 sm:items-end">
                <label className={labelClass}>
                  Название агента
                  <Input value={agent.name} onChange={e => setAgent({ ...agent, name: e.target.value })}
                    aria-invalid={Boolean(errors.name)} />
                  <FieldError text={errors.name} />
                </label>
                <div className={switchContainer}>
                  <span id="agent-active" className="text-[13px] font-semibold text-tertiary">
                    Агент активен
                  </span>
                  <Switch aria-labelledby="agent-active" pressed={agent.isActive}
                    onPressedChange={isActive => setAgent({ ...agent, isActive })} />
                </div>
              </div>
            </Card>
            <Card className="flex flex-col gap-[18px]">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className={headingClass}>Системный промпт</h2>
                <span className={hintClass}>{agent.systemPrompt.length} / 16 000 символов</span>
              </div>
              <label className={labelClass}>
                <span className="sr-only">Текст системного промпта</span>
                <Textarea ref={promptRef} rows={10} value={agent.systemPrompt}
                  aria-invalid={Boolean(errors.systemPrompt)}
                  onChange={e => setAgent({ ...agent, systemPrompt: e.target.value })} />
                <FieldError text={errors.systemPrompt} />
              </label>
              <div className="flex flex-col gap-2">
                <span className="text-[13px] font-semibold text-tertiary">
                  Переменные — нажмите, чтобы вставить
                </span>
                <div className="flex flex-wrap gap-2">
                  {variables.map(variable => (
                    <button key={variable} type="button" onClick={() => insertVariable(variable)}
                      className={chipClass}>
                      {`{{${variable}}}`}
                    </button>
                  ))}
                </div>
              </div>
            </Card>
            <Card className="flex flex-col gap-[18px]">
              <h2 className={headingClass}>Модель</h2>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className={labelClass}>
                  Модель
                  <Select value={agent.model} onChange={e => setAgent({ ...agent, model: e.target.value })}>
                    <option value="gpt-4o-mini">gpt-4o-mini</option>
                    <option value="gpt-4o">gpt-4o</option>
                    <option value="claude-3-5-sonnet">claude-3-5-sonnet</option>
                  </Select>
                </label>
                <label className={labelClass}>
                  <span>Температура: <span className="font-mono">{agent.temperature}</span></span>
                  <input type="range" min="0" max="1" step="0.1" value={agent.temperature}
                    className="min-h-11 w-full accent-accent"
                    onChange={e => setAgent({ ...agent, temperature: e.target.valueAsNumber })} />
                  <span className={`flex justify-between ${hintClass}`}>
                    <span>Точнее</span>
                    <span>Креативнее</span>
                  </span>
                  <FieldError text={errors.temperature} />
                </label>
              </div>
            </Card>
            <Card className="flex flex-col gap-[18px]">
              <h2 className={headingClass}>Буфер входящих сообщений</h2>
              <p className="text-[13px] leading-relaxed text-secondary">
                Клиенты часто пишут несколькими короткими сообщениями.
                Агент ждёт паузу и отвечает на всё сразу.
                Каждое новое сообщение продлевает ожидание.
              </p>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className={labelClass}>
                  Ждать после последнего сообщения, сек
                  <Input type="number" min="0" max="60"
                    value={Number.isNaN(agent.bufferSeconds) ? '' : agent.bufferSeconds}
                    onChange={e => setAgent({ ...agent, bufferSeconds: e.target.valueAsNumber })} />
                  <span className={hintClass}>0 — отвечать сразу. Рекомендуем 5–10.</span>
                  <FieldError text={errors.buffer} />
                </label>
                <div className="rounded-control bg-background p-3 text-xs">
                  <p className="mb-2 text-[13px] font-semibold text-tertiary">Как это выглядит</p>
                  <p className="leading-relaxed">
                    Здравствуйте · хочу букет · на завтра →{' '}
                    <b>1 запрос к модели</b>
                  </p>
                </div>
              </div>
            </Card>
            <Card className="flex flex-col gap-[18px]">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className={headingClass}>Деление ответа на сообщения</h2>
                  <p className={hintClass}>
                    Длинный ответ уходит частями с паузой — как пишет
                    человек
                  </p>
                </div>
                <Switch aria-label="Деление ответа" pressed={agent.splittingConfig.enabled}
                  onPressedChange={enabled => setAgent({
                    ...agent, splittingConfig: { ...agent.splittingConfig, enabled },
                  })} />
              </div>
              {agent.splittingConfig.enabled && (
                <>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <label className={labelClass}>
                      Делить
                      <Select value={agent.splittingConfig.delimiter} onChange={e => setAgent({
                        ...agent, splittingConfig: {
                          ...agent.splittingConfig,
                          delimiter: e.target.value as AgentInput['splittingConfig']['delimiter'],
                        },
                      })}>
                        <option value="double_newline">По абзацам (пустая строка)</option>
                        <option value="newline">По строкам</option>
                        <option value="custom">По своему разделителю</option>
                      </Select>
                    </label>
                    <label className={labelClass}>
                      Пауза между частями, сек
                      <Input type="number" min="0" max="30"
                        value={Number.isNaN(agent.splittingConfig.fixedDelaySeconds)
                          ? '' : agent.splittingConfig.fixedDelaySeconds}
                        onChange={e => setAgent({ ...agent, splittingConfig: {
                          ...agent.splittingConfig, fixedDelaySeconds: e.target.valueAsNumber,
                        } })} />
                      <FieldError text={errors.delay} />
                    </label>
                  </div>
                  {agent.splittingConfig.delimiter === 'custom' && (
                    <label className={labelClass}>
                      Свой разделитель
                      <Input value={agent.splittingConfig.customDelimiter || ''} onChange={e => setAgent({
                        ...agent, splittingConfig: { ...agent.splittingConfig, customDelimiter: e.target.value },
                      })} />
                      <FieldError text={errors.delimiter} />
                    </label>
                  )}
                  <p className={hintClass}>
                    Если клиент напишет, пока части ещё отправляются,
                    неотправленные части отменяются
                    и агент отвечает заново.
                  </p>
                </>
              )}
            </Card>
            <Card className="flex flex-col gap-[18px]">
              <div className="flex items-center justify-between gap-3">
                <div><h2 className={headingClass}>Пауза при ответе оператора</h2>
                  <p className={hintClass}>
                    Когда оператор пишет клиенту сам,
                    агент замолкает в этом диалоге
                  </p>
                </div>
                <Switch
                  aria-label="Пауза при ответе оператора"
                  pressed={agent.pauseConfig.userIntervention}
                  onPressedChange={userIntervention => setAgent({
                    ...agent, pauseConfig: { ...agent.pauseConfig, userIntervention },
                  })} />
              </div>
              {agent.pauseConfig.userIntervention && (
                <label className={`${labelClass} max-w-[280px]`}>
                  Снять паузу автоматически через, ч
                  <Input type="number" min="0"
                    value={Number.isNaN(agent.pauseConfig.autoResumeHours) ? '' : agent.pauseConfig.autoResumeHours}
                    onChange={e => setAgent({ ...agent, pauseConfig: {
                      ...agent.pauseConfig, autoResumeHours: e.target.valueAsNumber,
                    } })} />
                  <span className={hintClass}>0 — только вручную</span>
                  <FieldError text={errors.resume} />
                </label>
              )}
            </Card>
          </div>
          <WhatsAppPanel agentId={agentId} />
        </div>
      </form>
    </div>
  );
}
