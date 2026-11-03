'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Button,
  Card,
  ConfirmDialog,
  Input,
  Select,
  Switch,
  TagInput,
  Textarea,
  buttonClasses,
} from '@/components/ui';
import { AgentLimitsSection } from './agent-limits-section';
import { AgentPromptsSection } from './agent-prompts-section';
import { AgentKnowledgeSection } from './agent-knowledge-section';
import { AgentScheduleSection } from './agent-schedule-section';
import { AgentReplyModeSection } from './agent-reply-mode-section';
import { AgentFollowupsSection } from './agent-followups-section';
import { AgentReplyFilterSection } from './agent-reply-filter-section';
import { AgentReadinessCard } from './agent-readiness-card';
import { WhatsAppPanel, type WhatsAppPanelState } from './whatsapp-panel';
import { defaultAgent, normalizeAgent } from '@/lib/agent';
import { ApiError, api } from '@/lib/api';
import { useCurrentRole } from '@/lib/hooks/use-current-role';
import { validateIntervals } from '@/lib/schedule';
import type {
  AgentInput,
  DayOfWeek,
  LlmCredential,
  LlmCredentialModel,
  LlmCredentialModels,
  LlmProviderCatalog,
} from '@/lib/types';

const variables = ['client_name', 'client_phone', 'current_date', 'current_time'];
const delayModes = [
  { value: 'fixed', label: 'Фиксированная' },
  { value: 'random', label: 'Случайная' },
  { value: 'typing', label: 'Как печатает человек' },
] as const;
const russianTimezones = [
  { value: 'Europe/Kaliningrad', offset: '+02:00' },
  { value: 'Europe/Moscow', offset: '+03:00' },
  { value: 'Europe/Samara', offset: '+04:00' },
  { value: 'Asia/Yekaterinburg', offset: '+05:00' },
  { value: 'Asia/Omsk', offset: '+06:00' },
  { value: 'Asia/Krasnoyarsk', offset: '+07:00' },
  { value: 'Asia/Irkutsk', offset: '+08:00' },
  { value: 'Asia/Yakutsk', offset: '+09:00' },
  { value: 'Asia/Vladivostok', offset: '+10:00' },
  { value: 'Asia/Magadan', offset: '+11:00' },
  { value: 'Asia/Kamchatka', offset: '+12:00' },
] as const;
type ErrorField =
  | 'name'
  | 'systemPrompt'
  | 'buffer'
  | 'temperature'
  | 'contextMessages'
  | 'contextAge'
  | 'delay'
  | 'randomMin'
  | 'randomMax'
  | 'delayRange'
  | 'resume'
  | 'delimiter'
  | 'toolCallsLimit'
  | 'dailyTokens'
  | 'clientDailyTokens'
  | 'limitMessage'
  | 'knowledge'
  | 'knowledgeTopK'
  | 'knowledgeMaxChars'
  | 'offHoursMessage'
  | 'schedule'
  | 'followUps'
  | 'model'
  | 'llmCredentialId'
  | 'replyFilter';
type Errors = Partial<Record<ErrorField, string>> & {
  prompts?: Record<string, { name?: string; content?: string }>;
};
const labelClass = 'flex min-w-0 flex-col gap-1.5 text-[13px] font-semibold text-tertiary';
const hintClass = 'text-xs font-normal leading-relaxed text-secondary';
const headingClass = 'text-[17px] font-extrabold';

function validate(agent: AgentInput): Errors {
  const errors: Errors = {};
  if (!agent.name.trim()) errors.name = 'Введите название агента';
  if (!agent.systemPrompt.trim()) errors.systemPrompt = 'Введите системный промпт';
  if (agent.systemPrompt.length > 16000) errors.systemPrompt = 'Не более 16 000 символов';
  if (!agent.model.trim() && !agent.llmCredentialId) errors.model = 'Выберите модель';
  if (agent.model.length > 200) errors.model = 'Не более 200 символов';
  if (!Number.isInteger(agent.bufferSeconds) || agent.bufferSeconds < 0 || agent.bufferSeconds > 60) {
    errors.buffer = 'Введите целое число от 0 до 60';
  }
  if (!Number.isFinite(agent.temperature) || agent.temperature < 0 || agent.temperature > 1) {
    errors.temperature = 'Введите значение от 0 до 1';
  }
  if (!Number.isInteger(agent.contextConfig.maxMessages) ||
      agent.contextConfig.maxMessages < 1 || agent.contextConfig.maxMessages > 100) {
    errors.contextMessages = 'Введите целое число от 1 до 100';
  }
  if (!Number.isFinite(agent.contextConfig.maxAgeHours) || agent.contextConfig.maxAgeHours < 0) {
    errors.contextAge = 'Введите число не меньше 0';
  }
  if (agent.splittingConfig.enabled) {
    if (agent.splittingConfig.delayMode === 'fixed') {
      const delay = agent.splittingConfig.fixedDelaySeconds;
      if (!Number.isInteger(delay) || delay < 0 || delay > 30) {
        errors.delay = 'Введите целое число от 0 до 30';
      }
    }
    if (agent.splittingConfig.delayMode === 'random') {
      const min = agent.splittingConfig.randomMinSeconds;
      const max = agent.splittingConfig.randomMaxSeconds;
      if (!Number.isFinite(min) || min < 0) errors.randomMin = 'Введите число не меньше 0';
      if (!Number.isFinite(max) || max < 0) errors.randomMax = 'Введите число не меньше 0';
      if (Number.isFinite(min) && Number.isFinite(max) && min > max) {
        errors.delayRange = 'Значение «от» должно быть не больше «до»';
      }
    }
    if (agent.splittingConfig.delimiter === 'custom' && !agent.splittingConfig.customDelimiter?.trim()) {
      errors.delimiter = 'Введите разделитель';
    }
  }
  if (agent.pauseConfig.userIntervention &&
      (!Number.isFinite(agent.pauseConfig.autoResumeHours) || agent.pauseConfig.autoResumeHours < 0)) {
    errors.resume = 'Введите число не меньше 0';
  }
  const toolLimit = agent.toolCallsLimit ?? 10;
  if (!Number.isInteger(toolLimit) || toolLimit < 1 || toolLimit > 30) {
    errors.toolCallsLimit = 'Введите целое число от 1 до 30';
  }
  const limits = agent.limitsConfig;
  if (
    !Number.isInteger(limits.dailyTokens) ||
    limits.dailyTokens < 0 ||
    limits.dailyTokens > 100_000_000
  ) {
    errors.dailyTokens = 'Введите целое число от 0 до 100 000 000';
  }
  if (
    !Number.isInteger(limits.clientDailyTokens) ||
    limits.clientDailyTokens < 0 ||
    limits.clientDailyTokens > 10_000_000
  ) {
    errors.clientDailyTokens = 'Введите целое число от 0 до 10 000 000';
  }
  if (limits.limitMessage.length > 500) {
    errors.limitMessage = 'Не более 500 символов';
  }
  const knowledge = agent.knowledgeConfig;
  if (knowledge.enabled) {
    if (knowledge.sourceIds.length === 0) {
      errors.knowledge = 'Выберите хотя бы один источник знаний';
    }
    if (
      !Number.isInteger(knowledge.topK) ||
      knowledge.topK < 1 ||
      knowledge.topK > 10
    ) {
      errors.knowledgeTopK = 'Введите целое число от 1 до 10';
    }
    if (
      !Number.isInteger(knowledge.maxChars) ||
      knowledge.maxChars < 500 ||
      knowledge.maxChars > 8000
    ) {
      errors.knowledgeMaxChars = 'Введите целое число от 500 до 8000';
    }
  }
  const promptErrors: Record<string, { name?: string; content?: string }> = {};
  const seenNames = new Set<string>();
  seenNames.add('основной');
  seenNames.add('main');

  agent.prompts.forEach((p, idx) => {
    const pErr: { name?: string; content?: string } = {};
    const trimmedName = p.name.trim();
    if (!trimmedName) {
      pErr.name = 'Введите название промпта';
    } else if (trimmedName.length > 60) {
      pErr.name = 'Не более 60 символов';
    } else if (seenNames.has(trimmedName.toLowerCase())) {
      pErr.name = 'Название должно быть уникальным';
    } else {
      seenNames.add(trimmedName.toLowerCase());
    }

    if (!p.content.trim()) {
      pErr.content = 'Введите текст промпта';
    } else if (p.content.length > 16000) {
      pErr.content = 'Не более 16 000 символов';
    }

    if (pErr.name || pErr.content) {
      promptErrors[p.id] = pErr;
    }
  });

  if (Object.keys(promptErrors).length > 0) {
    errors.prompts = promptErrors;
  }
  if (agent.scheduleConfig.enabled) {
    if (
      agent.scheduleConfig.offHoursMode === 'message' &&
      !agent.scheduleConfig.offHoursMessage.trim()
    ) {
      errors.offHoursMessage = 'Введите сообщение для нерабочего времени';
    }
    if (agent.scheduleConfig.offHoursMessage.length > 500) {
      errors.offHoursMessage = 'Не более 500 символов';
    }
    for (const day of Object.keys(agent.scheduleConfig.days) as DayOfWeek[]) {
      const dayIntervals = agent.scheduleConfig.days[day];
      if (dayIntervals && dayIntervals.length > 0) {
        const err = validateIntervals(dayIntervals);
        if (err) {
          errors.schedule = err;
          break;
        }
      }
    }
  }
  if (agent.followUpConfig.enabled) {
    if (agent.followUpConfig.steps.length === 0) {
      errors.followUps = 'Добавьте хотя бы один шаг дожима';
    }
    for (const step of agent.followUpConfig.steps) {
      if (!step.text.trim()) {
        errors.followUps = 'Заполните текст для всех шагов дожима';
        break;
      }
      if (step.delayMinutes < 1 || step.delayMinutes > 10080) {
        errors.followUps =
          'Задержка дожима должна быть от 1 минуты до 7 дней';
        break;
      }
    }
  }
  return errors;
}

function FieldError({ text }: { text?: string }) {
  return text ? <span className="text-xs font-normal text-error-ink">{text}</span> : null;
}

function credentialStatusLabel(status: LlmCredential['status']): string {
  if (status === 'ok') return 'Работает';
  if (status === 'invalid') return 'Неверный ключ';
  if (status === 'error') return 'Ошибка';
  return 'Не проверен';
}

export function AgentForm({ agentId }: { agentId?: string }) {
  const router = useRouter();
  const { isOperator } = useCurrentRole();
  const [agent, setAgent] = useState<AgentInput>(defaultAgent);
  const [initial, setInitial] = useState<AgentInput>(defaultAgent);
  const [loading, setLoading] = useState(Boolean(agentId));
  const [saving, setSaving] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [error, setError] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [activePromptTab, setActivePromptTab] = useState<string>('main');
  const [loadError, setLoadError] = useState('');
  const [revision, setRevision] = useState(0);
  const [functionsCount, setFunctionsCount] = useState(0);
  const [llmCatalog, setLlmCatalog] = useState<LlmProviderCatalog | null>(null);
  const [llmCredentials, setLlmCredentials] = useState<LlmCredential[]>([]);
  const [credentialsLoading, setCredentialsLoading] = useState(true);
  const [providersLoadError, setProvidersLoadError] = useState('');
  const [credentialsLoadError, setCredentialsLoadError] = useState('');
  const [credentialModels, setCredentialModels] = useState<LlmCredentialModel[]>([]);
  const [recommendedModels, setRecommendedModels] = useState<NonNullable<LlmCredentialModels['recommended']>>([]);
  const [modelsSource, setModelsSource] = useState<'provider' | 'suggested' | null>(null);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState('');
  const [modelsRevision, setModelsRevision] = useState(0);
  const [modelSearchOpen, setModelSearchOpen] = useState(false);
  const [modelSearch, setModelSearch] = useState('');
  const [whatsappState, setWhatsAppState] = useState<WhatsAppPanelState>({
    agentId,
    generation: 0,
    connection: null,
    loading: Boolean(agentId),
    error: '',
  });
  const prevAgentIdRef = useRef(agentId);
  if (prevAgentIdRef.current !== agentId) {
    prevAgentIdRef.current = agentId;
    setWhatsAppState({
      agentId,
      generation: 0,
      connection: null,
      loading: Boolean(agentId),
      error: '',
    });
  }
  const resetModelCredentialRef = useRef<string | null>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const dirty = JSON.stringify(agent) !== JSON.stringify(initial);
  const switchContainer = 'flex min-h-11 items-center justify-between gap-3 ' +
    'rounded-control border border-border px-3';
  const chipClass = 'min-h-11 rounded-md border border-field bg-background px-2.5 ' +
    'font-mono text-xs hover:bg-accent-soft';

  function updateContext(patch: Partial<AgentInput['contextConfig']>) {
    setAgent(current => ({
      ...current,
      contextConfig: { ...current.contextConfig, ...patch },
    }));
  }

  function updateSplitting(patch: Partial<AgentInput['splittingConfig']>) {
    setAgent(current => ({
      ...current,
      splittingConfig: { ...current.splittingConfig, ...patch },
    }));
  }

  function updatePause(patch: Partial<AgentInput['pauseConfig']>) {
    setAgent(current => ({
      ...current,
      pauseConfig: { ...current.pauseConfig, ...patch },
    }));
  }

  function updateKeywords(patch: Partial<AgentInput['keywordConfig']>) {
    setAgent(current => ({
      ...current,
      keywordConfig: { ...current.keywordConfig, ...patch },
    }));
  }

  function selectLlmCredential(value: string) {
    if ((value || null) === agent.llmCredentialId) return;
    resetModelCredentialRef.current = value || null;
    setModelSearchOpen(false);
    setModelSearch('');
    setErrors(current => ({
      ...current,
      llmCredentialId: undefined,
      model: undefined,
    }));
    setAgent(current => ({
      ...current,
      llmCredentialId: value || null,
      ...(value ? { model: '' } : {}),
    }));
  }

  useEffect(() => {
    let cancelled = false;
    api.llmProviders().then(data => {
      if (!cancelled) {
        setLlmCatalog(data);
        setProvidersLoadError('');
      }
    }).catch((err: unknown) => {
      if (!cancelled) {
        setProvidersLoadError(err instanceof Error
          ? err.message
          : 'Не удалось загрузить каталог провайдеров');
      }
    });
    api.llmCredentials().then(data => {
      if (!cancelled) {
        setLlmCredentials(data);
        setCredentialsLoadError('');
      }
    }).catch((err: unknown) => {
      if (!cancelled) {
        setCredentialsLoadError(err instanceof Error
          ? err.message
          : 'Не удалось загрузить ключи ИИ');
      }
    }).finally(() => {
      if (!cancelled) setCredentialsLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const credentialId = agent.llmCredentialId;
    if (!credentialId) {
      setCredentialModels([]);
      setRecommendedModels([]);
      setModelsSource(null);
      setModelsError('');
      setModelsLoading(false);
      return;
    }

    let cancelled = false;
    const resetModel = resetModelCredentialRef.current === credentialId;
    setModelsLoading(true);
    setModelsError('');
    setCredentialModels([]);
    setRecommendedModels([]);
    setModelsSource(null);
    api.llmCredentialModels(credentialId).then(result => {
      if (cancelled) return;
      setCredentialModels(result.models);
      setRecommendedModels(result.recommended ?? []);
      setModelsSource(result.source);
      if (resetModel) {
        resetModelCredentialRef.current = null;
        setAgent(current => current.llmCredentialId === credentialId
          ? { ...current, model: result.defaultModel || result.recommended?.[0]?.id || result.models[0]?.id || '' }
          : current);
      }
    }).catch((err: unknown) => {
      if (cancelled) return;
      setCredentialModels([]);
      setRecommendedModels([]);
      setModelsSource(null);
      setModelsError(err instanceof Error ? err.message : 'Не удалось загрузить модели');
      if (resetModel) {
        setAgent(current => current.llmCredentialId === credentialId
          ? { ...current, model: '' }
          : current);
      }
    }).finally(() => {
      if (!cancelled) setModelsLoading(false);
    });
    return () => { cancelled = true; };
  }, [agent.llmCredentialId, modelsRevision]);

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
    api.functions(agentId).then(funcs => {
      if (!cancelled) setFunctionsCount(funcs.length);
    }).catch(() => {
      if (!cancelled) setFunctionsCount(0);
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
    if (Object.keys(validation).length) {
      if (validation.systemPrompt) {
        setActivePromptTab('main');
      } else if (validation.prompts) {
        const firstErrorId = Object.keys(validation.prompts)[0];
        if (firstErrorId) setActivePromptTab(firstErrorId);
      }
      requestAnimationFrame(() => {
        document
          .querySelector('form .text-error-ink:not(button)')
          ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
      return;
    }
    setSaving(true);
    setError('');
    const payload = { ...agent };
    try {
      const result = agentId
        ? await api.updateAgent(agentId, payload)
        : await api.createAgent(payload);
      const normalized = normalizeAgent(result);
      setAgent(normalized);
      setInitial(normalized);
      if (!agentId) router.replace(`/dashboard/agents/${encodeURIComponent(result.id)}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Не удалось сохранить агента';
      if (
        msg.includes('стоп-лист') ||
        msg.includes('stopList') ||
        msg.includes('stop-list') ||
        msg.includes('Неверный номер в стоп-листе')
      ) {
        setErrors(prev => ({ ...prev, replyFilter: msg }));
        requestAnimationFrame(() => {
          const field = document.getElementById('reply-filter-phone-input');
          field?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          field?.focus();
        });
      } else if (
        err instanceof ApiError &&
        err.status === 400 &&
        err.message === 'Ключ ИИ не найден'
      ) {
        setErrors(prev => ({ ...prev, llmCredentialId: msg }));
        requestAnimationFrame(() => {
          const credentialField = document.getElementById('agent-llm-key');
          credentialField?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          credentialField?.focus();
        });
      } else if (
        msg.toLowerCase().includes('модел') ||
        msg.includes('Провайдер не настроен') ||
        msg.toLowerCase().includes('model')
      ) {
        setErrors(prev => ({ ...prev, model: msg }));
        requestAnimationFrame(() => {
          const modelField = document.getElementById('agent-model-select');
          modelField?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          modelField?.focus();
        });
      } else {
        setError(msg);
      }
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!agentId) return;
    setSaving(true);
    try {
      await api.deleteAgent(agentId);
      setInitial(agent);
      router.replace('/dashboard/agents');
    } finally {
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
  const providerLabel = (providerId: string) => llmCatalog?.providers.find(
    provider => provider.id === providerId,
  )?.label || providerId;
  const selectedRecommendation = recommendedModels.find(model => model.id === agent.model);
  const selectedModel = credentialModels.find(model => model.id === agent.model);
  const selectedProvider = llmCredentials.find(credential => credential.id === agent.llmCredentialId)?.provider;
  const allowManualModel = modelsSource === 'suggested' || selectedProvider === 'custom' ||
    selectedProvider === 'azure';
  const filteredModels = credentialModels.filter(model =>
    `${model.label} ${model.id}`.toLowerCase().includes(modelSearch.trim().toLowerCase()),
  ).slice(0, 50);
  function chooseModel(model: string) {
    setAgent(current => ({ ...current, model }));
    setErrors(current => ({ ...current, model: undefined }));
    setModelSearchOpen(false);
    setModelSearch('');
  }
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
                {!isOperator && (
                  <Button
                    type="button"
                    variant="danger"
                    disabled={saving}
                    onClick={() => setDeleteConfirmOpen(true)}
                  >
                    Удалить
                  </Button>
                )}
                <Link
                  href={`/dashboard/agents/${encodeURIComponent(agentId)}/functions`}
                  className={buttonClasses('ghost')}
                >
                  Функции · {functionsCount}
                </Link>
                <Link
                  href={`/dashboard/simulator?agentId=${encodeURIComponent(agentId)}`}
                  className={buttonClasses('ghost')}
                >
                  Проверить в симуляторе
                </Link>
              </>
            )}
            {!isOperator && (
              <Button type="submit" disabled={!dirty || saving}>
                {saving ? 'Сохранение…' : 'Сохранить'}
              </Button>
            )}
          </div>
        </header>
        {isOperator && (
          <div className="rounded-control bg-info px-4 py-3 text-sm font-medium text-info-ink">
            Только просмотр — изменять агентов могут администраторы
          </div>
        )}
        {error && <div role="alert" className="rounded-control bg-error p-3 text-sm text-error-dark">{error}</div>}
        {(() => {
          const isMatching =
            Boolean(agentId) && whatsappState.agentId === agentId;
          const conn = isMatching ? whatsappState.connection : null;
          const wLoading = isMatching
            ? whatsappState.loading
            : Boolean(agentId);
          const wError = isMatching ? whatsappState.error : '';

          return (
            <AgentReadinessCard
              agentId={agentId}
              isSavedActive={Boolean(agentId) && initial.isActive}
              savedModel={agentId ? initial.model : ''}
              savedLlmCredentialId={agentId ? initial.llmCredentialId : null}
              draftActive={agent.isActive}
              draftModel={agent.model}
              draftLlmCredentialId={agent.llmCredentialId}
              hasUnsavedChanges={dirty}
              isSaving={saving}
              saveError={error}
              llmCredentials={llmCredentials}
              credentialsLoading={credentialsLoading}
              credentialsError={credentialsLoadError}
              whatsappConnection={conn}
              whatsappLoading={wLoading}
              whatsappError={wError}
              agentLoading={loading}
              agentError={loadError}
              isOperator={isOperator}
            />
          );
        })()}
        <fieldset disabled={isOperator} className="contents min-w-0">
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
            <AgentPromptsSection
              systemPrompt={agent.systemPrompt}
              prompts={agent.prompts}
              onSystemPromptChange={systemPrompt =>
                setAgent(current => ({ ...current, systemPrompt }))
              }
              onPromptsChange={prompts =>
                setAgent(current => ({ ...current, prompts }))
              }
              activeTabId={activePromptTab}
              onActiveTabChange={setActivePromptTab}
              errors={{
                systemPrompt: errors.systemPrompt,
                prompts: errors.prompts,
              }}
            />
            <AgentReplyModeSection
              value={agent.replyMode}
              onChange={replyMode =>
                setAgent(current => ({ ...current, replyMode }))
              }
              disabled={isOperator}
            />
            <AgentScheduleSection
              value={agent.scheduleConfig}
              onChange={scheduleConfig =>
                setAgent(current => ({ ...current, scheduleConfig }))
              }
              timezone={agent.timezone}
              disabled={isOperator}
            />
            <AgentFollowupsSection
              value={agent.followUpConfig}
              onChange={followUpConfig =>
                setAgent(current => ({ ...current, followUpConfig }))
              }
              isCopilot={agent.replyMode === 'copilot'}
              disabled={isOperator}
              error={errors.followUps}
            />
            <AgentReplyFilterSection
              value={agent.replyFilter}
              onChange={replyFilter => {
                setAgent(current => ({ ...current, replyFilter }));
                if (errors.replyFilter) {
                  setErrors(prev => ({ ...prev, replyFilter: undefined }));
                }
              }}
              disabled={isOperator}
              error={errors.replyFilter}
            />
            <Card id="agent-llm-configuration" className="flex flex-col gap-[18px]">
              <h2 className={headingClass}>Ключ ИИ и модель</h2>
              {llmCatalog?.mode === 'mock' && (
                <div className="rounded-control bg-info p-3 text-xs leading-relaxed text-info-ink">
                  {'Демо-режим LLM: ответы генерирует встроенный эмулятор. '}
                  Выбор ключа ИИ необязателен.
                </div>
              )}
              <div className="grid gap-4">
                <div className="flex min-w-0 flex-col gap-3">
                  <label className={labelClass}>
                    Ключ ИИ
                    <Select
                      id="agent-llm-key"
                      value={agent.llmCredentialId ?? ''}
                      aria-invalid={Boolean(errors.llmCredentialId)}
                      disabled={isOperator || credentialsLoading}
                      onChange={event => selectLlmCredential(event.target.value)}
                    >
                      <option value="">Не выбран</option>
                      {llmCredentials.map(credential => (
                        <option key={credential.id} value={credential.id}>
                          {credential.label === providerLabel(credential.provider)
                            ? credential.label
                            : `${credential.label} · ${providerLabel(credential.provider)}`}
                          {credential.status === 'ok'
                            ? ''
                            : ` — ${credentialStatusLabel(credential.status)}`}
                        </option>
                      ))}
                    </Select>
                    <FieldError text={errors.llmCredentialId} />
                  </label>
                  {credentialsLoading && (
                    <p role="status" className="text-xs text-secondary">Загрузка ключей…</p>
                  )}
                  {!credentialsLoading && !credentialsLoadError && llmCredentials.length === 0 && (
                    <div className="rounded-control bg-background p-3 text-xs leading-relaxed">
                      <p className="text-secondary">Нет подключённых провайдеров</p>
                      <Link href="/dashboard/ai-providers" className="mt-1 inline-block font-bold text-accent">
                        Добавить ключ
                      </Link>
                    </div>
                  )}
                  {credentialsLoadError && (
                    <p role="alert" className="text-xs text-error-ink">
                      Не удалось загрузить ключи: {credentialsLoadError}
                    </p>
                  )}
                  {providersLoadError && (
                    <p role="alert" className="text-xs text-error-ink">
                      Не удалось загрузить каталог провайдеров: {providersLoadError}
                    </p>
                  )}
                </div>
                {agent.llmCredentialId && llmCredentials.length > 0 && (
                  <div className="flex min-w-0 flex-col gap-2">
                    {!modelsLoading && !modelsError && recommendedModels.length === 0 &&
                    credentialModels.length === 0 ? (
                      <label className={labelClass}>
                        Название модели
                        <Input id="agent-model-select" value={agent.model} maxLength={200}
                          aria-invalid={Boolean(errors.model)}
                          onChange={event => chooseModel(event.target.value)} />
                        <span className={hintClass}>
                          Узнайте у того, кто выдал вам адрес API
                        </span>
                      </label>
                    ) : (
                      <label className={labelClass}>
                        Модель
                        <Select id="agent-model-select" aria-invalid={Boolean(errors.model)}
                          disabled={isOperator || modelsLoading || Boolean(modelsError)}
                          value={modelsLoading || modelsError ? '' : modelSearchOpen ? '__other__' : agent.model}
                          onChange={event => {
                            if (event.target.value === '__other__') setModelSearchOpen(true);
                            else chooseModel(event.target.value);
                          }}>
                          {(modelsLoading || modelsError || !agent.model) && (
                            <option value="">
                              {modelsLoading ? 'Загрузка моделей…' : 'Выберите модель'}
                            </option>
                          )}
                          {recommendedModels.map(model => (
                            <option key={model.id} value={model.id}>
                              {model.title} — {model.label}{model.tier === 'fast' ? ' (рекомендуем)' : ''}
                            </option>
                          ))}
                          {agent.model && !selectedRecommendation && (
                            <option value={agent.model}>
                              {selectedModel ? selectedModel.label : `Своя: ${agent.model}`}
                            </option>
                          )}
                          <option value="__other__">Другая модель…</option>
                        </Select>
                        {!modelSearchOpen && selectedRecommendation && (
                          <span className={hintClass}>{selectedRecommendation.hint}</span>
                        )}
                      </label>
                    )}
                    <FieldError text={errors.model} />
                    {modelsError && (
                      <div className="flex flex-col items-start gap-2">
                        <span role="alert" className="text-xs text-error-ink">
                          Не удалось загрузить модели: {modelsError}
                        </span>
                        <Button type="button" variant="ghost" onClick={() => setModelsRevision(value => value + 1)}>
                          Повторить
                        </Button>
                      </div>
                    )}
                    {modelSearchOpen && !modelsLoading && !modelsError && (
                      <div className="flex min-w-0 flex-col gap-2">
                        <Input aria-label="Поиск модели" placeholder="Поиск модели"
                          value={modelSearch}
                          maxLength={200} onChange={event => setModelSearch(event.target.value)} />
                        <div className="max-h-64 overflow-y-auto rounded-control border border-field">
                          {filteredModels.map(model => (
                            <button key={model.id} type="button" onClick={() => chooseModel(model.id)}
                              className="flex w-full flex-col px-3 py-2 text-left text-sm hover:bg-accent-soft">
                              <span className="break-words">{model.label}</span>
                              <span className="break-all text-xs text-secondary">{model.id}</span>
                            </button>
                          ))}
                          {filteredModels.length === 0 && (
                            <p className="p-3 text-xs text-secondary">Модели не найдены</p>
                          )}
                        </div>
                        {allowManualModel && modelSearch.trim() && (
                          <Button type="button" variant="ghost" onClick={() => chooseModel(modelSearch.trim())}>
                            Использовать «{modelSearch.trim()}»
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
              <details className="rounded-control border border-border p-3">
                <summary className="cursor-pointer text-[13px] font-semibold text-tertiary">
                  Дополнительно
                </summary>
                <label className={`${labelClass} mt-3 max-w-[320px]`}>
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
              </details>
            </Card>
            <Card className="flex flex-col gap-[18px]">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className={headingClass}>Функции</h2>
                {agentId && (
                  <Link
                    href={`/dashboard/agents/${encodeURIComponent(agentId)}/functions`}
                    className="text-xs font-bold text-accent hover:underline"
                  >
                    Управление функциями ({functionsCount}) →
                  </Link>
                )}
              </div>
              <p className={hintClass}>
                Настройка вызова инструментов (tool calling)
                моделью во время диалога
              </p>
              <label className={`${labelClass} max-w-[320px]`}>
                Максимум вызовов функций за ответ
                <Input
                  type="number"
                  min="1"
                  max="30"
                  value={Number.isNaN(agent.toolCallsLimit) ? '' : (agent.toolCallsLimit ?? 10)}
                  onChange={event => setAgent(current => ({
                    ...current,
                    toolCallsLimit: event.target.valueAsNumber,
                  }))}
                />
                <span className={hintClass}>От 1 до 30 (по умолчанию 10)</span>
                <FieldError text={errors.toolCallsLimit} />
              </label>
            </Card>
            <AgentLimitsSection
              value={agent.limitsConfig}
              onChange={limitsConfig =>
                setAgent(current => ({ ...current, limitsConfig }))
              }
              agentId={agentId}
              errors={errors}
            />
            <AgentKnowledgeSection
              value={agent.knowledgeConfig}
              onChange={knowledgeConfig =>
                setAgent(current => ({ ...current, knowledgeConfig }))
              }
              errors={errors}
            />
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
              <h2 className={headingClass}>Память диалога</h2>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className={labelClass}>
                  Помнить последних сообщений
                  <Input
                    type="number"
                    min="1"
                    max="100"
                    step="1"
                    value={Number.isNaN(agent.contextConfig.maxMessages)
                      ? '' : agent.contextConfig.maxMessages}
                    onChange={event => updateContext({ maxMessages: event.target.valueAsNumber })}
                  />
                  <FieldError text={errors.contextMessages} />
                </label>
                <label className={labelClass}>
                  Забывать сообщения старше, ч
                  <Input
                    type="number"
                    min="0"
                    step="any"
                    value={Number.isNaN(agent.contextConfig.maxAgeHours)
                      ? '' : agent.contextConfig.maxAgeHours}
                    onChange={event => updateContext({ maxAgeHours: event.target.valueAsNumber })}
                  />
                  <FieldError text={errors.contextAge} />
                </label>
              </div>
              <p className={hintClass}>Чем больше память, тем дороже каждый ответ</p>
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
                <Switch
                  aria-label="Деление ответа"
                  pressed={agent.splittingConfig.enabled}
                  onPressedChange={enabled => updateSplitting({ enabled })}
                />
              </div>
              {agent.splittingConfig.enabled && (
                <>
                  <label className={labelClass}>
                    Делить
                    <Select
                      value={agent.splittingConfig.delimiter}
                      onChange={event => updateSplitting({
                        delimiter: event.target.value as AgentInput['splittingConfig']['delimiter'],
                      })}
                    >
                      <option value="double_newline">По абзацам (пустая строка)</option>
                      <option value="newline">По строкам</option>
                      <option value="sentence">По предложениям</option>
                      <option value="custom">По своему разделителю</option>
                    </Select>
                  </label>
                  <div className="flex flex-col gap-2">
                    <span className="text-[13px] font-semibold text-tertiary">
                      Пауза между частями
                    </span>
                    <div role="group" aria-label="Режим паузы" className="flex flex-wrap gap-2">
                      {delayModes.map(mode => (
                        <button
                          key={mode.value}
                          type="button"
                          aria-pressed={agent.splittingConfig.delayMode === mode.value}
                          onClick={() => updateSplitting({ delayMode: mode.value })}
                          className={`min-h-11 rounded-control border px-3 text-[13px] font-bold ${
                            agent.splittingConfig.delayMode === mode.value
                              ? 'border-ink bg-ink text-white'
                              : 'border-field bg-surface text-tertiary'
                          }`}
                        >
                          {mode.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  {agent.splittingConfig.delayMode === 'fixed' && (
                    <label className={`${labelClass} max-w-[280px]`}>
                      Пауза, сек
                      <Input
                        type="number"
                        min="0"
                        max="30"
                        step="1"
                        value={Number.isNaN(agent.splittingConfig.fixedDelaySeconds)
                          ? '' : agent.splittingConfig.fixedDelaySeconds}
                        onChange={event => updateSplitting({
                          fixedDelaySeconds: event.target.valueAsNumber,
                        })}
                      />
                      <FieldError text={errors.delay} />
                    </label>
                  )}
                  {agent.splittingConfig.delayMode === 'random' && (
                    <div className="flex flex-col gap-2">
                      <div className="grid gap-4 sm:grid-cols-2">
                        <label className={labelClass}>
                          От, сек
                          <Input
                            type="number"
                            min="0"
                            step="any"
                            value={Number.isNaN(agent.splittingConfig.randomMinSeconds)
                              ? '' : agent.splittingConfig.randomMinSeconds}
                            onChange={event => updateSplitting({
                              randomMinSeconds: event.target.valueAsNumber,
                            })}
                          />
                          <FieldError text={errors.randomMin} />
                        </label>
                        <label className={labelClass}>
                          До, сек
                          <Input
                            type="number"
                            min="0"
                            step="any"
                            value={Number.isNaN(agent.splittingConfig.randomMaxSeconds)
                              ? '' : agent.splittingConfig.randomMaxSeconds}
                            onChange={event => updateSplitting({
                              randomMaxSeconds: event.target.valueAsNumber,
                            })}
                          />
                          <FieldError text={errors.randomMax} />
                        </label>
                      </div>
                      <FieldError text={errors.delayRange} />
                    </div>
                  )}
                  {agent.splittingConfig.delimiter === 'custom' && (
                    <label className={labelClass}>
                      Свой разделитель
                      <Input
                        value={agent.splittingConfig.customDelimiter || ''}
                        onChange={event => updateSplitting({
                          customDelimiter: event.target.value,
                        })}
                      />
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
                  onPressedChange={userIntervention => updatePause({ userIntervention })}
                />
              </div>
              {agent.pauseConfig.userIntervention && (
                <>
                  <label className={`${labelClass} max-w-[280px]`}>
                    Снять паузу автоматически через, ч
                    <Input
                      type="number"
                      min="0"
                      step="any"
                      value={Number.isNaN(agent.pauseConfig.autoResumeHours)
                        ? '' : agent.pauseConfig.autoResumeHours}
                      onChange={event => updatePause({
                        autoResumeHours: event.target.valueAsNumber,
                      })}
                    />
                    <span className={hintClass}>0 — только вручную</span>
                    <FieldError text={errors.resume} />
                  </label>
                  <div className={switchContainer}>
                    <span
                      id="ignore-first-operator"
                      className="text-[13px] font-semibold text-tertiary"
                    >
                      Не ставить паузу на первое сообщение оператора
                    </span>
                    <Switch
                      aria-labelledby="ignore-first-operator"
                      pressed={agent.pauseConfig.ignoreFirstMessage}
                      onPressedChange={ignoreFirstMessage => updatePause({ ignoreFirstMessage })}
                    />
                  </div>
                  <label className={labelClass}>
                    Фразы-исключения
                    <TagInput
                      value={agent.pauseConfig.exemptionPhrases}
                      onChange={exemptionPhrases => updatePause({ exemptionPhrases })}
                      label="Фразы-исключения"
                    />
                  </label>
                </>
              )}
            </Card>
            <Card className="flex flex-col gap-[18px]">
              <h2 className={headingClass}>Ключевые фразы</h2>
              <label className={labelClass}>
                Стоп-фразы клиента
                <span className={hintClass}>Ставят ИИ на паузу</span>
                <TagInput
                  value={agent.keywordConfig.stopPhrases}
                  onChange={stopPhrases => updateKeywords({ stopPhrases })}
                  label="Стоп-фразы клиента"
                />
              </label>
              <label className={labelClass}>
                Фразы возобновления для оператора
                <span className={hintClass}>Снимают паузу</span>
                <TagInput
                  value={agent.keywordConfig.resumePhrases}
                  onChange={resumePhrases => updateKeywords({ resumePhrases })}
                  label="Фразы возобновления для оператора"
                />
              </label>
            </Card>
            <Card className="flex flex-col gap-[18px]">
              <h2 className={headingClass}>Часовой пояс</h2>
              <label className={`${labelClass} max-w-[480px]`}>
                Часовой пояс
                <Select
                  value={agent.timezone}
                  onChange={event => setAgent(current => ({
                    ...current,
                    timezone: event.target.value,
                  }))}
                >
                  {russianTimezones.map(timezone => (
                    <option key={timezone.value} value={timezone.value}>
                      {timezone.value} (UTC{timezone.offset})
                    </option>
                  ))}
                </Select>
                <span className={hintClass}>
                  Для переменных {'{{current_date}}'} и {'{{current_time}}'}
                </span>
              </label>
            </Card>
          </div>
          <WhatsAppPanel
            key={agentId || 'new'}
            agentId={agentId}
            readOnly={isOperator}
            onConnectionChange={setWhatsAppState}
          />
        </div>
        </fieldset>
      </form>
      <ConfirmDialog
        open={deleteConfirmOpen}
        title="Удалить агента?"
        description="Вы уверены, что хотите удалить этого агента?"
        confirmLabel="Удалить"
        busyLabel="Удаление…"
        onOpenChange={setDeleteConfirmOpen}
        onConfirm={remove}
      />
    </div>
  );
}
