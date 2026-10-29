'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Button, Select } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDialogTime, pauseExpiry, pauseReasonLabel } from '@/lib/format';
import type { Agent, AgentPrompt, Dialog, TeamMember } from '@/lib/types';

export function DialogDetails({
  dialog,
  agent,
  messageCount,
  autoResumeHours = 0,
  banBusy,
  onToggleBan,
}: {
  dialog: Dialog;
  agent?: Agent | null;
  messageCount: number;
  autoResumeHours?: number;
  banBusy: boolean;
  onToggleBan: () => void;
}) {
  const [prompts, setPrompts] = useState<AgentPrompt[]>([]);
  const [savingPrompt, setSavingPrompt] = useState(false);
  const [promptError, setPromptError] = useState('');
  const [activePrompt, setActivePrompt] = useState(
    dialog.activePromptId || 'main',
  );

  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);
  const [savingAssignee, setSavingAssignee] = useState(false);
  const [assigneeError, setAssigneeError] = useState('');

  const [, setMinuteTicker] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => setMinuteTicker(t => t + 1), 60000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    api
      .teamMembers()
      .then(members => {
        if (active) setTeamMembers(members);
      })
      .catch(() => {
        if (active) setTeamMembers([]);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleAssigneeChange(userId: string) {
    setSavingAssignee(true);
    setAssigneeError('');
    try {
      await api.updateDialogAssignee(dialog.id, userId || null);
    } catch (err) {
      setAssigneeError(
        err instanceof Error ? err.message : 'Не удалось назначить ответственного',
      );
    } finally {
      setSavingAssignee(false);
    }
  }

  useEffect(() => {
    setActivePrompt(dialog.activePromptId || 'main');
  }, [dialog.activePromptId]);

  useEffect(() => {
    let active = true;
    api
      .agent(dialog.agentId)
      .then(a => {
        if (active) setPrompts(a.prompts || []);
      })
      .catch(() => {
        if (active) setPrompts([]);
      });
    return () => {
      active = false;
    };
  }, [dialog.agentId]);

  async function handlePromptChange(promptId: string) {
    setActivePrompt(promptId);
    setSavingPrompt(true);
    setPromptError('');
    try {
      await api.updateDialogPrompt(dialog.id, promptId);
    } catch (err) {
      setPromptError(
        err instanceof Error ? err.message : 'Не удалось сменить промпт',
      );
    } finally {
      setSavingPrompt(false);
    }
  }

  const created = new Date(dialog.createdAt).toLocaleString('ru-RU', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

  return (
    <div className="flex flex-col gap-5 p-5">
      <h2 className="text-[15px] font-extrabold">О диалоге</h2>
      <dl className="flex flex-col gap-3.5 text-[13px]">
        <div>
          <dt className="text-secondary">Статус</dt>
          <dd className="font-bold">
            {dialog.isBanned ? 'Клиент заблокирован' : dialog.isPaused ? (
              <>
                На паузе: {pauseReasonLabel(dialog.pauseReason)}
                {dialog.pausedAt && ` · ${formatDialogTime(dialog.pausedAt)}`}
              </>
            ) : 'ИИ отвечает'}
          </dd>
        </div>
        {dialog.lastError && (
          <div>
            <dt className="text-secondary">Последняя ошибка</dt>
            <dd className="text-error-ink">
              {dialog.lastErrorAt && (
                <span className="mb-1 block font-bold">
                  {formatDialogTime(dialog.lastErrorAt)}
                </span>
              )}
              <span className="block whitespace-pre-wrap break-words">{dialog.lastError}</span>
            </dd>
          </div>
        )}
        {dialog.isPaused && autoResumeHours > 0 && dialog.pausedAt && (
          <div>
            <dt className="text-secondary">Автоматическое включение</dt>
            <dd className="font-bold">{pauseExpiry(dialog.pausedAt, autoResumeHours)}</dd>
          </div>
        )}
        <div>
          <dt className="text-secondary">Агент</dt>
          <dd className="break-words font-bold">
            <Link href={`/dashboard/agents/${encodeURIComponent(dialog.agentId)}`} className="text-accent">
              {dialog.agent.name}
            </Link>
          </dd>
        </div>
        <div>
          <dt id="dialog-prompt-label" className="text-secondary">Промпт</dt>
          <dd className="mt-1 flex flex-col gap-1">
            <Select
              id="dialog-prompt-select"
              aria-labelledby="dialog-prompt-label"
              value={
                prompts.some(p => p.id === activePrompt) ||
                activePrompt === 'main'
                  ? activePrompt
                  : 'main'
              }
              disabled={savingPrompt}
              onChange={e => void handlePromptChange(e.target.value)}
            >
              <option value="main">Основной</option>
              {prompts.map(p => (
                <option key={p.id} value={p.id}>
                  {p.name || 'Без названия'}
                </option>
              ))}
            </Select>
            {savingPrompt && (
              <span className="text-xs text-secondary">Сохранение…</span>
            )}
            {promptError && (
              <span role="alert" className="text-xs text-error-ink">
                {promptError}
              </span>
            )}
          </dd>
        </div>
        <div>
          <dt id="dialog-assignee-label" className="text-secondary">Ответственный</dt>
          <dd className="mt-1 flex flex-col gap-1">
            <Select
              id="dialog-assignee-select"
              aria-labelledby="dialog-assignee-label"
              value={dialog.assignee?.id || ''}
              disabled={savingAssignee}
              onChange={e => void handleAssigneeChange(e.target.value)}
            >
              <option value="">Не назначен</option>
              {teamMembers.map(m => (
                <option key={m.userId} value={m.userId}>
                  {m.email} ({m.role})
                </option>
              ))}
            </Select>
            {savingAssignee && (
              <span className="text-xs text-secondary">Сохранение…</span>
            )}
            {assigneeError && (
              <span role="alert" className="text-xs text-error-ink">
                {assigneeError}
              </span>
            )}
          </dd>
        </div>
        <div>
          <dt className="text-secondary">Дожим</dt>
          <dd className="font-bold text-xs text-tertiary">
            {dialog.followUpAt ? (
              (() => {
                const totalSteps =
                  agent?.followUpConfig?.steps?.length || 3;
                const diffMs =
                  new Date(dialog.followUpAt).getTime() - Date.now();
                const min = Math.max(0, Math.round(diffMs / 60000));
                const timeText =
                  min < 60
                    ? `через ${min} мин`
                    : `через ${Math.round(min / 60)} ч`;
                return (
                  `Шаг ${dialog.followUpStep || 1} из ` +
                  `${totalSteps} ${timeText}`
                );
              })()
            ) : (
              'Дожимы не запланированы'
            )}
          </dd>
        </div>
        <div>
          <dt className="text-secondary">Канал</dt>
          <dd className="font-bold">WhatsApp</dd>
        </div>
        <div>
          <dt className="text-secondary">Создан</dt>
          <dd className="font-bold">{created}</dd>
        </div>
        <div>
          <dt className="text-secondary">Сообщений</dt>
          <dd className="font-bold">{messageCount}</dd>
        </div>
        <div>
          <dt className="text-secondary">Переменные</dt>
          <dd className="mt-1">
            {dialog.variables && Object.keys(dialog.variables).length > 0 ? (
              <div className="overflow-hidden rounded-control border border-border">
                <table className="w-full text-left font-mono text-xs">
                  <tbody>
                    {Object.entries(dialog.variables).map(([key, val]) => (
                      <tr
                        key={key}
                        className="border-b border-border last:border-b-0"
                      >
                        <td className="bg-background px-2.5 py-1.5 font-bold text-secondary">
                          {key}
                        </td>
                        <td className="px-2.5 py-1.5 text-ink break-all">
                          {String(val)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <span className="font-normal text-secondary">Пока нет</span>
            )}
          </dd>
        </div>
      </dl>
      <Button type="button" variant="danger" disabled={banBusy} onClick={onToggleBan}>
        {dialog.isBanned ? 'Разблокировать' : 'Заблокировать клиента'}
      </Button>
      <div className="rounded-control bg-background p-3 text-xs leading-relaxed text-tertiary">
        <strong className="mb-1 block text-ink">Метки авторов</strong>
        Клиент — слева. ИИ — зелёный. Оператор — тёмный.
      </div>
    </div>
  );
}
