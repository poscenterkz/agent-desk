import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OpenAiLlmProvider, ExtendedLlmOptions } from './openai-llm.provider';
import { LlmMessage, LlmResult } from '../interfaces/llm-provider.interface';

@Injectable()
export class OpenRouterLlmProvider extends OpenAiLlmProvider {
  constructor(config: ConfigService) {
    super(config);
    this.providerName = 'openrouter';
  }

  async generateResponse(
    messages: LlmMessage[],
    options?: ExtendedLlmOptions,
    signal?: AbortSignal,
  ): Promise<LlmResult> {
    return super.generateResponse(
      messages,
      {
        ...options,
        provider: 'openrouter',
        baseUrl: options?.baseUrl || this.config.get<string>('OPENROUTER_BASE_URL', 'https://openrouter.ai/api/v1'),
        apiKey: options?.apiKey || this.config.get<string>('OPENROUTER_API_KEY'),
      },
      signal,
    );
  }
}
