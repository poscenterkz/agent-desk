import Link from 'next/link';
import { Badge, StatusDot, buttonClasses } from '@/components/ui';
import { isCurrentlyWorking } from '@/lib/schedule';
import type { Agent, WhatsAppConnection, WhatsAppStatus } from '@/lib/types';

const labels: Record<WhatsAppStatus, string> = {
  CONNECTED: 'подключён',
  QR_READY: 'ждёт сканирования',
  DISCONNECTED: 'не подключён',
  BLOCKED: 'номер заблокирован',
};
const splits = {
  double_newline: 'по абзацам',
  newline: 'по строкам',
  sentence: 'по предложениям',
  custom: 'свой разделитель',
};

export function AgentCard({ agent, connection, dialogCount, functionsCount = 0 }: {
  agent: Agent;
  connection: WhatsAppConnection | null | undefined;
  dialogCount: number;
  functionsCount?: number;
}) {
  const split = agent.splittingConfig;
  const isOffHours = Boolean(
    agent.scheduleConfig?.enabled &&
      !isCurrentlyWorking(agent.scheduleConfig, agent.timezone),
  );
  return (
    <article className="flex min-w-0 flex-col gap-4 rounded-card border border-border bg-surface p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="break-words text-[17px] font-extrabold">{agent.name}</h2>
          <p className="mt-1 break-all font-mono text-xs text-secondary">
            {agent.model} · t={agent.temperature}
          </p>
          {Boolean(agent.limitsConfig?.dailyTokens) && (
            <p className="mt-0.5 text-xs text-secondary">
              Лимит: {agent.limitsConfig.dailyTokens.toLocaleString('ru-RU')} ток./сутки
            </p>
          )}
          {Boolean(agent.knowledgeConfig?.enabled) && (
            <p className="mt-0.5 text-xs text-secondary">
              База знаний: {agent.knowledgeConfig.sourceIds.length} источн.
            </p>
          )}
        </div>
        <div className="flex flex-col items-end gap-1">
          <Badge tone={agent.isActive ? 'accent' : 'neutral'}>
            {agent.isActive ? 'Активен' : 'Выключен'}
          </Badge>
          {agent.replyMode === 'copilot' && (
            <Badge tone="info">Копилот</Badge>
          )}
          {isOffHours && (
            <Badge tone="neutral">Вне графика</Badge>
          )}
          {(!agent.llmCredential || agent.llmCredential.status === 'invalid') && (
            <Badge tone="warning">Нет ключа ИИ</Badge>
          )}
        </div>
      </div>
      <div className="flex min-h-[60px] items-center gap-2.5 rounded-control bg-background px-3 py-2.5">
        {connection ? (
          <>
            <StatusDot status={connection.status} />
            <div className="min-w-0">
              <p className="text-[13px] font-bold">WhatsApp: {labels[connection.status]}</p>
              {connection.phoneNumber && (
                <p className="break-all font-mono text-xs text-secondary">{connection.phoneNumber}</p>
              )}
              {connection.status === 'QR_READY' && (
                <p className="text-xs text-secondary">
                  Откройте настройки и отсканируйте QR
                </p>
              )}
            </div>
          </>
        ) : (
          <p className="text-[13px] text-secondary">Не удалось загрузить статус WhatsApp</p>
        )}
      </div>
      <dl className="grid grid-cols-3 gap-2">
        <div>
          <dt className="text-xs text-secondary">Буфер</dt>
          <dd className="mt-0.5 text-sm font-bold">
            {agent.bufferSeconds ? `${agent.bufferSeconds} с` : 'выкл.'}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-secondary">Деление</dt>
          <dd className="mt-0.5 text-sm font-bold">{split?.enabled ? splits[split.delimiter] : 'выкл.'}</dd>
        </div>
        <div>
          <dt className="text-xs text-secondary">Диалоги</dt>
          <dd className="mt-0.5 text-sm font-bold">{dialogCount}</dd>
        </div>
      </dl>
      <div className="flex flex-wrap gap-2">
        <Link
          href={`/dashboard/agents/${encodeURIComponent(agent.id)}`}
          className={`${buttonClasses('ghost')} flex-1`}
        >
          Настроить
        </Link>
        <Link
          href={`/dashboard/agents/${encodeURIComponent(agent.id)}/functions`}
          className={`${buttonClasses('ghost')} flex-1`}
        >
          Функции · {functionsCount}
        </Link>
        <Link
          href={`/dashboard/dialogs?agentId=${encodeURIComponent(agent.id)}`}
          className={`${buttonClasses('ghost')} flex-1`}
        >
          Диалоги
        </Link>
      </div>
    </article>
  );
}
