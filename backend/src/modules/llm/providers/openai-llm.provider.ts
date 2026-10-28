import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ILlmProvider, LlmMessage, LlmOptions } from '../interfaces/llm-provider.interface';

@Injectable()
export class OpenAiLlmProvider implements ILlmProvider {
  private readonly logger = new Logger(OpenAiLlmProvider.name);

  constructor(private readonly config: ConfigService) {}

  async generateResponse(messages: LlmMessage[], options?: LlmOptions, signal?: AbortSignal): Promise<string> {
    const apiKey = this.config.get<string>('OPENAI_API_KEY');
    const baseUrl = this.config.get<string>('OPENAI_BASE_URL', 'https://api.openai.com/v1');
    const defaultModel = this.config.get<string>('LLM_DEFAULT_MODEL', 'gpt-4o-mini');

    if (!apiKey) {
      throw new Error('OPENAI_API_KEY is not configured');
    }

    const payload = {
      model: options?.model || defaultModel,
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
      temperature: options?.temperature ?? 0.7,
      max_tokens: options?.maxTokens ?? 1000,
    };

    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
      signal,
    });

    if (!res.ok) {
      const errText = await res.text();
      this.logger.error(`OpenAI API request failed: ${res.status} - ${errText}`);
      throw new Error(`OpenAI API failed: ${res.statusText}`);
    }

    const data = await res.json();
    return data.choices?.[0]?.message?.content || '';
  }
}
