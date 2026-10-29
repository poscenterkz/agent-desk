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

@Injectable()
export class AnthropicLlmProvider implements ILlmProvider {
  private readonly logger = new Logger(AnthropicLlmProvider.name);

  constructor(private readonly config: ConfigService) {}

  async generateResponse(
    messages: LlmMessage[],
    options?: LlmOptions,
    signal?: AbortSignal,
  ): Promise<LlmResult> {
    const apiKey = this.config.get<string>('ANTHROPIC_API_KEY');
    const baseUrl = this.config.get<string>('ANTHROPIC_BASE_URL', 'https://api.anthropic.com/v1');

    if (!apiKey) {
      throw new LlmError('provider_unavailable', 'ANTHROPIC_API_KEY is not configured', false);
    }

    const requestedModel = options?.model || 'claude-haiku-5-5';
    const resolved = resolveModel(requestedModel);
    const modelId = resolved?.providerModel || (requestedModel.includes('/') ? requestedModel.slice(requestedModel.indexOf('/') + 1) : requestedModel);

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
        });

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
