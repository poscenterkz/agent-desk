import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ILlmProvider,
  LlmMessage,
  LlmOptions,
  LlmResult,
} from '../interfaces/llm-provider.interface';
import { LlmError } from '../llm-error';
import { executeLlmWithRetry } from '../llm-retry';
import { resolveModel } from '../models';
import { fromAnthropicResponse, toAnthropicPayload } from './anthropic-mapper';
import { assertSafeUrl } from '../../../common/net/safe-url';

export interface ExtendedAnthropicOptions extends LlmOptions {
  apiKey?: string;
  baseUrl?: string;
  provider?: string;
}

@Injectable()
export class AnthropicLlmProvider implements ILlmProvider {
  private readonly logger = new Logger(AnthropicLlmProvider.name);

  constructor(private readonly config: ConfigService) {}

  async generateResponse(
    messages: LlmMessage[],
    options?: ExtendedAnthropicOptions,
    signal?: AbortSignal,
  ): Promise<LlmResult> {
    const apiKey = options?.apiKey || this.config.get<string>('ANTHROPIC_API_KEY');
    const rawBaseUrl = options?.baseUrl || this.config.get<string>('ANTHROPIC_BASE_URL', 'https://api.anthropic.com/v1');

    if (!apiKey) {
      throw new LlmError('provider_unavailable', 'API-ключ не настроен', false);
    }

    const baseUrl = (rawBaseUrl || 'https://api.anthropic.com/v1').replace(/\/$/, '');
    await assertSafeUrl(baseUrl);

    const requestedModel = options?.model || 'claude-haiku-5-5';
    let modelId = requestedModel;
    if (modelId.startsWith('anthropic/')) {
      modelId = modelId.slice(10);
    } else {
      const resolved = resolveModel(requestedModel);
      if (resolved?.providerModel && resolved.provider === 'anthropic') {
        modelId = resolved.providerModel;
      }
    }

    const payload = toAnthropicPayload(messages, options, modelId);
    const timeoutMs = Number(this.config.get('LLM_TIMEOUT_MS', 60000)) || 60000;

    return executeLlmWithRetry<LlmResult>(
      async () => {
        const res = await fetch(`${baseUrl}/messages`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01',
          },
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
        const llmResult = fromAnthropicResponse(data);

        return {
          res,
          data: llmResult,
        };
      },
      { timeoutMs, signal },
    );
  }
}
