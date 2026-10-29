import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ILlmProvider,
  LlmMessage,
  LlmOptions,
  LlmResult,
  LlmToolCall,
  LlmUsage,
} from '../interfaces/llm-provider.interface';
import { LlmError } from '../llm-error';
import { executeLlmWithRetry } from '../llm-retry';
import { resolveModel } from '../models';
import { assertSafeUrl } from '../../../common/net/safe-url';

export interface ExtendedLlmOptions extends LlmOptions {
  apiKey?: string;
  baseUrl?: string;
  provider?: string;
  extra?: Record<string, any>;
  extraHeaders?: Record<string, string>;
}

@Injectable()
export class OpenAiLlmProvider implements ILlmProvider {
  protected readonly logger = new Logger(OpenAiLlmProvider.name);
  protected providerName = 'openai';

  constructor(protected readonly config: ConfigService) {}

  async generateResponse(
    messages: LlmMessage[],
    options?: ExtendedLlmOptions,
    signal?: AbortSignal,
  ): Promise<LlmResult> {
    const apiKey = options?.apiKey || this.config.get<string>('OPENAI_API_KEY');
    const rawBaseUrl = options?.baseUrl || this.config.get<string>('OPENAI_BASE_URL', 'https://api.openai.com/v1');
    const defaultModel = this.config.get<string>('LLM_DEFAULT_MODEL', 'gpt-4o-mini');

    if (!apiKey) {
      throw new LlmError('provider_unavailable', 'API-ключ не настроен', false);
    }

    const baseUrl = (rawBaseUrl || 'https://api.openai.com/v1').replace(/\/$/, '');
    await assertSafeUrl(baseUrl);

    const requestedModel = options?.model || defaultModel;
    let modelId = requestedModel;

    const provider = options?.provider || 'openai';
    if (provider && modelId.startsWith(provider + '/')) {
      modelId = modelId.slice(provider.length + 1);
    } else if (provider === 'openai' && modelId.startsWith('openai/')) {
      modelId = modelId.slice(7);
    } else {
      const resolved = resolveModel(requestedModel);
      if (resolved?.providerModel && resolved.provider === provider) {
        modelId = resolved.providerModel;
      }
    }

    const isNewTokenFormat =
      modelId.startsWith('gpt-4.1') ||
      modelId.startsWith('o1') ||
      modelId.startsWith('o3');

    const supportsTemperature =
      !modelId.startsWith('o1') &&
      !modelId.startsWith('o3');

    const maxTokensValue = options?.maxTokens ?? 1000;

    const payload: any = {
      model: modelId,
      messages: messages.map((m) => {
        if (m.role === 'tool') {
          return {
            role: 'tool',
            tool_call_id: m.toolCallId,
            content: m.content || '',
          };
        }
        if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
          return {
            role: 'assistant',
            content: m.content || null,
            tool_calls: m.toolCalls.map((tc) => ({
              id: tc.id,
              type: 'function',
              function: {
                name: tc.name,
                arguments: tc.arguments,
              },
            })),
          };
        }
        return {
          role: m.role,
          content: m.content || '',
        };
      }),
    };

    if (isNewTokenFormat) {
      payload.max_completion_tokens = maxTokensValue;
    } else {
      payload.max_tokens = maxTokensValue;
    }

    if (supportsTemperature) {
      payload.temperature = options?.temperature ?? 0.7;
    }

    if (options?.tools && options.tools.length > 0) {
      payload.tools = options.tools.map((t) => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        },
      }));
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...this.getExtraHeaders(),
      ...(options?.extraHeaders || {}),
    };

    if (provider === 'yandex') {
      headers['Authorization'] = `Api-Key ${apiKey}`;
      const folderId = options?.extra?.folderId;
      if (folderId) {
        headers['x-folder-id'] = String(folderId);
      }
    } else if (provider === 'azure') {
      headers['api-key'] = apiKey;
    } else {
      headers['Authorization'] = `Bearer ${apiKey}`;
    }

    if (provider === 'openrouter') {
      const frontendUrl = this.config.get<string>('FRONTEND_URL', 'http://localhost:3000');
      headers['HTTP-Referer'] = frontendUrl;
      headers['X-Title'] = 'Agent Desk';
    }

    let endpointUrl = `${baseUrl}/chat/completions`;
    if (provider === 'azure') {
      const apiVersion = options?.extra?.apiVersion || '2024-02-15-preview';
      endpointUrl = `${baseUrl}/openai/deployments/${modelId}/chat/completions?api-version=${apiVersion}`;
    }

    const timeoutMs = Number(this.config.get('LLM_TIMEOUT_MS', 60000)) || 60000;

    return executeLlmWithRetry<LlmResult>(
      async () => {
        const res = await fetch(endpointUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
          signal,
          redirect: 'manual',
        });

        if (res.status >= 300 && res.status < 400) {
          throw new LlmError('bad_request', 'Провайдер вернул редирект — запрещено', false, res.status);
        }

        if (!res.ok) {
          return { res };
        }

        const data = await res.json();
        const choice = data.choices?.[0];
        const msg = choice?.message;

        const toolCalls: LlmToolCall[] =
          msg?.tool_calls?.map((tc: any) => ({
            id: tc.id,
            name: tc.function?.name,
            arguments: tc.function?.arguments || '{}',
          })) || [];

        const content = msg?.content ?? null;

        if (!content && toolCalls.length === 0) {
          throw new LlmError('empty', 'ИИ вернул пустой ответ', false);
        }

        const usage: LlmUsage | undefined = data.usage
          ? {
              promptTokens: data.usage.prompt_tokens ?? 0,
              completionTokens: data.usage.completion_tokens ?? 0,
            }
          : undefined;

        return {
          res,
          data: {
            content,
            toolCalls,
            usage,
          },
        };
      },
      { timeoutMs, signal },
    );
  }

  protected getExtraHeaders(): Record<string, string> {
    return {};
  }
}
