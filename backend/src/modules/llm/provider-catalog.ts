export interface ProviderExtraField {
  key: string;
  label: string;
  required: boolean;
  placeholder?: string;
}

export interface RecommendedCandidate {
  id: string;
  label: string;
}

export interface RecommendedModels {
  fast: RecommendedCandidate[];
  smart: RecommendedCandidate[];
}

export interface LlmProviderCatalogEntry {
  id: string;
  label: string;
  kind: 'openai' | 'anthropic' | 'azure';
  baseUrl: string | null;
  docsUrl: string;
  listModels: boolean;
  supportsTools: boolean;
  extraFields?: ProviderExtraField[];
  recommended: RecommendedModels;
  suggestedModels: string[];
}

export function isChatModel(id: string): boolean {
  const lower = id.toLowerCase();
  if (lower.endsWith(':batch')) return false;
  if (
    lower.includes('image') ||
    lower.includes('embedding') ||
    lower.includes('tts') ||
    lower.includes('whisper') ||
    lower.includes('moderation')
  ) {
    return false;
  }
  return true;
}

export function filterChatModels(models: { id: string; label: string }[]): { id: string; label: string }[] {
  return models.filter((m) => isChatModel(m.id));
}

function combineSuggested(rec: RecommendedModels): string[] {
  return Array.from(new Set([...rec.fast.map((c) => c.id), ...rec.smart.map((c) => c.id)]));
}

const OPENAI_REC: RecommendedModels = {
  fast: [
    { id: 'gpt-5.4-mini', label: 'GPT-5.4 Mini' },
    { id: 'gpt-5.6-luna', label: 'GPT-5.6 Luna' },
    { id: 'gpt-4.1-mini', label: 'GPT-4.1 Mini' },
  ],
  smart: [
    { id: 'gpt-5.5', label: 'GPT-5.5' },
    { id: 'gpt-5.4', label: 'GPT-5.4' },
    { id: 'gpt-4.1', label: 'GPT-4.1' },
  ],
};

const ANTHROPIC_REC: RecommendedModels = {
  fast: [
    { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
    { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5' },
  ],
  smart: [
    { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
    { id: 'claude-sonnet-5', label: 'Claude Sonnet 5' },
  ],
};

const GEMINI_REC: RecommendedModels = {
  fast: [
    { id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash' },
    { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash Lite' },
    { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
  ],
  smart: [
    { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' },
    { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
  ],
};

const OPENROUTER_REC: RecommendedModels = {
  fast: [
    { id: 'anthropic/claude-haiku-5.5', label: 'Claude Haiku 5.5' },
    { id: 'openai/gpt-5.4-mini', label: 'GPT-5.4 Mini' },
  ],
  smart: [
    { id: 'anthropic/claude-sonnet-5.5', label: 'Claude Sonnet 5.5' },
    { id: 'openai/gpt-5.5', label: 'GPT-5.5' },
  ],
};

const DEEPSEEK_REC: RecommendedModels = {
  fast: [{ id: 'deepseek-chat', label: 'DeepSeek V3 (Chat)' }],
  smart: [{ id: 'deepseek-reasoner', label: 'DeepSeek R1 (Reasoner)' }],
};

const MISTRAL_REC: RecommendedModels = {
  fast: [
    { id: 'mistral-small-latest', label: 'Mistral Small' },
    { id: 'open-mistral-7b', label: 'Mistral 7B' },
  ],
  smart: [{ id: 'mistral-large-latest', label: 'Mistral Large' }],
};

const XAI_REC: RecommendedModels = {
  fast: [
    { id: 'grok-2-mini', label: 'Grok 2 Mini' },
    { id: 'grok-beta', label: 'Grok Beta' },
  ],
  smart: [{ id: 'grok-2', label: 'Grok 2' }],
};

const GROQ_REC: RecommendedModels = {
  fast: [
    { id: 'llama-3.1-8b-instant', label: 'Llama 3.1 8B Instant' },
    { id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B Versatile' },
  ],
  smart: [
    { id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B Versatile' },
    { id: 'mixtral-8x7b-32768', label: 'Mixtral 8x7B' },
  ],
};

const TOGETHER_REC: RecommendedModels = {
  fast: [
    { id: 'meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo', label: 'Llama 3.1 8B Turbo' },
    { id: 'meta-llama/Llama-3.3-70B-Instruct-Turbo', label: 'Llama 3.3 70B Turbo' },
  ],
  smart: [
    { id: 'deepseek-ai/DeepSeek-V3', label: 'DeepSeek V3' },
    { id: 'meta-llama/Llama-3.3-70B-Instruct-Turbo', label: 'Llama 3.3 70B Turbo' },
  ],
};

const FIREWORKS_REC: RecommendedModels = {
  fast: [
    { id: 'accounts/fireworks/models/llama-v3p1-8b-instruct', label: 'Llama 3.1 8B Instruct' },
    { id: 'accounts/fireworks/models/llama-v3p3-70b-instruct', label: 'Llama 3.3 70B Instruct' },
  ],
  smart: [
    { id: 'accounts/fireworks/models/deepseek-v3', label: 'DeepSeek V3' },
    { id: 'accounts/fireworks/models/llama-v3p3-70b-instruct', label: 'Llama 3.3 70B Instruct' },
  ],
};

const PERPLEXITY_REC: RecommendedModels = {
  fast: [{ id: 'sonar', label: 'Sonar' }],
  smart: [
    { id: 'sonar-pro', label: 'Sonar Pro' },
    { id: 'sonar-reasoning', label: 'Sonar Reasoning' },
  ],
};

const QWEN_REC: RecommendedModels = {
  fast: [
    { id: 'qwen-plus', label: 'Qwen Plus' },
    { id: 'qwen-turbo', label: 'Qwen Turbo' },
  ],
  smart: [{ id: 'qwen-max', label: 'Qwen Max' }],
};

const MOONSHOT_REC: RecommendedModels = {
  fast: [
    { id: 'moonshot-v1-8k', label: 'Moonshot v1 8K' },
    { id: 'moonshot-v1-32k', label: 'Moonshot v1 32K' },
  ],
  smart: [
    { id: 'moonshot-v1-128k', label: 'Moonshot v1 128K' },
    { id: 'moonshot-v1-32k', label: 'Moonshot v1 32K' },
  ],
};

const YANDEX_REC: RecommendedModels = {
  fast: [{ id: 'yandexgpt-lite/latest', label: 'YandexGPT Lite' }],
  smart: [
    { id: 'yandexgpt/latest', label: 'YandexGPT' },
    { id: 'yandexgpt/rc', label: 'YandexGPT RC' },
  ],
};

const AZURE_REC: RecommendedModels = {
  fast: [],
  smart: [],
};

const CUSTOM_REC: RecommendedModels = {
  fast: [],
  smart: [],
};

export const LLM_PROVIDER_CATALOG: LlmProviderCatalogEntry[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    kind: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    docsUrl: 'https://platform.openai.com/api-keys',
    listModels: true,
    supportsTools: true,
    recommended: OPENAI_REC,
    suggestedModels: combineSuggested(OPENAI_REC),
  },
  {
    id: 'anthropic',
    label: 'Anthropic (Claude)',
    kind: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    docsUrl: 'https://console.anthropic.com/settings/keys',
    listModels: true,
    supportsTools: true,
    recommended: ANTHROPIC_REC,
    suggestedModels: combineSuggested(ANTHROPIC_REC),
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    kind: 'openai',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    docsUrl: 'https://aistudio.google.com/app/apikey',
    listModels: true,
    supportsTools: true,
    recommended: GEMINI_REC,
    suggestedModels: combineSuggested(GEMINI_REC),
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    kind: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    docsUrl: 'https://openrouter.ai/keys',
    listModels: true,
    supportsTools: true,
    recommended: OPENROUTER_REC,
    suggestedModels: combineSuggested(OPENROUTER_REC),
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    kind: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    docsUrl: 'https://platform.deepseek.com/api_keys',
    listModels: true,
    supportsTools: true,
    recommended: DEEPSEEK_REC,
    suggestedModels: combineSuggested(DEEPSEEK_REC),
  },
  {
    id: 'mistral',
    label: 'Mistral',
    kind: 'openai',
    baseUrl: 'https://api.mistral.ai/v1',
    docsUrl: 'https://console.mistral.ai/api-keys/',
    listModels: true,
    supportsTools: true,
    recommended: MISTRAL_REC,
    suggestedModels: combineSuggested(MISTRAL_REC),
  },
  {
    id: 'xai',
    label: 'xAI (Grok)',
    kind: 'openai',
    baseUrl: 'https://api.x.ai/v1',
    docsUrl: 'https://console.x.ai/',
    listModels: true,
    supportsTools: true,
    recommended: XAI_REC,
    suggestedModels: combineSuggested(XAI_REC),
  },
  {
    id: 'groq',
    label: 'Groq',
    kind: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1',
    docsUrl: 'https://console.groq.com/keys',
    listModels: true,
    supportsTools: true,
    recommended: GROQ_REC,
    suggestedModels: combineSuggested(GROQ_REC),
  },
  {
    id: 'together',
    label: 'Together AI',
    kind: 'openai',
    baseUrl: 'https://api.together.xyz/v1',
    docsUrl: 'https://api.together.xyz/settings/api-keys',
    listModels: true,
    supportsTools: true,
    recommended: TOGETHER_REC,
    suggestedModels: combineSuggested(TOGETHER_REC),
  },
  {
    id: 'fireworks',
    label: 'Fireworks AI',
    kind: 'openai',
    baseUrl: 'https://api.fireworks.ai/inference/v1',
    docsUrl: 'https://fireworks.ai/account/api-keys',
    listModels: true,
    supportsTools: true,
    recommended: FIREWORKS_REC,
    suggestedModels: combineSuggested(FIREWORKS_REC),
  },
  {
    id: 'perplexity',
    label: 'Perplexity',
    kind: 'openai',
    baseUrl: 'https://api.perplexity.ai',
    docsUrl: 'https://www.perplexity.ai/settings/api',
    listModels: false,
    supportsTools: false,
    recommended: PERPLEXITY_REC,
    suggestedModels: combineSuggested(PERPLEXITY_REC),
  },
  {
    id: 'qwen',
    label: 'Qwen (Alibaba Cloud)',
    kind: 'openai',
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    docsUrl: 'https://www.alibabacloud.com/help/en/model-studio/developer-reference/get-api-key',
    listModels: true,
    supportsTools: true,
    recommended: QWEN_REC,
    suggestedModels: combineSuggested(QWEN_REC),
  },
  {
    id: 'moonshot',
    label: 'Moonshot (Kimi)',
    kind: 'openai',
    baseUrl: 'https://api.moonshot.ai/v1',
    docsUrl: 'https://platform.moonshot.cn/console/api-keys',
    listModels: true,
    supportsTools: true,
    recommended: MOONSHOT_REC,
    suggestedModels: combineSuggested(MOONSHOT_REC),
  },
  {
    id: 'yandex',
    label: 'YandexGPT',
    kind: 'openai',
    baseUrl: 'https://llm.api.cloud.yandex.net/v1',
    docsUrl: 'https://yandex.cloud/docs/foundation-models/quickstart/yandexgpt',
    listModels: false,
    supportsTools: false,
    extraFields: [
      {
        key: 'folderId',
        label: 'Каталог (folderId)',
        required: true,
        placeholder: 'b1g...',
      },
    ],
    recommended: YANDEX_REC,
    suggestedModels: combineSuggested(YANDEX_REC),
  },
  {
    id: 'azure',
    label: 'Azure OpenAI',
    kind: 'azure',
    baseUrl: null,
    docsUrl: 'https://learn.microsoft.com/azure/ai-services/openai/',
    listModels: false,
    supportsTools: true,
    extraFields: [
      {
        key: 'apiVersion',
        label: 'Версия API (apiVersion)',
        required: true,
        placeholder: '2024-02-15-preview',
      },
      {
        key: 'deployment',
        label: 'Имя развёртывания (для проверки ключа)',
        required: true,
        placeholder: 'gpt-4o-mini',
      },
    ],
    recommended: AZURE_REC,
    suggestedModels: [],
  },
  {
    id: 'custom',
    label: 'Другое (совместимый с OpenAI)',
    kind: 'openai',
    baseUrl: null,
    docsUrl: '',
    listModels: true,
    supportsTools: true,
    recommended: CUSTOM_REC,
    suggestedModels: [],
  },
];

export function getProviderCatalogEntry(providerId: string): LlmProviderCatalogEntry | undefined {
  return LLM_PROVIDER_CATALOG.find((p) => p.id === providerId.toLowerCase().trim());
}
