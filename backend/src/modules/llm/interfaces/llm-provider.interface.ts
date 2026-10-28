export interface LlmToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface LlmUsage {
  promptTokens: number;
  completionTokens: number;
}

export interface LlmResult {
  content: string | null;
  toolCalls: LlmToolCall[];
  usage?: LlmUsage;
}

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content?: string | null;
  toolCallId?: string;
  toolCalls?: LlmToolCall[];
}

export interface LlmToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, any>;
}

export interface LlmOptions {
  model?: string;
  temperature?: number;
  maxTokens?: number;
  tools?: LlmToolDefinition[];
}

export interface ILlmProvider {
  generateResponse(messages: LlmMessage[], options?: LlmOptions, signal?: AbortSignal): Promise<LlmResult>;
}
