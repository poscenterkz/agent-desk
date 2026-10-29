export function pluralize(n: number, forms: [string, string, string]): string {
  const value = Math.abs(n) % 100;
  const last = value % 10;
  if (value >= 11 && value <= 14) return forms[2];
  if (last === 1) return forms[0];
  if (last >= 2 && last <= 4) return forms[1];
  return forms[2];
}

export const pluralRu = pluralize;

export function formatTokensCount(n: number): string {
  return `${n} ${pluralize(n, ['токен', 'токена', 'токенов'])}`;
}

function dayDifference(date: Date, now: Date): number {
  const day = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((today - day) / 86400000);
}

export function formatDialogTime(value: string | null, now = new Date()): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const difference = dayDifference(date, now);
  if (difference === 0) return date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  if (difference === 1) return 'вчера';
  return date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }).replace(/\.$/, '');
}

export function formatMessageDay(value: string, now = new Date()): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const difference = dayDifference(date, now);
  if (difference === 0) return 'Сегодня';
  if (difference === 1) return 'Вчера';
  return date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
}

export function pauseReasonLabel(reason: import('./types').PauseReason): string {
  if (reason === 'OPERATOR_INTERVENTION') return 'оператор ответил';
  if (reason === 'STOP_PHRASE') return 'клиент написал стоп-фразу';
  if (reason === 'FUNCTION') return 'сработала функция';
  if (reason === 'FILTERED') return 'старый чат или стоп-лист';
  return 'пауза вручную';
}

export function pauseExpiry(pausedAt: string | null, hours: number): string | null {
  if (!pausedAt || hours <= 0) return null;
  const timestamp = new Date(pausedAt).getTime();
  if (Number.isNaN(timestamp)) return null;
  const expiry = new Date(timestamp + hours * 3600000);
  const formatted = expiry.toISOString();
  const time = expiry.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  return dayDifference(expiry, new Date()) === 0
    ? time
    : `${formatDialogTime(formatted)}, ${time}`;
}

export type MediaType =
  | 'image'
  | 'video'
  | 'audio'
  | 'voice'
  | 'document'
  | 'sticker'
  | 'location'
  | 'contact';

export interface ParsedMedia {
  type: MediaType | null;
  label: string;
  caption: string;
  fileName?: string;
}

const MEDIA_PREFIXES: { prefix: string; type: MediaType; label: string }[] = [
  { prefix: '[фото]', type: 'image', label: 'Фотография' },
  { prefix: '[видео]', type: 'video', label: 'Видео' },
  { prefix: '[голосовое сообщение]', type: 'voice', label: 'Голосовое сообщение' },
  { prefix: '[аудио]', type: 'audio', label: 'Аудиозапись' },
  { prefix: '[стикер]', type: 'sticker', label: 'Стикер' },
  { prefix: '[геолокация]', type: 'location', label: 'Геолокация' },
  { prefix: '[контакт]', type: 'contact', label: 'Контакт' },
];

export function parseMediaContent(text: string): ParsedMedia {
  if (!text) {
    return { type: null, label: '', caption: '' };
  }

  const docMatch = text.match(/^\[документ:\s*([^\]]+)\]\s*(.*)$/s);
  if (docMatch) {
    const fileName = docMatch[1].trim();
    const caption = docMatch[2].trim();
    return {
      type: 'document',
      label: fileName || 'Документ',
      caption,
      fileName,
    };
  }

  for (const item of MEDIA_PREFIXES) {
    if (text.startsWith(item.prefix)) {
      const caption = text.slice(item.prefix.length).trim();
      return {
        type: item.type,
        label: item.label,
        caption,
      };
    }
  }

  return { type: null, label: '', caption: text };
}

export function formatMediaPreview(text: string): string {
  const parsed = parseMediaContent(text);
  if (!parsed.type) return text;
  const label = parsed.type === 'document' && parsed.fileName
    ? `Документ: ${parsed.fileName}`
    : parsed.label;
  return parsed.caption ? `${label}: ${parsed.caption}` : label;
}

export function normalizePhone(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') {
    return null;
  }
  if (/[^\d+\s()\-.,]/.test(raw)) {
    return null;
  }
  let digits = raw.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('8')) {
    digits = '7' + digits.slice(1);
  }
  if (digits.length < 10 || digits.length > 15) {
    return null;
  }
  return `+${digits}`;
}
