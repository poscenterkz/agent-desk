'use client';

import { useEffect, useState } from 'react';
import { Card, Input, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import type { AgentLimitsConfig, AgentUsage } from '@/lib/types';

interface AgentLimitsSectionProps {
  value: AgentLimitsConfig;
  onChange: (limits: AgentLimitsConfig) => void;
  agentId?: string;
  errors: {
    dailyTokens?: string;
    clientDailyTokens?: string;
    limitMessage?: string;
  };
}

export function AgentLimitsSection({
  value,
  onChange,
  agentId,
  errors,
}: AgentLimitsSectionProps) {
  const [usage, setUsage] = useState<AgentUsage | null>(null);
  const [usageError, setUsageError] = useState(false);

  useEffect(() => {
    if (!agentId) return;
    let active = true;
    api
      .agentUsage(agentId)
      .then(res => {
        if (active) setUsage(res);
      })
      .catch(() => {
        if (active) setUsageError(true);
      });
    return () => {
      active = false;
    };
  }, [agentId]);

  const headingClass = 'text-[17px] font-extrabold';
  const labelClass =
    'flex min-w-0 flex-col gap-1.5 text-[13px] font-semibold text-tertiary';
  const hintClass = 'text-xs font-normal leading-relaxed text-secondary';
  const errorClass = 'text-xs text-error-ink';

  const dailyTokens = value.dailyTokens;
  const clientDailyTokens = value.clientDailyTokens;
  const limitMessage = value.limitMessage;

  const tokensToday = usage?.tokensToday ?? 0;
  const maxTokens = usage?.dailyTokens || dailyTokens;
  const percent =
    maxTokens > 0
      ? Math.min(100, Math.round((tokensToday / maxTokens) * 100))
      : 0;

  const barColor =
    percent >= 100
      ? 'bg-error-ink'
      : percent >= 90
        ? 'bg-warning-dark'
        : 'bg-accent';

  return (
    <Card className="flex flex-col gap-[18px]">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className={headingClass}>Лимиты расходов</h2>
        <span className={hintClass}>Контроль потребления токенов</span>
      </div>

      {agentId && (
        <div className="rounded-control border border-border bg-background p-4">
          <h3 className="text-xs font-bold uppercase tracking-wider text-secondary">
            Сегодня
          </h3>
          {usageError ? (
            <p className="mt-1 text-xs text-secondary">
              Не удалось загрузить расход
            </p>
          ) : usage ? (
            <div className="mt-2 flex flex-col gap-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                <span className="font-bold text-ink">
                  {maxTokens > 0
                    ? `${tokensToday.toLocaleString('ru-RU')} из ${maxTokens.toLocaleString('ru-RU')} токенов`
                    : `${tokensToday.toLocaleString('ru-RU')} токенов, без лимита`}
                </span>
                {maxTokens > 0 && (
                  <span className="font-mono text-xs text-secondary">
                    {percent}%
                  </span>
                )}
              </div>

              {maxTokens > 0 && (
                <div
                  role="progressbar"
                  aria-label="Использование токенов сегодня"
                  aria-valuenow={tokensToday}
                  aria-valuemin={0}
                  aria-valuemax={maxTokens}
                  className="h-2 w-full overflow-hidden rounded-full bg-border"
                >
                  <div
                    className={`h-full transition-all duration-300 ${barColor}`}
                    style={{ width: `${percent}%` }}
                  />
                </div>
              )}

              <p className="text-xs text-secondary">
                Клиентов на лимите: {usage.clientsAtLimit}
              </p>
              <p className="text-[11px] text-secondary">
                Дата: {usage.date} · Часовой пояс: {usage.timezone}
              </p>
            </div>
          ) : (
            <p className="mt-1 text-xs text-secondary">Загрузка расхода…</p>
          )}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <label className={labelClass}>
          Токенов в сутки на агента
          <Input
            type="number"
            min="0"
            step="1000"
            value={Number.isNaN(dailyTokens) ? '' : dailyTokens}
            aria-invalid={Boolean(errors.dailyTokens)}
            aria-describedby={
              errors.dailyTokens ? 'daily-tokens-error' : undefined
            }
            onChange={e =>
              onChange({
                ...value,
                dailyTokens: e.target.valueAsNumber,
              })
            }
          />
          <span className={hintClass}>0 — без лимита</span>
          {errors.dailyTokens && (
            <span id="daily-tokens-error" role="alert" className={errorClass}>
              {errors.dailyTokens}
            </span>
          )}
        </label>

        <label className={labelClass}>
          Токенов в сутки на одного клиента
          <Input
            type="number"
            min="0"
            step="1000"
            value={Number.isNaN(clientDailyTokens) ? '' : clientDailyTokens}
            aria-invalid={Boolean(errors.clientDailyTokens)}
            aria-describedby={
              errors.clientDailyTokens
                ? 'client-daily-tokens-error'
                : undefined
            }
            onChange={e =>
              onChange({
                ...value,
                clientDailyTokens: e.target.valueAsNumber,
              })
            }
          />
          <span className={hintClass}>0 — без лимита</span>
          {errors.clientDailyTokens && (
            <span
              id="client-daily-tokens-error"
              role="alert"
              className={errorClass}
            >
              {errors.clientDailyTokens}
            </span>
          )}
        </label>
      </div>

      <label className={labelClass}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span>Сообщение клиенту при исчерпании лимита</span>
          <span className={hintClass}>
            {limitMessage.length} / 500 символов
          </span>
        </div>
        <Textarea
          rows={3}
          value={limitMessage}
          aria-invalid={Boolean(errors.limitMessage)}
          aria-describedby={
            errors.limitMessage ? 'limit-message-error' : undefined
          }
          placeholder={
            'Лимит сообщений на сегодня исчерпан. ' +
            'Пожалуйста, напишите завтра!'
          }
          onChange={e =>
            onChange({
              ...value,
              limitMessage: e.target.value,
            })
          }
        />
        <span className={hintClass}>
          {'Отправляется один раз в сутки. ' +
            'Пусто — агент просто замолчит'}
        </span>
        {errors.limitMessage && (
          <span id="limit-message-error" role="alert" className={errorClass}>
            {errors.limitMessage}
          </span>
        )}
      </label>
    </Card>
  );
}
