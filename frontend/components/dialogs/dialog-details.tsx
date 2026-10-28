import Link from 'next/link';
import { Button } from '@/components/ui';
import { formatDialogTime, pauseExpiry, pauseReasonLabel } from '@/lib/format';
import type { Dialog } from '@/lib/types';

export function DialogDetails({
  dialog,
  messageCount,
  autoResumeHours = 0,
  banBusy,
  onToggleBan,
}: {
  dialog: Dialog;
  messageCount: number;
  autoResumeHours?: number;
  banBusy: boolean;
  onToggleBan: () => void;
}) {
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
