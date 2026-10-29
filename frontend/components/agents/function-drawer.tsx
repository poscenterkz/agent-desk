'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Plus, Trash2, X } from 'lucide-react';
import {
  Button,
  ConfirmDialog,
  Input,
  Select,
  Switch,
  Textarea,
} from '@/components/ui';
import { ApiError, api } from '@/lib/api';
import type {
  AgentFunction,
  AgentFunctionInput,
  AgentPrompt,
  FunctionAfterAction,
  FunctionParameter,
  FunctionResponseMode,
} from '@/lib/types';

const NAME_REGEX = /^[a-z][a-z0-9_]{1,63}$/;
const PARAM_NAME_REGEX = /^[a-z][a-z0-9_]{0,63}$/;

export interface FunctionDrawerProps {
  open: boolean;
  agentId: string;
  prompts?: AgentPrompt[];
  initial: AgentFunction | AgentFunctionInput | null;
  onClose: () => void;
  onSaved: () => void;
  readOnly?: boolean;
}

interface FormErrors {
  name?: string;
  description?: string;
  parameters?: string;
  templateText?: string;
  webhookUrl?: string;
  targetPromptId?: string;
}

export function FunctionDrawer({
  open,
  agentId,
  prompts = [],
  initial,
  onClose,
  onSaved,
  readOnly = false,
}: FunctionDrawerProps) {
  const isEdit = Boolean(initial && 'id' in initial);
  const functionId = initial && 'id' in initial ? (initial as AgentFunction).id : null;

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [parameters, setParameters] = useState<FunctionParameter[]>([]);
  const [responseMode, setResponseMode] = useState<FunctionResponseMode>('ai');
  const [templateText, setTemplateText] = useState('');
  const [afterAction, setAfterAction] = useState<FunctionAfterAction>('continue');
  const [targetPromptId, setTargetPromptId] = useState<string>('main');
  const [saveToVariables, setSaveToVariables] = useState(true);
  const [webhookEnabled, setWebhookEnabled] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookHeaders, setWebhookHeaders] = useState<{ key: string; value: string }[]>([]);

  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<FormErrors>({});
  const [serverError, setServerError] = useState('');
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);

  const panelRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const templateTextRef = useRef<HTMLTextAreaElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const serverErrorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setServerError('');

    if (initial) {
      setName(initial.name || '');
      setDescription(initial.description || '');
      setIsActive(initial.isActive !== false);
      setParameters(initial.parameters ? JSON.parse(JSON.stringify(initial.parameters)) : []);
      setResponseMode(initial.responseMode || 'ai');
      setTemplateText(initial.templateText || '');
      setAfterAction(initial.afterAction || 'continue');
      setTargetPromptId(initial.targetPromptId || 'main');
      setSaveToVariables(initial.saveToVariables !== false);
      setWebhookEnabled(Boolean(initial.webhook?.url));
      setWebhookUrl(initial.webhook?.url || '');
      const headers = initial.webhook?.headers || {};
      setWebhookHeaders(Object.entries(headers).map(([key, value]) => ({ key, value })));
    } else {
      setName('');
      setDescription('');
      setIsActive(true);
      setParameters([]);
      setResponseMode('ai');
      setTemplateText('');
      setAfterAction('continue');
      setTargetPromptId('main');
      setSaveToVariables(true);
      setWebhookEnabled(false);
      setWebhookUrl('');
      setWebhookHeaders([]);
    }
  }, [open, initial]);

  useEffect(() => {
    if (!open) return;
    triggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButtonRef.current?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (deleteConfirmOpen) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;

      const focusable = Array.from(
        panelRef.current?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), ' +
            'textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ) || [],
      ).filter(el => el.getClientRects().length > 0);

      if (!focusable.length) {
        event.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || !panelRef.current?.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey &&
        (document.activeElement === last || !panelRef.current?.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (triggerRef.current?.isConnected) triggerRef.current.focus();
    };
  }, [open, onClose, deleteConfirmOpen]);

  function validate(): boolean {
    const nextErrors: FormErrors = {};

    if (!name.trim()) {
      nextErrors.name = 'Введите имя функции';
    } else if (!NAME_REGEX.test(name)) {
      nextErrors.name =
        'Имя: 2–64 знака, латиница, ' +
        'цифры и _, начиная с буквы';
    }

    if (!description.trim()) {
      nextErrors.description = 'Введите описание функции';
    } else if (description.length > 1000) {
      nextErrors.description = 'Описание не должно превышать 1000 символов';
    }

    if (parameters.length > 20) {
      nextErrors.parameters = 'Максимум 20 параметров';
    } else {
      const names = new Set<string>();
      for (let i = 0; i < parameters.length; i++) {
        const param = parameters[i];
        if (!param.name.trim()) {
          nextErrors.parameters = `Укажите имя для параметра #${i + 1}`;
          break;
        }
        if (!PARAM_NAME_REGEX.test(param.name)) {
          nextErrors.parameters = `Имя «${param.name}» некорректно (^[a-z][a-z0-9_]{0,63}$)`;
          break;
        }
        if (names.has(param.name)) {
          nextErrors.parameters = `Дублирующееся имя параметра: «${param.name}»`;
          break;
        }
        names.add(param.name);
        if (param.description.length > 500) {
          nextErrors.parameters = `Описание «${param.name}» превышает 500 символов`;
          break;
        }
      }
    }

    if (responseMode === 'template') {
      if (!templateText.trim()) {
        nextErrors.templateText = 'Введите текст шаблона ответа';
      } else if (templateText.length > 2000) {
        nextErrors.templateText = 'Шаблон не должен превышать 2000 символов';
      }
    }

    if (webhookEnabled) {
      if (!webhookUrl.trim()) {
        nextErrors.webhookUrl = 'Введите URL вебхука';
      } else {
        try {
          const parsed = new URL(webhookUrl);
          if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            nextErrors.webhookUrl = 'URL должен начинаться с http:// или https://';
          }
        } catch {
          nextErrors.webhookUrl = 'Некорректный формат URL';
        }
      }
    }

    if (afterAction === 'switch_prompt' && !targetPromptId) {
      nextErrors.targetPromptId = 'Выберите целевой промпт';
    }

    setErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  }

  function insertTemplateParam(paramName: string) {
    const textarea = templateTextRef.current;
    if (!textarea) return;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const chip = `{{${paramName}}}`;
    const next = templateText.slice(0, start) + chip + templateText.slice(end);
    setTemplateText(next);
    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(start + chip.length, start + chip.length);
    });
  }

  function addParameter() {
    if (parameters.length >= 20) return;
    setParameters([
      ...parameters,
      { name: '', type: 'string', description: '', required: false },
    ]);
  }

  function updateParameter(index: number, patch: Partial<FunctionParameter>) {
    setParameters(parameters.map((param, i) => (i === index ? { ...param, ...patch } : param)));
  }

  function removeParameter(index: number) {
    setParameters(parameters.filter((_, i) => i !== index));
  }

  function addWebhookHeader() {
    setWebhookHeaders([...webhookHeaders, { key: '', value: '' }]);
  }

  function updateWebhookHeader(index: number, key: string, value: string) {
    setWebhookHeaders(webhookHeaders.map((header, i) => (i === index ? { key, value } : header)));
  }

  function removeWebhookHeader(index: number) {
    setWebhookHeaders(webhookHeaders.filter((_, i) => i !== index));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!validate()) return;

    setSaving(true);
    setServerError('');

    let webhookPayload: AgentFunctionInput['webhook'] = null;
    if (webhookEnabled && webhookUrl.trim()) {
      const headersRecord: Record<string, string> = {};
      for (const h of webhookHeaders) {
        if (h.key.trim()) headersRecord[h.key.trim()] = h.value;
      }
      webhookPayload = {
        url: webhookUrl.trim(),
        headers: Object.keys(headersRecord).length ? headersRecord : undefined,
      };
    }

    const payload: AgentFunctionInput = {
      name: name.trim(),
      description: description.trim(),
      isActive,
      parameters,
      responseMode,
      templateText: responseMode === 'template' ? templateText : null,
      afterAction,
      targetPromptId:
        afterAction === 'switch_prompt' ? targetPromptId : null,
      saveToVariables,
      webhook: webhookPayload,
    };

    try {
      if (isEdit && functionId) {
        await api.updateFunction(agentId, functionId, payload);
      } else {
        await api.createFunction(agentId, payload);
      }
      onSaved();
      onClose();
    } catch (err) {
      const message = err instanceof Error
        ? err.message
        : 'Не удалось сохранить функцию';
      const isNameConflict =
        message.toLowerCase().includes('уже существует') ||
        message.toLowerCase().includes('already exists') ||
        (err instanceof ApiError && err.status === 409);

      if (isNameConflict) {
        setServerError('');
        setErrors(prev => ({
          ...prev,
          name: message.includes('уже существует')
            ? message
            : 'Функция с таким именем уже существует',
        }));
        requestAnimationFrame(() => {
          nameInputRef.current?.scrollIntoView({
            behavior: 'smooth',
            block: 'center',
          });
          nameInputRef.current?.focus();
        });
      } else {
        setServerError(message);
        requestAnimationFrame(() => {
          serverErrorRef.current?.scrollIntoView({
            behavior: 'smooth',
            block: 'nearest',
          });
          serverErrorRef.current?.focus();
        });
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!functionId) return;
    setSaving(true);
    try {
      await api.deleteFunction(agentId, functionId);
      onSaved();
      onClose();
    } catch (err) {
      const message = err instanceof Error
        ? err.message
        : 'Не удалось удалить функцию';
      setServerError(message);
      requestAnimationFrame(() => {
        serverErrorRef.current?.scrollIntoView({
          behavior: 'smooth',
          block: 'nearest',
        });
        serverErrorRef.current?.focus();
      });
    } finally {
      setSaving(false);
    }
  }

  if (!open) return null;

  const labelClass = 'flex min-w-0 flex-col gap-1.5 text-[13px] font-semibold text-tertiary';
  const hintClass = 'text-xs font-normal leading-relaxed text-secondary';
  const switchRow = 'flex min-h-11 items-center justify-between gap-3 rounded-control border border-border px-3';
  const chipClass = 'min-h-8 rounded-md border border-field bg-background px-2.5 font-mono text-xs ' +
    'hover:bg-accent-soft text-ink transition-colors';

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-ink/30 backdrop-blur-sm" role="presentation">
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="function-drawer-title"
        className="flex h-full w-full max-w-2xl flex-col bg-surface shadow-2xl overflow-hidden"
      >
        <header className="flex items-center justify-between border-b border-border px-6 py-4">
          <h2 id="function-drawer-title" className="text-lg font-extrabold text-ink">
            {isEdit ? 'Редактирование функции' : 'Новая функция'}
          </h2>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Закрыть панель"
            className="rounded-control p-1.5 text-secondary hover:bg-background hover:text-ink transition-colors"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </header>

        <form onSubmit={handleSubmit} noValidate className="flex flex-1 flex-col overflow-y-auto p-6 gap-6">
          {serverError && (
            <div
              ref={serverErrorRef}
              tabIndex={-1}
              role="alert"
              className="rounded-control bg-error p-3.5 text-sm text-error-ink outline-none"
            >
              {serverError}
            </div>
          )}

          <fieldset disabled={readOnly} className="contents min-w-0">
          <div className="flex flex-col gap-4">
            <label className={labelClass}>
              Имя функции
              <Input
                ref={nameInputRef}
                value={name}
                onChange={e => {
                  setName(e.target.value);
                  if (errors.name) {
                    setErrors(prev => ({ ...prev, name: undefined }));
                  }
                }}
                placeholder="save_user_data"
                className="font-mono text-sm"
                aria-invalid={Boolean(errors.name)}
                disabled={saving}
              />
              <span className={hintClass}>
                латиница, цифры, _ (начиная со строчной буквы, 2–64 символа)
              </span>
              {errors.name && <span className="text-xs text-error-ink">{errors.name}</span>}
            </label>

            <label className={labelClass}>
              <div className="flex justify-between items-baseline">
                <span>Описание функции</span>
                <span className={hintClass}>{description.length} / 1000</span>
              </div>
              <Textarea
                rows={3}
                value={description}
                onChange={e => setDescription(e.target.value)}
                placeholder="Зачем нужна функция и когда её вызывать"
                aria-invalid={Boolean(errors.description)}
                disabled={saving}
              />
              {errors.description && <span className="text-xs text-error-ink">{errors.description}</span>}
            </label>

            <div className={switchRow}>
              <div>
                <span className="text-[13px] font-semibold text-tertiary">Функция активна</span>
                <p className={hintClass}>Неактивная функция скрыта от ИИ</p>
              </div>
              <Switch
                pressed={isActive}
                onPressedChange={setIsActive}
                aria-label="Функция активна"
                disabled={saving}
              />
            </div>
          </div>

          <div className="flex flex-col gap-3 rounded-card border border-border bg-background p-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-ink">Параметры ({parameters.length} / 20)</h3>
                <p className={hintClass}>Входные данные для функции</p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={addParameter}
                disabled={saving || parameters.length >= 20}
              >
                <Plus size={14} aria-hidden="true" />
                Добавить параметр
              </Button>
            </div>

            {errors.parameters && (
              <span role="alert" className="text-xs text-error-ink">
                {errors.parameters}
              </span>
            )}

            {parameters.length === 0 ? (
              <p className="py-3 text-center text-xs text-secondary">
                Параметры не заданы. Функция вызывается без аргументов.
              </p>
            ) : (
              <div className="flex flex-col gap-3">
                {parameters.map((param, index) => (
                  <div
                    key={index}
                    className="flex flex-col gap-3 rounded-control border border-border bg-surface p-3.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-secondary">Параметр #{index + 1}</span>
                      <button
                        type="button"
                        onClick={() => removeParameter(index)}
                        disabled={saving}
                        className="text-secondary hover:text-error-ink p-1 transition-colors"
                        aria-label={`Удалить параметр #${index + 1}`}
                      >
                        <Trash2 size={16} aria-hidden="true" />
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className={labelClass}>
                        Имя параметра
                        <Input
                          value={param.name}
                          onChange={e => updateParameter(index, { name: e.target.value })}
                          placeholder="client_name"
                          className="font-mono text-xs"
                          disabled={saving}
                        />
                      </label>

                      <label className={labelClass}>
                        Тип параметра
                        <Select
                          value={param.type}
                          onChange={e => updateParameter(index, {
                            type: e.target.value as 'string' | 'number' | 'boolean',
                          })}
                          disabled={saving}
                        >
                          <option value="string">string (строка)</option>
                          <option value="number">number (число)</option>
                          <option value="boolean">boolean (да/нет)</option>
                        </Select>
                      </label>
                    </div>

                    <label className={labelClass}>
                      Описание параметра
                      <Input
                        value={param.description}
                        onChange={e => updateParameter(index, { description: e.target.value })}
                        placeholder="Для чего этот параметр нужен (до 500 символов)"
                        disabled={saving}
                      />
                    </label>

                    <div className="flex items-center justify-between pt-1">
                      <span className="text-xs font-semibold text-tertiary">Обязательный</span>
                      <Switch
                        pressed={param.required}
                        onPressedChange={required => updateParameter(index, { required })}
                        aria-label={`Параметр #${index + 1} обязателен`}
                        disabled={saving}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-col gap-4">
            <label className={labelClass}>
              Ответ клиенту
              <Select
                value={responseMode}
                onChange={e => setResponseMode(e.target.value as FunctionResponseMode)}
                disabled={saving}
              >
                <option value="ai">ИИ — ответ генерирует модель</option>
                <option value="template">Шаблон — текст с {'{{подстановкой}}'}</option>
                <option value="silent">Молча — без ответа клиенту</option>
              </Select>
            </label>

            {responseMode === 'template' && (
              <div className="flex flex-col gap-2 rounded-card border border-border bg-background p-4">
                <div className="flex justify-between items-baseline">
                  <span className="text-[13px] font-semibold text-tertiary">Текст шаблона</span>
                  <span className={hintClass}>{templateText.length} / 2000</span>
                </div>
                <Textarea
                  ref={templateTextRef}
                  rows={4}
                  value={templateText}
                  onChange={e => setTemplateText(e.target.value)}
                  placeholder="Спасибо, {{name}}! Заявка принята."
                  aria-invalid={Boolean(errors.templateText)}
                  disabled={saving}
                />
                {errors.templateText && <span className="text-xs text-error-ink">{errors.templateText}</span>}

                {parameters.filter(p => p.name.trim()).length > 0 && (
                  <div className="flex flex-col gap-1.5 pt-1">
                    <span className="text-xs text-secondary">
                      Кликните параметр, чтобы вставить его в шаблон:
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {parameters
                        .filter(p => p.name.trim())
                        .map(param => (
                          <button
                            key={param.name}
                            type="button"
                            onClick={() => insertTemplateParam(param.name)}
                            className={chipClass}
                          >
                            {`{{${param.name}}}`}
                          </button>
                        ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            <label className={labelClass}>
              После вызова
              <Select
                value={afterAction}
                onChange={e =>
                  setAfterAction(e.target.value as FunctionAfterAction)
                }
                disabled={saving}
              >
                <option value="continue">
                  Продолжить — ИИ продолжает диалог
                </option>
                <option value="pause">
                  Пауза — передать диалог оператору
                </option>
                <option value="switch_prompt">
                  Сменить промпт (переключить ИИ)
                </option>
              </Select>
            </label>

            {afterAction === 'switch_prompt' && (
              <label className={labelClass}>
                На какой промпт
                <Select
                  value={targetPromptId}
                  onChange={e => setTargetPromptId(e.target.value)}
                  disabled={saving}
                  aria-invalid={Boolean(errors.targetPromptId)}
                >
                  <option value="main">Основной</option>
                  {prompts.map(p => (
                    <option key={p.id} value={p.id}>
                      {p.name || 'Без названия'}
                    </option>
                  ))}
                </Select>
                {errors.targetPromptId && (
                  <span role="alert" className="text-xs text-error-ink">
                    {errors.targetPromptId}
                  </span>
                )}
                {prompts.length === 0 && (
                  <span className={hintClass}>
                    {'У агента нет дополнительных промптов. '}
                    <Link
                      href={`/dashboard/agents/${encodeURIComponent(agentId)}`}
                      className="text-accent underline"
                    >
                      Добавить промпт в настройках агента
                    </Link>
                  </span>
                )}
              </label>
            )}

            <div className={switchRow}>
              <div>
                <span className="text-[13px] font-semibold text-tertiary">
                  Сохранять в переменные диалога
                </span>
                <p className={hintClass}>
                  Аргументы сохранятся в карточке диалога (dialog.variables)
                </p>
              </div>
              <Switch
                pressed={saveToVariables}
                onPressedChange={setSaveToVariables}
                aria-label="Сохранять в переменные диалога"
                disabled={saving}
              />
            </div>

            <div className="flex flex-col gap-3 rounded-card border border-border bg-background p-4">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-[13px] font-semibold text-tertiary">HTTP-вебхук</span>
                  <p className={hintClass}>POST-запрос при вызове функции</p>
                </div>
                <Switch
                  pressed={webhookEnabled}
                  onPressedChange={setWebhookEnabled}
                  aria-label="Включить вебхук"
                  disabled={saving}
                />
              </div>

              {webhookEnabled && (
                <div className="flex flex-col gap-4 pt-2">
                  <label className={labelClass}>
                    URL вебхука
                    <Input
                      type="url"
                      value={webhookUrl}
                      onChange={e => setWebhookUrl(e.target.value)}
                      placeholder="https://example.com/api/webhook"
                      aria-invalid={Boolean(errors.webhookUrl)}
                      disabled={saving}
                    />
                    {errors.webhookUrl && <span className="text-xs text-error-ink">{errors.webhookUrl}</span>}
                  </label>

                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-secondary">
                        Заголовки запроса (headers)
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={addWebhookHeader}
                        disabled={saving}
                      >
                        <Plus size={14} aria-hidden="true" />
                        Добавить заголовок
                      </Button>
                    </div>

                    {webhookHeaders.map((header, index) => (
                      <div key={index} className="flex items-center gap-2">
                        <Input
                          placeholder="Header-Name"
                          value={header.key}
                          onChange={e => updateWebhookHeader(index, e.target.value, header.value)}
                          className="font-mono text-xs flex-1"
                          disabled={saving}
                        />
                        <Input
                          placeholder="Header-Value"
                          value={header.value}
                          onChange={e => updateWebhookHeader(index, header.key, e.target.value)}
                          className="font-mono text-xs flex-1"
                          disabled={saving}
                        />
                        <button
                          type="button"
                          onClick={() => removeWebhookHeader(index)}
                          disabled={saving}
                          className="text-secondary hover:text-error-ink p-1 transition-colors"
                          aria-label={`Удалить заголовок #${index + 1}`}
                        >
                          <Trash2 size={16} aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
          </fieldset>

          <footer className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <div>
              {isEdit && !readOnly && (
                <Button
                  type="button"
                  variant="danger"
                  onClick={() => setDeleteConfirmOpen(true)}
                  disabled={saving}
                >
                  Удалить функцию
                </Button>
              )}
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>
                {readOnly ? 'Закрыть' : 'Отмена'}
              </Button>
              {!readOnly && (
                <Button type="submit" disabled={saving}>
                  {saving ? 'Сохранение…' : 'Сохранить'}
                </Button>
              )}
            </div>
          </footer>
        </form>
      </div>

      <ConfirmDialog
        open={deleteConfirmOpen}
        title="Удалить функцию?"
        description={
          `Удалить «${name}»? ` +
          'Действие необратимо.'
        }
        confirmLabel="Удалить"
        busyLabel="Удаление…"
        onOpenChange={setDeleteConfirmOpen}
        onConfirm={handleDelete}
      />
    </div>
  );
}
