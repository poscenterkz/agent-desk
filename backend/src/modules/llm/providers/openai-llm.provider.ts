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

@Injectable()
export class OpenAiLlmProvider implements ILlmProvider {
  private readonly logger = new Logger(OpenAiLlmProvider.name);

  constructor(private readonly config: ConfigService) {}

  async generateResponse(
    messages: LlmMessage[],
    options?: LlmOptions,
    signal?: AbortSignal,
  ): Promise<LlmResult> {
    const apiKey = this.config.get<string>('OPENAI_API_KEY');
    const baseUrl = this.config.get<string>('OPENAI_BASE_URL', 'https://api.openai.com/v1');
    const defaultModel = this.config.get<string>('LLM_DEFAULT_MODEL', 'gpt-4o-mini');

    if (!apiKey) {
      throw new Error('OPENAI_API_KEY is not configured');
    }

    const payload: any = {
      model: options?.model || defaultModel,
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
      temperature: options?.temperature ?? 0.7,
      max_tokens: options?.maxTokens ?? 1000,
    };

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
    const choice = data.choices?.[0];
    const msg = choice?.message;

    const toolCalls: LlmToolCall[] =
      msg?.tool_calls?.map((tc: any) => ({
        id: tc.id,
        name: tc.function?.name,
        arguments: tc.function?.arguments || '{}',
      })) || [];

    const content = msg?.content ?? null;

    const usage: LlmUsage | undefined = data.usage
      ? {
          promptTokens: data.usage.prompt_tokens ?? 0,
          completionTokens: data.usage.completion_tokens ?? 0,
        }
      : undefined;

    return {
      content,
      toolCalls,
      usage,
    };
  }
}
