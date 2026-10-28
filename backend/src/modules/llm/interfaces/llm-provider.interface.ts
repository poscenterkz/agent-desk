export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LlmOptions {
  model?: string;
  temperature?: number;
  maxTokens?: number;
}

export interface ILlmProvider {
  generateResponse(messages: LlmMessage[], options?: LlmOptions, signal?: AbortSignal): Promise<string>;
}
