export type LlmErrorCode =
  | 'auth'
  | 'rate_limit'
  | 'bad_request'
  | 'timeout'
  | 'unavailable'
  | 'provider_unavailable'
  | 'empty';

export class LlmError extends Error {
  readonly code: LlmErrorCode;
  readonly retryable: boolean;
  readonly status?: number;

  constructor(code: LlmErrorCode, message: string, retryable: boolean, status?: number) {
    super(message);
    this.name = 'LlmError';
    this.code = code;
    this.retryable = retryable;
    this.status = status;
  }
}

export function llmErrorMessage(err: any): string {
  if (err instanceof LlmError) {
    switch (err.code) {
      case 'auth':
        return 'Неверный API-ключ провайдера ИИ';
      case 'rate_limit':
        return 'Провайдер ИИ перегружен, попробуйте позже';
      case 'timeout':
        return 'Провайдер ИИ не ответил вовремя';
      case 'unavailable':
        return 'Провайдер ИИ недоступен';
      case 'provider_unavailable':
        if (err.message && err.message.startsWith('Не подключён ключ ИИ')) {
          return err.message;
        }
        return 'Модель недоступна: не задан ключ провайдера';
      case 'bad_request': {
        const details = err.message ? `: ${err.message.slice(0, 200)}` : '';
        return `Провайдер ИИ отклонил запрос${details}`;
      }
      case 'empty':
        return 'ИИ вернул пустой ответ';
      default:
        return err.message || 'Ошибка провайдера ИИ';
    }
  }
  return err?.message || 'Ошибка провайдера ИИ';
}
