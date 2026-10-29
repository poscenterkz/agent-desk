'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  Input,
  buttonClasses,
} from '@/components/ui';
import { api } from '@/lib/api';
import { useCurrentRole } from '@/lib/hooks/use-current-role';
import type {
  LlmCredential,
  LlmCredentialInput,
  LlmCredentialStatus,
  LlmProviderDefinition,
} from '@/lib/types';

type EditorState = { kind: 'create' } | { kind: 'replace'; credentialId: string } | null;

const otherProviderFallback: LlmProviderDefinition = {
  id: 'custom',
  label: 'Другое',
  kind: 'openai-compatible',
  docsUrl: '',
  needsBaseUrl: true,
  extraFields: [],
  suggestedModels: [],
  supportsTools: false,
};

function isOtherProvider(provider: LlmProviderDefinition): boolean {
  const id = provider.id.toLocaleLowerCase('en');
  const label = provider.label.trim().toLocaleLowerCase('ru');
  return id === 'custom' || id === 'other' || provider.kind === 'custom' ||
    label === 'другое' || label === 'other';
}

function statusText(status: LlmCredentialStatus): string {
  if (status === 'ok') return 'Работает';
  if (status === 'invalid') return 'Неверный ключ';
  if (status === 'error') return 'Ошибка';
  return 'Не проверен';
}

function statusTone(status: LlmCredentialStatus): 'accent' | 'neutral' | 'warning' | 'error' {
  if (status === 'ok') return 'accent';
  if (status === 'invalid') return 'error';
  if (status === 'error') return 'warning';
  return 'neutral';
}

function formatCheckedAt(value?: string | null): string {
  if (!value) return 'ещё не проверяли';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('ru-RU', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export default function AiProvidersPage() {
  const { canManageTeam, isOperator, loading: roleLoading } = useCurrentRole();
  const [providers, setProviders] = useState<LlmProviderDefinition[]>([]);
  const [mode, setMode] = useState<'mock' | 'live' | null>(null);
  const [credentials, setCredentials] = useState<LlmCredential[]>([]);
  const [loading, setLoading] = useState(true);
  const [providersError, setProvidersError] = useState('');
  const [credentialsError, setCredentialsError] = useState('');
  const [editor, setEditor] = useState<EditorState>(null);
  const [selectedProviderId, setSelectedProviderId] = useState('');
  const [providerQuery, setProviderQuery] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [showApiKey, setShowApiKey] = useState(false);
  const [label, setLabel] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [extra, setExtra] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [editorError, setEditorError] = useState('');
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [itemErrors, setItemErrors] = useState<Record<string, string>>({});
  const [deleteTarget, setDeleteTarget] = useState<LlmCredential | null>(null);

  const customProvider = useMemo(
    () => providers.find(isOtherProvider) ?? otherProviderFallback,
    [providers],
  );
  const providerOptions = useMemo(() => [
    ...providers.filter(provider => !isOtherProvider(provider)),
    { ...customProvider, label: 'Другое', needsBaseUrl: true },
  ], [customProvider, providers]);
  const selectedProvider = providerOptions.find(provider => provider.id === selectedProviderId);
  const isCustom = selectedProvider ? isOtherProvider(selectedProvider) : false;
  const replacingCredential = editor?.kind === 'replace'
    ? credentials.find(credential => credential.id === editor.credentialId)
    : undefined;
  const canManage = canManageTeam && !roleLoading;

  const load = useCallback(async () => {
    setLoading(true);
    setProvidersError('');
    setCredentialsError('');
    const [providerResult, credentialResult] = await Promise.allSettled([
      api.llmProviders(),
      api.llmCredentials(),
    ]);
    if (providerResult.status === 'fulfilled') {
      setProviders(providerResult.value.providers);
      setMode(providerResult.value.mode);
    } else {
      setProvidersError(errorMessage(
        providerResult.reason,
        'Не удалось загрузить каталог провайдеров',
      ));
    }
    if (credentialResult.status === 'fulfilled') {
      setCredentials(credentialResult.value);
    } else {
      setCredentialsError(errorMessage(
        credentialResult.reason,
        'Не удалось загрузить подключённые ключи',
      ));
    }
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  function clearEditor() {
    setEditor(null);
    setSelectedProviderId('');
    setProviderQuery('');
    setApiKey('');
    setShowApiKey(false);
    setLabel('');
    setBaseUrl('');
    setExtra({});
    setEditorError('');
  }

  function startCreate() {
    clearEditor();
    setEditor({ kind: 'create' });
  }

  function startReplace(credential: LlmCredential) {
    setEditor({ kind: 'replace', credentialId: credential.id });
    setSelectedProviderId(credential.provider);
    setProviderQuery('');
    setApiKey('');
    setShowApiKey(false);
    setLabel(credential.label);
    setBaseUrl(credential.baseUrl || '');
    setExtra(credential.extra || {});
    setEditorError('');
  }

  function selectProvider(provider: LlmProviderDefinition) {
    setSelectedProviderId(provider.id);
    setLabel('');
    setBaseUrl('');
    setExtra({});
    setEditorError('');
  }

  async function saveCredential(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || !selectedProvider || !canManage) return;
    if (editor.kind === 'replace' && !replacingCredential) {
      setEditorError(
        'Ключ больше не найден. Обновите список и попробуйте снова.',
      );
      return;
    }
    if (!apiKey.trim()) {
      setEditorError('Введите API-ключ');
      return;
    }
    if (isCustom && !label.trim()) {
      setEditorError('Введите название ключа');
      return;
    }
    if ((isCustom || selectedProvider.needsBaseUrl) && !baseUrl.trim()) {
      setEditorError('Введите адрес API');
      return;
    }
    const missingExtra = selectedProvider.extraFields.find(field =>
      field.required && !extra[field.key]?.trim(),
    );
    if (missingExtra) {
      setEditorError(`Заполните поле «${missingExtra.label}»`);
      return;
    }

    const secret = apiKey.trim();
    setApiKey('');
    setEditorError('');
    setSaving(true);
    const payload: LlmCredentialInput = {
      provider: selectedProvider.id,
      apiKey: secret,
      ...(isCustom ? { label: label.trim() } : {}),
      ...(isCustom || selectedProvider.needsBaseUrl ? { baseUrl: baseUrl.trim() } : {}),
      ...(Object.keys(extra).length ? { extra } : {}),
    };

    try {
      const saved = editor.kind === 'replace' && replacingCredential
        ? await api.updateLlmCredential(replacingCredential.id, {
            apiKey: secret,
            ...(isCustom ? { label: label.trim() } : {}),
            ...(isCustom || selectedProvider.needsBaseUrl ? { baseUrl: baseUrl.trim() } : {}),
            ...(Object.keys(extra).length ? { extra } : {}),
          })
        : await api.createLlmCredential(payload);
      setCredentials(current => {
        const exists = current.some(credential => credential.id === saved.id);
        return exists
          ? current.map(credential => credential.id === saved.id ? saved : credential)
          : [saved, ...current];
      });
      clearEditor();
    } catch (error) {
      setEditorError(errorMessage(error, 'Не удалось сохранить ключ'));
    } finally {
      setSaving(false);
    }
  }

  async function checkCredential(credential: LlmCredential) {
    if (checkingId) return;
    setCheckingId(credential.id);
    setItemErrors(current => ({ ...current, [credential.id]: '' }));
    try {
      const result = await api.checkLlmCredential(credential.id);
      setCredentials(current => current.map(item => item.id === credential.id
        ? {
            ...item,
            status: result.status,
            lastError: result.lastError,
            lastCheckedAt: new Date().toISOString(),
          }
        : item));
    } catch (error) {
      setItemErrors(current => ({
        ...current,
        [credential.id]: errorMessage(error, 'Не удалось проверить ключ'),
      }));
    } finally {
      setCheckingId(null);
    }
  }

  async function deleteCredential() {
    if (!deleteTarget || !canManage) return;
    await api.deleteLlmCredential(deleteTarget.id);
    setCredentials(current => current.filter(item => item.id !== deleteTarget.id));
    setItemErrors(current => {
      const next = { ...current };
      delete next[deleteTarget.id];
      return next;
    });
    setDeleteTarget(null);
  }

  const filteredProviders = providerOptions.filter(provider => {
    const query = providerQuery.trim().toLocaleLowerCase('ru');
    return !query || `${provider.label} ${provider.id}`.toLocaleLowerCase('ru').includes(query);
  });

  return (
    <div className="mx-auto flex max-w-[1200px] flex-col gap-6 px-4 py-8 md:px-10 md:pb-12">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-extrabold tracking-tight">Провайдеры ИИ</h1>
          {isOperator ? (
            <p className="mt-1 text-sm text-secondary">
              Управлять ключами может владелец или администратор.
            </p>
          ) : (
            <p className="mt-1 text-sm text-secondary">
              Ключи компании для моделей, которые используют агенты.
            </p>
          )}
        </div>
        {canManage && !loading && credentials.length > 0 && (
          <Button type="button" onClick={startCreate} disabled={loading || Boolean(providersError)}>
            Добавить ключ
          </Button>
        )}
      </header>

      {mode === 'mock' && (
        <div className="rounded-control bg-info p-3 text-sm leading-relaxed text-info-ink">
          Демо-режим LLM: ответы генерирует встроенный эмулятор.
        </div>
      )}

      {providersError && (
        <div role="alert" className="rounded-card border border-border bg-surface p-5">
          <p className="text-sm text-error-ink">
            Не удалось загрузить провайдеров: {providersError}
          </p>
          <Button type="button" variant="ghost" className="mt-3" onClick={() => void load()}>
            Повторить
          </Button>
        </div>
      )}
      {credentialsError && (
        <div role="alert" className="rounded-card border border-border bg-surface p-5">
          <p className="text-sm text-error-ink">
            Не удалось загрузить ключи: {credentialsError}
          </p>
          <Button type="button" variant="ghost" className="mt-3" onClick={() => void load()}>
            Повторить
          </Button>
        </div>
      )}

      {loading ? (
        <p role="status" className="py-8 text-sm text-secondary">
          Загрузка провайдеров и ключей…
        </p>
      ) : !credentialsError && credentials.length === 0 ? (
        <Card className="flex flex-col items-start gap-3">
          <h2 className="text-xl font-extrabold">Подключите ИИ</h2>
          <p className="max-w-2xl text-sm leading-relaxed text-secondary">
            {'Агенты отвечают клиентам с помощью вашего ключа. '}
            {'Деньги за запросы списывает провайдер с вашего аккаунта.'}
          </p>
          {canManage && (
            <Button type="button" className="mt-1" onClick={startCreate} disabled={Boolean(providersError)}>
              Добавить ключ
            </Button>
          )}
        </Card>
      ) : !credentialsError && (
        <div className="flex flex-col gap-3">
          {credentials.map(credential => {
            const provider = providers.find(item => item.id === credential.provider);
            return (
              <Card key={credential.id} className="flex flex-col gap-3 p-5 sm:p-6">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="break-words text-base font-bold">{credential.label}</h2>
                      <Badge tone={statusTone(credential.status)}>{statusText(credential.status)}</Badge>
                    </div>
                    <p className="mt-1 text-sm text-secondary">
                      {provider?.label || credential.provider}
                      <span className="mx-2" aria-hidden="true">·</span>
                      <span className="font-mono">•••• {credential.keyLast4 || '••••'}</span>
                    </p>
                    {credential.lastError && (
                      <p className="mt-2 break-words text-sm text-error-ink">{credential.lastError}</p>
                    )}
                  </div>
                  <p className="text-xs text-secondary">
                    Используют агентов: {credential.agentsCount}
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-secondary">
                    Проверено: {formatCheckedAt(credential.lastCheckedAt)}
                  </p>
                  {canManage && (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={checkingId !== null}
                        onClick={() => void checkCredential(credential)}
                      >
                        {checkingId === credential.id && (
                          <span
                            aria-hidden="true"
                            className={
                              'h-3.5 w-3.5 animate-spin rounded-full border-2 ' +
                              'border-current border-r-transparent'
                            }
                          />
                        )}
                        {checkingId === credential.id ? 'Проверяем…' : 'Проверить'}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => startReplace(credential)}
                      >
                        Заменить ключ
                      </Button>
                      <Button
                        type="button"
                        variant="danger"
                        size="sm"
                        onClick={() => setDeleteTarget(credential)}
                      >
                        Удалить
                      </Button>
                    </div>
                  )}
                </div>
                {itemErrors[credential.id] && (
                  <p role="alert" className="text-sm text-error-ink">{itemErrors[credential.id]}</p>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {editor && canManage && (
        <Card className="flex flex-col gap-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-extrabold">
                {editor.kind === 'replace' ? 'Заменить API-ключ' : 'Добавить ключ ИИ'}
              </h2>
              {editor.kind === 'replace' && replacingCredential && (
                <p className="mt-1 text-sm text-secondary">
                  {replacingCredential.label} · {
                    providers.find(item => item.id === replacingCredential.provider)?.label ||
                    replacingCredential.provider
                  }
                </p>
              )}
            </div>
            <Button type="button" variant="ghost" size="sm" onClick={clearEditor} disabled={saving}>
              Закрыть
            </Button>
          </div>

          {editor.kind === 'create' && !selectedProvider && (
            <div className="flex flex-col gap-3">
              {providerOptions.length > 12 && (
                <label className="max-w-md text-[13px] font-semibold text-tertiary">
                  <span className="sr-only">Поиск провайдера</span>
                  <Input
                    type="search"
                    placeholder="Поиск провайдера"
                    value={providerQuery}
                    onChange={event => setProviderQuery(event.target.value)}
                  />
                </label>
              )}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {filteredProviders.map(provider => {
                  const connected = !isOtherProvider(provider) && credentials.some(
                    credential => credential.provider === provider.id,
                  );
                  return (
                    <div
                      key={provider.id}
                      className="flex min-w-0 flex-col gap-2 rounded-card border border-border p-4"
                    >
                      <button
                        type="button"
                        disabled={connected}
                        onClick={() => selectProvider(provider)}
                        className={
                          'min-h-11 text-left text-sm font-bold text-ink hover:text-accent ' +
                          'disabled:cursor-not-allowed disabled:text-secondary'
                        }
                      >
                      <span className="flex flex-wrap items-center justify-between gap-2">
                          {provider.label}
                          {connected && <Badge tone="neutral">Подключён</Badge>}
                        </span>
                      </button>
                      {provider.docsUrl && (
                        <a
                          href={provider.docsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="w-fit text-xs font-semibold text-accent hover:underline"
                        >
                          Где взять ключ
                        </a>
                      )}
                      {!provider.docsUrl && isOtherProvider(provider) && (
                        <span className="text-xs text-secondary">Свой совместимый API</span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {(selectedProvider || editor.kind === 'replace') && (
            <form className="flex max-w-2xl flex-col gap-4" onSubmit={saveCredential} noValidate>
              {editor.kind === 'create' && selectedProvider && (
                <div className="flex items-center justify-between gap-3">
                  <p className="text-sm font-bold">{selectedProvider.label}</p>
                  <button
                    type="button"
                    className="text-xs font-semibold text-accent hover:underline"
                    onClick={() => setSelectedProviderId('')}
                  >
                    Выбрать другой провайдер
                  </button>
                </div>
              )}
              {isCustom && (
                <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-tertiary">
                  Название
                  <Input
                    required
                    value={label}
                    placeholder="Например, Внутренний API"
                    disabled={saving}
                    onChange={event => setLabel(event.target.value)}
                  />
                </label>
              )}
              <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-tertiary">
                API-ключ
                <div className="flex gap-2">
                  <Input
                    required
                    type={showApiKey ? 'text' : 'password'}
                    value={apiKey}
                    autoComplete="new-password"
                    disabled={saving}
                    onChange={event => setApiKey(event.target.value)}
                    className="min-w-0 flex-1"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={saving}
                    aria-pressed={showApiKey}
                    onClick={() => setShowApiKey(value => !value)}
                  >
                    {showApiKey ? 'Скрыть' : 'Показать'}
                  </Button>
                </div>
              </label>
              {(isCustom || selectedProvider?.needsBaseUrl) && (
                <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-tertiary">
                  Адрес API
                  <Input
                    required
                    type="url"
                    value={baseUrl}
                    placeholder="https://…"
                    disabled={saving}
                    onChange={event => setBaseUrl(event.target.value)}
                  />
                  <span className="text-xs font-normal text-secondary">
                    Совместимый с OpenAI, например https://api.example.com/v1
                  </span>
                </label>
              )}
              {selectedProvider?.extraFields.map(field => (
                <label key={field.key} className="flex flex-col gap-1.5 text-[13px] font-semibold text-tertiary">
                  {field.label}
                  <Input
                    value={extra[field.key] ?? ''}
                    placeholder={field.placeholder}
                    required={field.required}
                    disabled={saving}
                    onChange={event => setExtra(current => ({
                      ...current,
                      [field.key]: event.target.value,
                    }))}
                  />
                </label>
              ))}
              {editorError && <p role="alert" className="text-sm text-error-ink">{editorError}</p>}
              <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={saving || !selectedProvider}>
                  {saving ? 'Сохранение…' : 'Сохранить и проверить'}
                </Button>
                <button
                  type="button"
                  disabled={saving}
                  className={buttonClasses('ghost')}
                  onClick={clearEditor}
                >
                  Отмена
                </button>
              </div>
            </form>
          )}
        </Card>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Удалить ключ ИИ?"
        description={deleteTarget?.agentsCount
          ? `${deleteTarget.agentsCount} агентов перестанут отвечать, ` +
            'пока вы не выберете им другой ключ.'
          : 'Ключ будет удалён из настроек компании.'}
        confirmLabel="Удалить"
        busyLabel="Удаление…"
        onOpenChange={open => { if (!open) setDeleteTarget(null); }}
        onConfirm={deleteCredential}
      />
    </div>
  );
}
