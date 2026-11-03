'use client';

import Link from 'next/link';
import { AlertCircle, AlertTriangle, Check, Loader2 } from 'lucide-react';
import { Badge } from '@/components/ui';
import type { LlmCredential, WhatsAppConnection } from '@/lib/types';

export interface AgentReadinessCardProps {
  agentId?: string;
  isActive?: boolean;
  model?: string;
  llmCredentialId?: string | null;
  isSavedActive?: boolean;
  savedModel?: string;
  savedLlmCredentialId?: string | null;
  draftActive?: boolean;
  draftModel?: string;
  draftLlmCredentialId?: string | null;
  hasUnsavedChanges?: boolean;
  isSaving?: boolean;
  saveError?: string;
  llmCredentials: LlmCredential[];
  credentialsLoading: boolean;
  credentialsError?: string;
  whatsappConnection: WhatsAppConnection | null;
  whatsappLoading: boolean;
  whatsappError?: string;
  agentLoading: boolean;
  agentError?: string;
  isOperator?: boolean;
}

type CheckStatus = 'pass' | 'fail' | 'loading' | 'error' | 'neutral';

interface CheckItem {
  id: string;
  title: string;
  status: CheckStatus;
  description: string;
  targetId?: string;
  href?: string;
  actionLabel?: string;
  adminOnly?: boolean;
}

function formatLastChecked(isoString?: string | null): string {
  if (!isoString) return '';
  try {
    const d = new Date(isoString);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('ru-RU', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function handleScrollTo(id: string) {
  if (typeof document === 'undefined') return;
  const el = document.getElementById(id);
  if (!el) return;
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  let focusable: HTMLElement | null = null;
  if (el.matches('button, input, select, textarea, a, [tabindex]')) {
    focusable = el;
  } else {
    focusable =
      el.querySelector<HTMLElement>(
        'button, input, select, textarea, a, [tabindex]',
      ) ||
      el.parentElement?.querySelector<HTMLElement>(
        'button, input, select, textarea, a, [tabindex]',
      ) ||
      (el.nextElementSibling?.matches(
        'button, input, select, textarea, a, [tabindex]',
      )
        ? (el.nextElementSibling as HTMLElement)
        : null);
  }
  focusable?.focus?.();
}

export function AgentReadinessCard({
  agentId,
  isActive,
  model,
  llmCredentialId,
  isSavedActive,
  savedModel,
  savedLlmCredentialId,
  draftActive,
  draftModel,
  draftLlmCredentialId,
  hasUnsavedChanges = false,
  isSaving = false,
  llmCredentials,
  credentialsLoading,
  credentialsError = '',
  whatsappConnection,
  whatsappLoading,
  whatsappError = '',
  agentLoading,
  agentError = '',
  isOperator = false,
}: AgentReadinessCardProps) {
  const effectiveActive =
    isSavedActive !== undefined ? isSavedActive : Boolean(isActive);
  const effectiveModel =
    savedModel !== undefined ? savedModel : (model ?? '');
  const effectiveCredentialId =
    savedLlmCredentialId !== undefined
      ? savedLlmCredentialId
      : (llmCredentialId ?? null);

  const isAnyLoading =
    agentLoading ||
    credentialsLoading ||
    (Boolean(agentId) && whatsappLoading);
  const isAnyError =
    Boolean(agentError) ||
    Boolean(credentialsError) ||
    (Boolean(agentId) && Boolean(whatsappError));

  const selectedCredential = effectiveCredentialId
    ? llmCredentials.find(c => c.id === effectiveCredentialId)
    : null;

  // 1. Агент включён (по состоянию сервера)
  let activeItem: CheckItem;
  if (!agentId) {
    activeItem = {
      id: 'active',
      title: 'Активность агента',
      status: 'fail',
      description: 'Новый агент ещё не сохранён на сервере',
      targetId: 'agent-active',
      actionLabel: 'Настроить агента',
      adminOnly: true,
    };
  } else if (agentLoading) {
    activeItem = {
      id: 'active',
      title: 'Активность агента',
      status: 'loading',
      description: 'Загрузка данных агента…',
    };
  } else if (effectiveActive) {
    const draftNotice =
      draftActive === false ? ' (в форме выключен, не сохранено)' : '';
    activeItem = {
      id: 'active',
      title: 'Активность агента',
      status: 'pass',
      description:
        `Агент включён и обрабатывает входящие сообщения${draftNotice}`,
    };
  } else {
    const draftNotice =
      draftActive === true
        ? 'Агент выключен на сервере (в форме включён, не сохранено)'
        : 'Агент выключен: ответы клиентам не отправляются';
    activeItem = {
      id: 'active',
      title: 'Активность агента',
      status: 'fail',
      description: draftNotice,
      targetId: 'agent-active',
      actionLabel: draftActive === true ? 'Сохранить изменения' : 'Включить агента',
      adminOnly: true,
    };
  }

  // 2. Ключ ИИ (по сохранённому состоянию сервера)
  let credentialItem: CheckItem;
  if (credentialsLoading) {
    credentialItem = {
      id: 'credential',
      title: 'Ключ ИИ',
      status: 'loading',
      description: 'Загрузка списка ключей…',
    };
  } else if (credentialsError) {
    credentialItem = {
      id: 'credential',
      title: 'Ключ ИИ',
      status: 'error',
      description: 'Не удалось проверить состояние ключа',
      href: '/dashboard/ai-providers',
      actionLabel: 'Открыть провайдеры ИИ',
    };
  } else if (!effectiveCredentialId) {
    const draftNotice = draftLlmCredentialId
      ? 'На сервере не выбран ключ ИИ (в форме выбран, не сохранено)'
      : 'Не выбран ключ ИИ для генерации ответов';
    credentialItem = {
      id: 'credential',
      title: 'Ключ ИИ',
      status: 'fail',
      description: draftNotice,
      targetId: 'agent-llm-key',
      actionLabel:
        draftLlmCredentialId
          ? 'Сохранить изменения'
          : llmCredentials.length > 0
          ? 'Выбрать ключ'
          : 'Добавить ключ ИИ',
      href:
        !draftLlmCredentialId && llmCredentials.length === 0
          ? '/dashboard/ai-providers'
          : undefined,
      adminOnly: true,
    };
  } else if (selectedCredential) {
    const checkedTime = formatLastChecked(selectedCredential.lastCheckedAt);
    const checkedSuffix = checkedTime ? ` (${checkedTime})` : '';
    const draftNotice =
      draftLlmCredentialId &&
      draftLlmCredentialId !== effectiveCredentialId
        ? ' (в форме изменён, не сохранено)'
        : '';
    if (selectedCredential.status === 'ok') {
      credentialItem = {
        id: 'credential',
        title: 'Ключ ИИ',
        status: 'pass',
        description:
          `Ключ «${selectedCredential.label}» проверен${checkedSuffix}${draftNotice}`,
      };
    } else if (selectedCredential.status === 'unchecked') {
      credentialItem = {
        id: 'credential',
        title: 'Ключ ИИ',
        status: 'fail',
        description:
          `Ключ «${selectedCredential.label}» ещё не был проверен${draftNotice}`,
        href: '/dashboard/ai-providers',
        actionLabel: 'Проверить ключ',
        adminOnly: true,
      };
    } else if (selectedCredential.status === 'invalid') {
      const err = selectedCredential.lastError
        ? `: ${selectedCredential.lastError}`
        : '';
      credentialItem = {
        id: 'credential',
        title: 'Ключ ИИ',
        status: 'fail',
        description:
          `Ключ «${selectedCredential.label}» отклонён${err}${draftNotice}`,
        href: '/dashboard/ai-providers',
        actionLabel: 'Обновить ключ',
        adminOnly: true,
      };
    } else {
      const err = selectedCredential.lastError
        ? `: ${selectedCredential.lastError}`
        : '';
      credentialItem = {
        id: 'credential',
        title: 'Ключ ИИ',
        status: 'fail',
        description:
          `Сбой ключа «${selectedCredential.label}»${err}${draftNotice}`,
        href: '/dashboard/ai-providers',
        actionLabel: 'Проверить ключ',
        adminOnly: true,
      };
    }
  } else {
    credentialItem = {
      id: 'credential',
      title: 'Ключ ИИ',
      status: 'fail',
      description:
        'Выбранный ключ не найден среди сохранённых ключей организации',
      targetId: 'agent-llm-key',
      actionLabel: 'Выбрать другой ключ',
      adminOnly: true,
    };
  }

  // 3. Модель (по сохранённому состоянию сервера)
  let modelItem: CheckItem;
  if (agentLoading) {
    modelItem = {
      id: 'model',
      title: 'Языковая модель',
      status: 'loading',
      description: 'Проверка выбранной модели…',
    };
  } else if (effectiveModel && effectiveModel.trim()) {
    const draftNotice =
      draftModel && draftModel !== effectiveModel
        ? ` (в форме: ${draftModel}, не сохранено)`
        : '';
    modelItem = {
      id: 'model',
      title: 'Языковая модель',
      status: 'pass',
      description: `Модель: ${effectiveModel.trim()}${draftNotice}`,
    };
  } else {
    const draftNotice =
      draftModel && draftModel.trim()
        ? 'На сервере модель не выбрана (в форме выбрана, не сохранено)'
        : 'Языковая модель не выбрана';
    modelItem = {
      id: 'model',
      title: 'Языковая модель',
      status: 'fail',
      description: draftNotice,
      targetId: 'agent-model-select',
      actionLabel:
        draftModel && draftModel.trim()
          ? 'Сохранить изменения'
          : 'Выбрать модель',
      adminOnly: true,
    };
  }

  // 4. WhatsApp (актуальный статус и обработка ошибок/loading)
  let whatsappItem: CheckItem;
  if (!agentId) {
    whatsappItem = {
      id: 'whatsapp',
      title: 'Подключение WhatsApp',
      status: 'neutral',
      description: 'Для привязки WhatsApp сохраните агента',
    };
  } else if (whatsappError) {
    const lastKnown =
      whatsappConnection?.status === 'CONNECTED'
        ? ` (ранее был на связи${
            whatsappConnection.phoneNumber
              ? `: ${whatsappConnection.phoneNumber}`
              : ''
          })`
        : whatsappConnection?.status
        ? ` (ранее: ${whatsappConnection.status})`
        : '';
    whatsappItem = {
      id: 'whatsapp',
      title: 'Подключение WhatsApp',
      status: 'error',
      description:
        `Сбой проверки WhatsApp: ${whatsappError}${lastKnown}`,
      targetId: 'whatsapp-panel',
      actionLabel: 'Перейти к панели WhatsApp',
    };
  } else if (whatsappLoading) {
    const lastKnown =
      whatsappConnection?.status === 'CONNECTED'
        ? ' (проверка актуальной связи…)'
        : '';
    whatsappItem = {
      id: 'whatsapp',
      title: 'Подключение WhatsApp',
      status: 'loading',
      description: `Загрузка статуса WhatsApp…${lastKnown}`,
    };
  } else if (whatsappConnection?.status === 'CONNECTED') {
    const phone = whatsappConnection.phoneNumber
      ? ` (${whatsappConnection.phoneNumber})`
      : '';
    whatsappItem = {
      id: 'whatsapp',
      title: 'Подключение WhatsApp',
      status: 'pass',
      description: `WhatsApp на связи${phone}`,
    };
  } else if (whatsappConnection?.status === 'QR_READY') {
    whatsappItem = {
      id: 'whatsapp',
      title: 'Подключение WhatsApp',
      status: 'fail',
      description: 'WhatsApp ожидает сканирования QR-кода на телефоне',
      targetId: 'whatsapp-panel',
      actionLabel: 'Сканировать QR-код',
      adminOnly: true,
    };
  } else if (whatsappConnection?.status === 'BLOCKED') {
    whatsappItem = {
      id: 'whatsapp',
      title: 'Подключение WhatsApp',
      status: 'fail',
      description: 'Номер заблокирован сервисом WhatsApp',
      targetId: 'whatsapp-panel',
      actionLabel: 'Справка о блокировке',
    };
  } else {
    whatsappItem = {
      id: 'whatsapp',
      title: 'Подключение WhatsApp',
      status: 'fail',
      description: 'WhatsApp отключён. Сообщения не принимаются',
      targetId: 'whatsapp-panel',
      actionLabel: 'Подключить WhatsApp',
      adminOnly: true,
    };
  }

  // 5. Демо-блокировка
  let demoItem: CheckItem;
  if (whatsappConnection?.aiDemoBlocked) {
    demoItem = {
      id: 'demo',
      title: 'Режим работы ИИ',
      status: 'fail',
      description: 'ИИ в демо-режиме: ответы клиентам не отправляются',
      href: '/dashboard/ai-providers',
      actionLabel: 'Добавить рабочий ключ ИИ',
      adminOnly: true,
    };
  } else if (whatsappConnection?.aiKeyMissing) {
    demoItem = {
      id: 'demo',
      title: 'Режим работы ИИ',
      status: 'fail',
      description:
        'На сервере не настроен ключ: агент не может отвечать клиентам',
      targetId: 'agent-llm-key',
      actionLabel: 'Выбрать ключ ИИ',
      adminOnly: true,
    };
  } else if (!agentId || whatsappConnection?.status !== 'CONNECTED') {
    demoItem = {
      id: 'demo',
      title: 'Режим работы ИИ',
      status: 'neutral',
      description: 'Проверяется при подключённом WhatsApp',
    };
  } else {
    demoItem = {
      id: 'demo',
      title: 'Режим работы ИИ',
      status: 'pass',
      description: 'Ограничений демо-режима нет',
    };
  }

  const items = [activeItem, credentialItem, modelItem, whatsappItem, demoItem];
  const passedCount = items.filter(i => i.status === 'pass').length;
  const isReady =
    Boolean(agentId) &&
    !isAnyLoading &&
    !isAnyError &&
    activeItem.status === 'pass' &&
    credentialItem.status === 'pass' &&
    modelItem.status === 'pass' &&
    whatsappItem.status === 'pass' &&
    demoItem.status === 'pass';

  let overallBadgeTone: 'accent' | 'warning' | 'error' | 'neutral' = 'warning';
  let overallBadgeText = 'Требуется настройка';
  let overallSummary = `Выполнено ${passedCount} из 5 условий.`;

  if (!agentId) {
    overallBadgeTone = 'warning';
    overallBadgeText = 'Требуется сохранение';
    overallSummary =
      'Новый агент ещё не сохранён на сервере. Сохраните агента для подключения WhatsApp.';
  } else if (isAnyLoading) {
    overallBadgeTone = 'neutral';
    overallBadgeText = 'Проверка готовности…';
    overallSummary = 'Проверяем настройки, ключ и статус WhatsApp…';
  } else if (isAnyError) {
    overallBadgeTone = 'error';
    overallBadgeText = 'Не удалось проверить состояние';
    overallSummary =
      'Сбой проверки данных. Проверьте соединение с сервером.';
  } else if (isReady) {
    overallBadgeTone = 'accent';
    overallBadgeText = 'Готов к работе';
    overallSummary =
      'Все условия выполнены: агент активен, ключ проверен, WhatsApp на связи.';
  }

  const cardBorderClass = isReady
    ? 'border-accent/40 bg-accent-soft/10'
    : isAnyError
    ? 'border-error/40 bg-error/5'
    : 'border-border bg-surface';

  const actionLinkClass =
    'inline-flex items-center gap-1 text-xs font-semibold text-accent ' +
    'underline hover:text-accent-hover';

  return (
    <section
      role="region"
      aria-label="Готовность агента к работе"
      className={
        'flex flex-col gap-4 rounded-card border p-5 shadow-sm ' +
        `transition-colors ${cardBorderClass}`
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <h2 className="text-[17px] font-extrabold text-ink">
              Готовность к работе
            </h2>
          </div>
          <p className="text-xs text-secondary">{overallSummary}</p>
        </div>
        <Badge tone={overallBadgeTone} className="text-xs font-bold">
          {overallBadgeText}
        </Badge>
      </div>

      {hasUnsavedChanges && (
        <div className="rounded-control bg-warning/15 px-3 py-2 text-xs text-warning-ink">
          В форме есть несохранённые изменения. Готовность оценивается по
          сохранённому состоянию сервера.
        </div>
      )}

      {isSaving && (
        <div className="flex items-center gap-2 rounded-control bg-info/15 px-3 py-2 text-xs text-info-ink">
          <Loader2 size={13} className="animate-spin" aria-hidden="true" />
          Сохранение изменений на сервере…
        </div>
      )}

      <div className="grid grid-cols-1 gap-2.5 pt-1 sm:grid-cols-2 lg:grid-cols-5">
        {items.map(item => {
          const isPass = item.status === 'pass';
          const isFail = item.status === 'fail';
          const isError = item.status === 'error';
          const isLoading = item.status === 'loading';

          return (
            <div
              key={item.id}
              className={`flex flex-col justify-between gap-2 rounded-control border p-3 ${
                isPass
                  ? 'border-accent/30 bg-accent-soft/20'
                  : isFail
                  ? 'border-warning/40 bg-warning/10'
                  : isError
                  ? 'border-error/30 bg-error/10'
                  : 'border-border bg-background'
              }`}
            >
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-2">
                  {isPass && (
                    <span
                      className={
                        'flex h-5 w-5 shrink-0 items-center justify-center ' +
                        'rounded-full bg-accent text-white'
                      }
                    >
                      <Check size={12} strokeWidth={3} aria-hidden="true" />
                    </span>
                  )}
                  {isFail && (
                    <span
                      className={
                        'flex h-5 w-5 shrink-0 items-center justify-center ' +
                        'rounded-full bg-warning text-warning-ink'
                      }
                    >
                      <AlertTriangle size={12} strokeWidth={2.5} aria-hidden="true" />
                    </span>
                  )}
                  {isError && (
                    <span
                      className={
                        'flex h-5 w-5 shrink-0 items-center justify-center ' +
                        'rounded-full bg-error text-error-ink'
                      }
                    >
                      <AlertCircle size={12} strokeWidth={2.5} aria-hidden="true" />
                    </span>
                  )}
                  {isLoading && (
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-secondary">
                      <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                    </span>
                  )}
                  {item.status === 'neutral' && (
                    <span className="h-2.5 w-2.5 rounded-full bg-border" aria-hidden="true" />
                  )}
                  <span className="text-[13px] font-semibold text-ink">{item.title}</span>
                </div>
                <p className="text-xs leading-relaxed text-secondary">{item.description}</p>
              </div>

              {item.actionLabel && (
                <div className="pt-1">
                  {item.href ? (
                    <Link href={item.href} className={actionLinkClass}>
                      {item.actionLabel}
                    </Link>
                  ) : item.targetId ? (
                    <button
                      type="button"
                      onClick={() => handleScrollTo(item.targetId!)}
                      className={actionLinkClass}
                    >
                      {item.actionLabel}
                    </button>
                  ) : null}
                  {item.adminOnly && isOperator && (
                    <span className="block text-[11px] text-tertiary">
                      (только для администратора)
                    </span>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
