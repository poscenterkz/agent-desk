export interface LlmModelDefinition {
  id: string;
  provider: 'openai' | 'anthropic' | 'openrouter';
  label: string;
  tier: 'fast' | 'smart';
  supportsTemperature?: boolean;
}

export const LLM_MODELS: LlmModelDefinition[] = [
  { id: 'openai/gpt-4o-mini', provider: 'openai', label: 'GPT-4o mini', tier: 'fast' },
  { id: 'openai/gpt-4o', provider: 'openai', label: 'GPT-4o', tier: 'smart' },
  { id: 'openai/gpt-4.1-mini', provider: 'openai', label: 'GPT-4.1 mini', tier: 'fast' },
  { id: 'openai/gpt-4.1', provider: 'openai', label: 'GPT-4.1', tier: 'smart' },
  { id: 'anthropic/claude-haiku-5-5', provider: 'anthropic', label: 'Claude Haiku 5.5', tier: 'fast' },
  { id: 'anthropic/claude-sonnet-5-5', provider: 'anthropic', label: 'Claude Sonnet 5.5', tier: 'smart' },
  { id: 'anthropic/claude-opus-5-5', provider: 'anthropic', label: 'Claude Opus 5.5', tier: 'smart' },
  { id: 'openrouter/google/gemini-2.5-flash', provider: 'openrouter', label: 'Gemini 2.5 Flash (OpenRouter)', tier: 'fast' },
  { id: 'openrouter/deepseek/deepseek-chat', provider: 'openrouter', label: 'DeepSeek V3 (OpenRouter)', tier: 'smart' },
];

export interface ResolvedModel {
  provider: 'openai' | 'anthropic' | 'openrouter';
  providerModel: string;
  definition?: LlmModelDefinition;
}

export function resolveModel(model?: string | null): ResolvedModel | null {
  if (!model || typeof model !== 'string') {
    return null;
  }
  const trimmed = model.trim();
  if (!trimmed) {
    return null;
  }

  const normalizedId = trimmed.includes('/') ? trimmed : `openai/${trimmed}`;
  const found = LLM_MODELS.find((m) => m.id === normalizedId);
  if (!found) {
    return null;
  }

  const firstSlash = found.id.indexOf('/');
  const providerModel = found.id.slice(firstSlash + 1);

  return {
    provider: found.provider,
    providerModel,
    definition: found,
  };
}
