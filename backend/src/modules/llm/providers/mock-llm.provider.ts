import { Injectable, Logger } from '@nestjs/common';
import {
  ILlmProvider,
  LlmMessage,
  LlmOptions,
  LlmResult,
} from '../interfaces/llm-provider.interface';

@Injectable()
export class MockLlmProvider implements ILlmProvider {
  private readonly logger = new Logger(MockLlmProvider.name);

  async generateResponse(
    messages: LlmMessage[],
    options?: LlmOptions,
    signal?: AbortSignal,
  ): Promise<LlmResult> {
    if (signal?.aborted) {
      throw new Error(signal.reason?.message || signal.reason || 'LLM call was aborted');
    }

    const promptChars = messages.reduce((acc, m) => acc + (m.content?.length || 0), 0);
    const promptTokens = Math.max(1, Math.ceil(promptChars / 4));

    const lastUserMessage = [...messages].reverse().find((m) => m.role === 'user')?.content || '';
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

    // 1. Tool result check: if the last message has role 'tool', return "Готово: <result первые 100 символов>"
    const lastMsg = messages[messages.length - 1];
    if (lastMsg && lastMsg.role === 'tool') {
      const snippet = (lastMsg.content || '').slice(0, 100);
      const content = `Готово: ${snippet}`;
      return {
        content,
        toolCalls: [],
        usage: {
          promptTokens,
          completionTokens: Math.max(1, Math.ceil(content.length / 4)),
        },
      };
    }

    // 2. Tool call check: if last user message contains [[call:<name> <json>]] and matching tool is passed
    const callMatch = lastUserMessage.match(/\[\[call:([a-z][a-z0-9_]*)(?:\s+([\s\S]*?))?\]\]/i);
    if (callMatch) {
      const toolName = callMatch[1];
      const toolArgs = callMatch[2]?.trim() || '{}';

      const matchingTool = options?.tools?.find(
        (t) => t.name.toLowerCase() === toolName.toLowerCase(),
      );
      if (matchingTool) {
        const toolCallId = 'call_' + Math.random().toString(36).substring(2, 9);
        const completionChars = matchingTool.name.length + toolArgs.length;
        return {
          content: null,
          toolCalls: [
            {
              id: toolCallId,
              name: matchingTool.name,
              arguments: toolArgs,
            },
          ],
          usage: {
            promptTokens,
            completionTokens: Math.max(1, Math.ceil(completionChars / 4)),
          },
        };
      }
    }

    // 3. Normal text reply generation
    const lower = lastUserMessage.toLowerCase();
    let replyText: string;

    const systemMsg = messages.find((m) => m.role === 'system')?.content || '';
    if (systemMsg.includes('## Сведения из базы знаний')) {
      const match = systemMsg.match(/\[1\][^\n]*\n([\s\S]*?)(?:\n\n\[2\]|$)/);
      const chunk1 = match ? match[1].trim() : '';
      replyText = `По базе знаний: ${chunk1.slice(0, 200)}`;
    } else if (lower.includes('привет') || lower.includes('здравствуй') || lower.includes('добрый')) {
      replyText = 'Здравствуйте! Рад приветствовать вас. Чем могу помочь по нашим услугам?';
    } else if (lower.includes('цена') || lower.includes('стоимость') || lower.includes('тариф')) {
      replyText =
        'Стоимость базового тарифа составляет 2 990 руб/мес. В него входит подключение 1 WhatsApp номера и неограниченное число сообщений.\n\nХотите подключить тестовый период?';
    } else if (lower.includes('оператор') || lower.includes('человек') || lower.includes('менеджер')) {
      replyText = 'Переключаю вас на дежурного специалиста. Он свяжется с вами в течение пары минут.';
    } else if (lower.includes('как подключить') || lower.includes('инструкция')) {
      replyText =
        'Для подключения достаточно отсканировать QR-код в панели управления и задать инструкцию (промпт) для агента. Всё займёт не более 2 минут!';
    } else {
      replyText = `Спасибо за сообщение! Мы зафиксировали ваш запрос: "${lastUserMessage}".\n\nНаш ИИ-ассистент готов ответить на любые вопросы по интеграции или тарифам.`;
    }

    return {
      content: replyText,
      toolCalls: [],
      usage: {
        promptTokens,
        completionTokens: Math.max(1, Math.ceil(replyText.length / 4)),
      },
    };
  }
}
