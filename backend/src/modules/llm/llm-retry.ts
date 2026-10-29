import { LlmError } from './llm-error';

export interface RetryOptions {
  timeoutMs: number;
  signal?: AbortSignal;
}

export async function executeLlmWithRetry<T>(
  action: (attempt: number) => Promise<{ res?: Response; data?: T; networkError?: Error }>,
  options: RetryOptions,
): Promise<T> {
  const deadline = Date.now() + options.timeoutMs;
  const maxRetries = 2; // up to 2 retries = 3 total attempts

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (options.signal?.aborted) {
      throw new LlmError('timeout', options.signal.reason?.message || 'LLM call was aborted', true);
    }

    let result: { res?: Response; data?: T; networkError?: Error };
    try {
      result = await action(attempt);
    } catch (err: any) {
      result = { networkError: err };
    }

    if (result.networkError) {
      const isAbort =
        result.networkError.name === 'AbortError' ||
        options.signal?.aborted ||
        result.networkError.message?.toLowerCase().includes('abort') ||
        result.networkError.message?.toLowerCase().includes('timeout');

      if (isAbort) {
        throw new LlmError('timeout', 'Провайдер ИИ не ответил вовремя', true);
      }

      // Network error is 'unavailable'
      if (attempt < maxRetries) {
        const delayMs = attempt === 0 ? 1000 : 3000;
        if (Date.now() + delayMs + 2000 <= deadline) {
          await sleep(delayMs, options.signal);
          continue;
        }
      }
      throw new LlmError('unavailable', result.networkError.message || 'Сетевая ошибка при обращении к провайдеру ИИ', true);
    }

    const res = result.res;
    if (!res) {
      if (result.data !== undefined) {
        return result.data;
      }
      throw new LlmError('empty', 'Пустой ответ от провайдера', false);
    }

    if (res.ok) {
      return result.data as T;
    }

    const status = res.status;
    let errBody = '';
    try {
      errBody = await res.text();
    } catch {}

    if (status === 401 || status === 403) {
      throw new LlmError('auth', errBody || res.statusText, false, status);
    }

    if (status === 400 || status === 404 || status === 422) {
      throw new LlmError('bad_request', errBody || res.statusText, false, status);
    }

    if (status === 429) {
      if (attempt < maxRetries) {
        let delayMs = attempt === 0 ? 1000 : 3000;
        const retryAfterHeader = res.headers.get('retry-after');
        if (retryAfterHeader) {
          const parsedSec = Number(retryAfterHeader);
          if (Number.isFinite(parsedSec) && parsedSec > 0) {
            delayMs = Math.min(10000, parsedSec * 1000);
          }
        }
        if (Date.now() + delayMs + 2000 <= deadline) {
          await sleep(delayMs, options.signal);
          continue;
        }
      }
      throw new LlmError('rate_limit', errBody || 'Превышен лимит запросов (429)', true, 429);
    }

    if (status >= 500) {
      if (attempt < maxRetries) {
        const delayMs = attempt === 0 ? 1000 : 3000;
        if (Date.now() + delayMs + 2000 <= deadline) {
          await sleep(delayMs, options.signal);
          continue;
        }
      }
      throw new LlmError('unavailable', errBody || `Сервер провайдера недоступен (${status})`, true, status);
    }

    // Default for unhandled status
    throw new LlmError('bad_request', errBody || `HTTP ${status}: ${res.statusText}`, false, status);
  }

  throw new LlmError('unavailable', 'Исчерпаны попытки обращения к провайдеру ИИ', true);
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      return reject(new LlmError('timeout', 'LLM call aborted', true));
    }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    const onAbort = () => {
      clearTimeout(timer);
      reject(new LlmError('timeout', 'LLM call aborted', true));
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}
