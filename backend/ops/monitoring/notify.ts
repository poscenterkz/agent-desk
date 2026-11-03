import { CheckState, MonitorState } from './state';

const NAMES: Record<string, string> = {
  'api.health': 'API', 'api.db': 'База данных', 'api.redis': 'Redis', frontend: 'Сайт (frontend)', disk: 'Диск сервера',
  'backup.local': 'Локальный бэкап', 'backup.offsite': 'Внешний бэкап', 'llm.failures': 'Ответы ИИ',
};
const REASONS: Record<string, string> = {
  API_UNREACHABLE: 'не отвечает', API_TIMEOUT: 'таймаут', API_TLS_ERROR: 'ошибка сертификата', API_DNS_FAILED: 'адрес не найден', API_BAD_RESPONSE: 'неверный ответ', API_REQUEST_FAILED: 'ошибка запроса',
  DB_DOWN: 'недоступна', REDIS_DOWN: 'недоступен',
  FRONTEND_UNREACHABLE: 'не отвечает', FRONTEND_TIMEOUT: 'таймаут', FRONTEND_TLS_ERROR: 'ошибка сертификата', FRONTEND_DNS_FAILED: 'адрес не найден', FRONTEND_REQUEST_FAILED: 'ошибка запроса',
  DISK_LOW_PERCENT: 'мало свободного места (%)', DISK_LOW_BYTES: 'мало свободного места',
  BACKUP_STATUS_MISSING: 'нет файла состояния бэкапа', BACKUP_STATUS_INVALID: 'файл состояния бэкапа повреждён', BACKUP_RUNNING_STALE: 'бэкап завис',
  BACKUP_FAILED: 'последний бэкап не удался', BACKUP_TIMEOUT: 'бэкап превысил лимит времени', BACKUP_ROTATE_FAILED: 'не удалось удалить старые копии',
  BACKUP_NEVER_SUCCEEDED: 'ещё не было успешного бэкапа', BACKUP_LOCAL_STALE: 'бэкап устарел',
  OFFSITE_FAILED: 'загрузка во внешнее хранилище не удалась', OFFSITE_NEVER_SUCCEEDED: 'внешних копий ещё нет', OFFSITE_STALE: 'внешняя копия устарела',
  LLM_FAILURES_HIGH: 'много окончательных сбоев ответа ИИ за последнее время',
};
const WA: Record<string, string> = { WA_BLOCKED: 'номер заблокирован', WA_NEEDS_QR: 'нужно заново отсканировать QR', WA_DISCONNECTED: 'отключён', WA_CONNECTION_MISSING: 'подключение не найдено' };

function label(id: string): string { return NAMES[id] ?? (id.startsWith('whatsapp.') ? `WhatsApp (агент ${id.slice(9, 17)})` : id); } // полный id — только в state; в тексте короткая метка
function reason(id: string, code: string): string {
  if (id.startsWith('whatsapp.')) return WA[code] ?? code;
  if (/^API_HTTP_\d+$/.test(code) || /^FRONTEND_HTTP_\d+$/.test(code)) return `ответ HTTP ${code.split('_').pop()}`;
  return REASONS[code] ?? code;
}

export interface Due { id: string; st: CheckState }
export const dueEntries = (s: MonitorState, now: Date): Due[] =>
  Object.entries(s.checks).filter(([, st]) => st.pending && (!st.nextAttemptAt || Date.parse(st.nextAttemptAt) <= now.getTime())).map(([id, st]) => ({ id, st })).sort((a, b) => a.id.localeCompare(b.id));

export interface Batch { text: string; included: string[]; queued: number }
const MAX_LINES = 20; const MAX_CHARS = 3500; // с запасом до лимита Telegram (4096)

/**
 * Одно сообщение с ЯВНЫМ списком включённых id. Только они подтверждаются/откладываются после отправки; остальные остаются в
 * очереди и уходят следующими сообщениями (с учётом maxMessagesPerHour). Безопасные тексты: без URL, токенов, телефонов.
 */
export function buildBatch(instance: string, due: Due[]): Batch {
  // Порядок: новые тревоги, восстановления, затем напоминания — напоминания не должны вытеснять ещё не доставленные тревоги.
  const ordered = [...due.filter((d) => d.st.pending === 'alert' && !d.st.reminder), ...due.filter((d) => d.st.pending === 'recovery'),
    ...due.filter((d) => d.st.pending === 'alert' && d.st.reminder)];
  const header = `Agent Desk (${instance})`;
  const lines: string[] = []; const included: string[] = [];
  let size = header.length;
  for (const d of ordered) {
    const line = d.st.pending === 'alert'
      ? `${d.st.reminder ? '[ВСЁ ЕЩЁ ПРОБЛЕМА]' : '[ПРОБЛЕМА]'} ${label(d.id)}: ${reason(d.id, d.st.lastCode)}`
      : `[ВОССТАНОВЛЕНО] ${label(d.id)}${d.st.downMin !== undefined ? ` (простой ~${d.st.downMin} мин)` : ''}`;
    if (lines.length >= MAX_LINES || size + line.length + 1 > MAX_CHARS - 80) break; // место под строку «в очереди»
    lines.push(line); included.push(d.id); size += line.length + 1;
  }
  const queued = ordered.length - included.length;
  const text = [header, ...lines, ...(queued > 0 ? [`В очереди ещё ${queued} (придут следующими сообщениями)`] : [])].join('\n');
  return { text, included, queued };
}
