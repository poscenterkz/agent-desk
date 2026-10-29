'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  FileText,
  Image,
  MapPin,
  Mic,
  Music,
  Smartphone,
  Smile,
  User,
  Video,
} from 'lucide-react';
import { Badge, Button } from '@/components/ui';
import { parseMediaContent, pluralize, type MediaType } from '@/lib/format';
import type { Message } from '@/lib/types';

const authors = { CLIENT: 'Клиент', AGENT: 'ИИ', OPERATOR: 'Оператор' };
const KIND_LABELS: Record<string, string> = {
  limit: 'Лимит',
  offhours: 'Нерабочее время',
  followup: 'Дожим',
  campaign: 'Рассылка',
};

const MEDIA_ICONS: Record<MediaType, typeof Image> = {
  image: Image,
  video: Video,
  voice: Mic,
  audio: Music,
  document: FileText,
  sticker: Smile,
  location: MapPin,
  contact: User,
};

export function MessageBubble({ message, onRetry }: {
  message: Message;
  onRetry?: (message: Message) => Promise<void>;
}) {
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState('');
  const client = message.senderType === 'CLIENT';
  const color = client ? 'border border-border bg-surface text-ink rounded-bl-sm' :
    message.senderType === 'AGENT' ? 'bg-accent-soft text-accent-ink rounded-br-sm' :
      'bg-ink text-background rounded-br-sm';
  const time = new Date(message.createdAt).toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
  });
  const pending = message.status === 'PENDING';
  const failed = message.status === 'FAILED';
  const parsedMedia = parseMediaContent(message.content);
  const MediaIcon = parsedMedia.type ? MEDIA_ICONS[parsedMedia.type] : null;

  async function retry() {
    if (!onRetry || retrying) return;
    setRetrying(true);
    setRetryError('');
    try {
      await onRetry(message);
    } catch (err) {
      setRetryError(err instanceof Error ? err.message : 'Не удалось повторить отправку');
    } finally {
      setRetrying(false);
    }
  }

  return (
    <div className={`flex max-w-[85%] flex-col gap-1 sm:max-w-[70%] ${
      client ? 'self-start' : 'self-end items-end'
    }`}>
      <span className="flex items-center gap-1.5 text-xs font-bold text-secondary">
        <span>{authors[message.senderType]} · {time}</span>
        {message.kind && KIND_LABELS[message.kind] && (
          <Badge tone="neutral" className="px-1.5 py-0 text-[10px]">
            {KIND_LABELS[message.kind]}
          </Badge>
        )}
      </span>
      <div className={`max-w-full whitespace-pre-line break-words rounded-card px-3.5 py-2.5 text-sm ${
        color
      } ${pending ? 'opacity-60' : ''}`}>
        {parsedMedia.type && MediaIcon ? (
          <div className="flex flex-col gap-1.5">
            <div
              className={`inline-flex items-center gap-1.5 self-start rounded-full px-2.5 py-1 text-xs font-semibold ${
                message.senderType === 'OPERATOR'
                  ? 'bg-white/15 text-background'
                  : 'bg-surface/80 text-ink shadow-sm'
              }`}
            >
              <MediaIcon size={14} className="shrink-0" aria-hidden="true" />
              <span className="truncate">{parsedMedia.label}</span>
            </div>
            {parsedMedia.caption && (
              <p className="whitespace-pre-line break-words">{parsedMedia.caption}</p>
            )}
          </div>
        ) : (
          message.content
        )}
      </div>
      {message.senderType === 'OPERATOR' && message.origin === 'phone' && (
        <span className="flex items-center gap-1 text-[11px] text-secondary">
          <Smartphone size={12} aria-hidden="true" />
          <span>Оператор · с телефона</span>
        </span>
      )}
      {message.senderType === 'AGENT' &&
        typeof message.tokensUsed === 'number' &&
        message.tokensUsed > 0 && (
          <span className="text-[11px] text-secondary">
            {message.tokensUsed}{' '}
            {pluralize(message.tokensUsed, ['токен', 'токена', 'токенов'])}
          </span>
        )}
      {message.senderType === 'AGENT' &&
        message.knowledgeRefs &&
        message.knowledgeRefs.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-secondary mt-0.5">
            <span>Источники:</span>
            {Array.from(
              new Map(
                message.knowledgeRefs.map(ref => [ref.sourceId, ref]),
              ).values(),
            ).map(ref => (
              <Link
                key={ref.sourceId}
                href={`/dashboard/knowledge/${encodeURIComponent(ref.sourceId)}`}
                className={
                  'rounded-md border border-border bg-background px-2 py-0.5 ' +
                  'text-[11px] font-medium text-ink transition-colors ' +
                  'hover:bg-accent-soft hover:text-accent'
                }
              >
                {ref.sourceName}
              </Link>
            ))}
          </div>
        )}
      {pending && <span role="status" className="text-xs text-secondary">Отправка…</span>}
      {failed && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-error-ink">
          <span>Не отправлено</span>
          {onRetry && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={retrying}
              onClick={() => void retry()}
            >
              {retrying ? 'Отправка…' : 'Повторить'}
            </Button>
          )}
          {retryError && <span role="alert">{retryError}</span>}
        </div>
      )}
    </div>
  );
}
