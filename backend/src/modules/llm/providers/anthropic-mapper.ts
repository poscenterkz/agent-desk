import {
  LlmMessage,
  LlmOptions,
  LlmResult,
  LlmToolCall,
  LlmUsage,
} from '../interfaces/llm-provider.interface';
import { LlmError } from '../llm-error';

export interface AnthropicContentBlock {
  type: 'text' | 'tool_use' | 'tool_result';
  text?: string;
  id?: string;
  name?: string;
  input?: any;
  tool_use_id?: string;
  content?: string;
}

export interface AnthropicMessage {
  role: 'user' | 'assistant';
  content: string | AnthropicContentBlock[];
}

export interface AnthropicPayload {
  model: string;
  system?: string;
  messages: AnthropicMessage[];
  max_tokens: number;
  temperature?: number;
  tools?: Array<{
    name: string;
    description: string;
    input_schema: Record<string, any>;
  }>;
}

export function toAnthropicPayload(
  messages: LlmMessage[],
  options?: LlmOptions,
  modelId: string = 'claude-haiku-5-5',
): AnthropicPayload {
  // 1. Extract and concatenate all system messages
  const systemMessages = messages.filter((m) => m.role === 'system');
  const systemString = systemMessages
    .map((m) => m.content || '')
    .filter((c) => c.trim().length > 0)
    .join('\n\n');

  // 2. Map non-system messages into intermediate items
  const nonSystem = messages.filter((m) => m.role !== 'system');
  const rawItems: AnthropicMessage[] = [];

  for (let i = 0; i < nonSystem.length; i++) {
    const m = nonSystem[i];

    if (m.role === 'tool') {
      // Group all consecutive 'tool' messages into a single 'user' message with multiple 'tool_result' blocks
      const toolBlocks: AnthropicContentBlock[] = [
        {
          type: 'tool_result',
          tool_use_id: m.toolCallId || '',
          content: m.content || '',
        },
      ];

      while (i + 1 < nonSystem.length && nonSystem[i + 1].role === 'tool') {
        i++;
        const nextTool = nonSystem[i];
        toolBlocks.push({
          type: 'tool_result',
          tool_use_id: nextTool.toolCallId || '',
          content: nextTool.content || '',
        });
      }

      rawItems.push({
        role: 'user',
        content: toolBlocks,
      });
    } else if (m.role === 'assistant') {
      if (m.toolCalls && m.toolCalls.length > 0) {
        const blocks: AnthropicContentBlock[] = [];
        if (m.content && m.content.trim().length > 0) {
          blocks.push({
            type: 'text',
            text: m.content,
          });
        }
        for (const tc of m.toolCalls) {
          let parsedInput = {};
          try {
            parsedInput = tc.arguments ? JSON.parse(tc.arguments) : {};
          } catch {
            parsedInput = {};
          }
          blocks.push({
            type: 'tool_use',
            id: tc.id,
            name: tc.name,
            input: parsedInput,
          });
        }
        rawItems.push({
          role: 'assistant',
          content: blocks,
        });
      } else {
        rawItems.push({
          role: 'assistant',
          content: m.content || '',
        });
      }
    } else {
      // role === 'user'
      rawItems.push({
        role: 'user',
        content: m.content || '',
      });
    }
  }

  // 3. Merge consecutive messages with the same role
  const mergedItems: AnthropicMessage[] = [];
  for (const item of rawItems) {
    if (mergedItems.length === 0) {
      mergedItems.push(item);
      continue;
    }

    const prev = mergedItems[mergedItems.length - 1];
    if (prev.role === item.role) {
      // Merge content blocks
      const prevBlocks: AnthropicContentBlock[] =
        typeof prev.content === 'string'
          ? [{ type: 'text', text: prev.content }]
          : prev.content;

      const itemBlocks: AnthropicContentBlock[] =
        typeof item.content === 'string'
          ? [{ type: 'text', text: item.content }]
          : item.content;

      prev.content = [...prevBlocks, ...itemBlocks];
    } else {
      mergedItems.push(item);
    }
  }

  const payload: AnthropicPayload = {
    model: modelId,
    messages: mergedItems,
    max_tokens: options?.maxTokens ?? 1000,
  };

  if (systemString) {
    payload.system = systemString;
  }

  if (options?.temperature !== undefined) {
    payload.temperature = options.temperature;
  }

  if (options?.tools && options.tools.length > 0) {
    payload.tools = options.tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.parameters || { type: 'object', properties: {} },
    }));
  }

  return payload;
}

export function fromAnthropicResponse(data: any): LlmResult {
  const contentBlocks = data.content || [];
  const textParts: string[] = [];
  const toolCalls: LlmToolCall[] = [];

  for (const block of contentBlocks) {
    if (block.type === 'text' && block.text) {
      textParts.push(block.text);
    } else if (block.type === 'tool_use') {
      toolCalls.push({
        id: block.id,
        name: block.name,
        arguments: JSON.stringify(block.input || {}),
      });
    }
  }

  const content = textParts.length > 0 ? textParts.join('\n') : null;

  if (!content && toolCalls.length === 0) {
    throw new LlmError('empty', 'ИИ вернул пустой ответ', false);
  }

  const usage: LlmUsage | undefined = data.usage
    ? {
        promptTokens: data.usage.input_tokens ?? 0,
        completionTokens: data.usage.output_tokens ?? 0,
      }
    : undefined;

  return {
    content,
    toolCalls,
    usage,
  };
}
