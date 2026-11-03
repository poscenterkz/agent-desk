import { safeFetch } from '../../src/common/net/safe-fetch';

export interface SendResult {
  ok: boolean;
  code?: 'NOT_CONFIGURED' | 'UNAUTHORIZED' | 'BAD_REQUEST' | 'BAD_RESPONSE' | 'RATE_LIMITED' | 'SERVER_ERROR' | 'NETWORK' | 'TIMEOUT';
  retryAfterSec?: number;
}

export interface TelegramDeps {
  fetch?: (url: string, init: any, opts: any) => Promise<Response>;
  sleep?: (ms: number) => Promise<void>;
}

const HOST = 'https://api.telegram.org'; // фиксированный адрес; пользовательских адресов нет
const MAX_ATTEMPTS = 3; const MAX_INLINE_WAIT_SEC = 30;

/**
 * Отправка сообщения. Токен подставляется только в путь запроса, нигде не логируется и не попадает в коды ошибок.
 * 401/403/404 — токен/чат неверны (без повторов); 400 — запрос отвергнут (без повторов);
 * 429 — ждём Retry-After (до 30 с), иначе возвращаем RATE_LIMITED с retryAfterSec; 5xx/сеть — до 3 попыток с backoff 1,2 с.
 */
export async function sendTelegram(token: string | undefined, chatId: string | undefined, text: string, timeoutMs = 10000, deps: TelegramDeps = {}): Promise<SendResult> {
  if (!token || !chatId) return { ok: false, code: 'NOT_CONFIGURED' };
  const doFetch = deps.fetch ?? (safeFetch as any); const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const body = JSON.stringify({ chat_id: chatId, text: text.slice(0, 3800), disable_web_page_preview: true });
  let last: SendResult = { ok: false, code: 'NETWORK' };
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const res: Response = await doFetch(`${HOST}/bot${token}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body, timeoutMs, maxResponseBytes: 64 * 1024 }, {});
      if (res.status === 200) {
        // Подтверждение Bot API: валидный JSON, ok===true и result с числовым message_id. Произвольный HTTP 200 доставкой не считается.
        let j: any = null;
        try { j = JSON.parse(await res.text()); } catch { j = null; }
        return j && j.ok === true && j.result && typeof j.result === 'object' && Number.isInteger(j.result.message_id) ? { ok: true } : { ok: false, code: 'BAD_RESPONSE' };
      }
      if (res.status === 401 || res.status === 403 || res.status === 404) return { ok: false, code: 'UNAUTHORIZED' };
      if (res.status === 400) return { ok: false, code: 'BAD_REQUEST' };
      if (res.status === 429) {
        let ra = Number(res.headers.get('retry-after')) || 0;
        try { const j: any = JSON.parse(await res.text()); ra = Number(j?.parameters?.retry_after) || ra; } catch { /* нет тела */ }
        ra = ra > 0 ? Math.min(ra, 86400) : 5;
        last = { ok: false, code: 'RATE_LIMITED', retryAfterSec: ra };
        if (ra > MAX_INLINE_WAIT_SEC || attempt === MAX_ATTEMPTS) return last;
        await sleep(ra * 1000); continue;
      }
      last = { ok: false, code: 'SERVER_ERROR' };
    } catch (e: any) {
      last = { ok: false, code: e?.name === 'TimeoutError' || e?.name === 'AbortError' || e?.code === 'ETIMEDOUT' ? 'TIMEOUT' : 'NETWORK' };
    }
    if (attempt < MAX_ATTEMPTS) await sleep(1000 * 2 ** (attempt - 1));
  }
  return last;
}
