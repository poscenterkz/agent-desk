import { Injectable, Logger } from '@nestjs/common';
import { ILlmProvider, LlmMessage, LlmOptions } from '../interfaces/llm-provider.interface';

@Injectable()
export class MockLlmProvider implements ILlmProvider {
  private readonly logger = new Logger(MockLlmProvider.name);

  async generateResponse(messages: LlmMessage[], options?: LlmOptions, signal?: AbortSignal): Promise<string> {
    if (signal?.aborted) {
      throw new Error(signal.reason?.message || signal.reason || 'LLM call was aborted');
    }

    const lastUserMessage = [...messages].reverse().find((m) => m.role === 'user')?.content || '';
    const systemPrompt = messages.find((m) => m.role === 'system')?.content || '';

    this.logger.log(`[MockLLM] Generating reply for input: "${lastUserMessage.slice(0, 50)}..."`);

    // Simulate minor inference delay with abort signal support
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (signal) signal.removeEventListener('abort', onAbort);
        resolve();
      }, 200);

      const onAbort = () => {
        clearTimeout(timer);
        reject(new Error(signal?.reason?.message || signal?.reason || 'LLM call was aborted'));
      };

      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    });

    if (signal?.aborted) {
      throw new Error(signal.reason?.message || signal.reason || 'LLM call was aborted');
    }

    const lower = lastUserMessage.toLowerCase();

    if (lower.includes('привет') || lower.includes('здравствуй') || lower.includes('добрый')) {
      return 'Здравствуйте! Рад приветствовать вас. Чем могу помочь по нашим услугам?';
    }
    if (lower.includes('цена') || lower.includes('стоимость') || lower.includes('тариф')) {
      return 'Стоимость базового тарифа составляет 2 990 руб/мес. В него входит подключение 1 WhatsApp номера и неограниченное число сообщений.\n\nХотите подключить тестовый период?';
    }
    if (lower.includes('оператор') || lower.includes('человек') || lower.includes('менеджер')) {
      return 'Переключаю вас на дежурного специалиста. Он свяжется с вами в течение пары минут.';
    }
    if (lower.includes('как подключить') || lower.includes('инструкция')) {
      return 'Для подключения достаточно отсканировать QR-код в панели управления и задать инструкцию (промпт) для агента. Всё займёт не более 2 минут!';
    }

    // Default contextual answer referencing system prompt flavor if present
    return `Спасибо за сообщение! Мы зафиксировали ваш запрос: "${lastUserMessage}".\n\nНаш ИИ-ассистент готов ответить на любые вопросы по интеграции или тарифам.`;
  }
}
