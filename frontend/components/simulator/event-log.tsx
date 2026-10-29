import { useState } from 'react';
import Link from 'next/link';
import { Badge, Button } from '@/components/ui';
import { ApiError, api } from '@/lib/api';
import type { InboundResponse } from '@/lib/types';

export interface LogEntry {
  id: number;
  elapsed: number;
  timestamp: number;
  fragmentNumber: number | null;
  status: InboundResponse['status'] | 'ERROR';
  text: string;
  aiKeyMissing?: boolean;
}

export interface BufferNotice {
  seconds: number;
}

const statusTones: Record<string, 'accent' | 'neutral' | 'warning' | 'error' | 'info'> = {
  BUFFERED: 'info',
  PROCESSED: 'accent',
  DUPLICATE_IGNORED: 'warning',
  DIALOG_PAUSED: 'warning',
  DIALOG_BANNED: 'error',
  AGENT_INACTIVE: 'warning',
  AGENT_NOT_FOUND: 'error',
  ERROR: 'error',
};

function formatClock(timestamp: number): string {
  const date = new Date(timestamp);
  return [date.getHours(), date.getMinutes(), date.getSeconds()]
    .map(value => String(value).padStart(2, '0'))
    .join(':');
}

export function EventLog({ entries, dialogId, notice, onClear }: {
  entries: LogEntry[];
  dialogId?: string;
  notice: BufferNotice | null;
  onClear: () => void;
}) {
  const [followupBusy, setFollowupBusy] = useState(false);
  const [followupStatus, setFollowupStatus] = useState<{
    message: string;
    isError: boolean;
  } | null>(null);

  function tone(status: string) {
    return statusTones[status] || 'neutral';
  }

  async function handleRunFollowup() {
    if (!dialogId || followupBusy) return;
    setFollowupBusy(true);
    setFollowupStatus(null);
    try {
      await api.runFollowup(dialogId);
      setFollowupStatus({
        message: 'Дожим успешно отправлен',
        isError: false,
      });
    } catch (err) {
      const msg =
        err instanceof ApiError && err.status === 409
          ? 'Дожим не запланирован'
          : err instanceof Error
          ? err.message
          : 'Не удалось отправить дожим';
      setFollowupStatus({ message: msg, isError: true });
    } finally {
      setFollowupBusy(false);
    }
  }

  return (
    <section className="flex min-w-0 flex-col gap-[18px] rounded-card border border-border bg-surface p-6">
      {dialogId && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link
            href={`/dashboard/dialogs?id=${encodeURIComponent(dialogId)}`}
            className="text-sm font-bold text-accent"
          >
            Открыть диалог в живом чате
          </Link>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={followupBusy}
            onClick={() => void handleRunFollowup()}
          >
            {followupBusy ? 'Отправка…' : 'Отправить дожим сейчас'}
          </Button>
        </div>
      )}
      {followupStatus && (
        <p
          role="status"
          className={`text-xs ${
            followupStatus.isError ? 'text-error-ink' : 'text-accent'
          }`}
        >
          {followupStatus.message}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[17px] font-extrabold">Журнал обработки</h2>
        <Button type="button" variant="ghost" size="sm" onClick={onClear}>Очистить</Button>
      </div>
      {entries.length === 0 ? (
        <p className="py-8 text-center text-sm text-secondary">
          Отправьте сообщение — здесь появится ответ сервера
          на каждый запрос
        </p>
      ) : (
        <ol className="flex flex-col">
          {entries.map(entry => {
            const showElapsed = entry.fragmentNumber === 2 || entry.fragmentNumber === 3;
            return (
              <li key={entry.id} className="flex min-w-0 flex-col gap-1.5 border-b border-border py-3">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <time
                    className="shrink-0 font-mono text-xs text-secondary"
                    dateTime={new Date(entry.timestamp).toISOString()}
                  >
                    {formatClock(entry.timestamp)}
                  </time>
                  {showElapsed && (
                    <span className="shrink-0 font-mono text-xs text-secondary">
                      +{entry.elapsed.toFixed(1)} с
                    </span>
                  )}
                  <Badge
                    tone={tone(entry.status)}
                    className="w-fit max-w-full whitespace-nowrap font-mono"
                  >
                    {entry.status}
                  </Badge>
                </div>
                <span className="min-w-0 break-words text-[13px]">{entry.text}</span>
                {entry.aiKeyMissing && (
                  <Link href="/dashboard/ai-providers" className="w-fit text-xs font-bold text-accent">
                    Добавить ключ
                  </Link>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {notice && notice.seconds > 0 && (
        <p className="text-sm text-secondary">
          Ответ агента появится через ~{notice.seconds} с
        </p>
      )}
    </section>
  );
}
