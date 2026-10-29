export interface ProviderExtraField {
  key: string;
  label: string;
  required: boolean;
  placeholder?: string;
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
  suggestedModels: string[];
}

export const LLM_PROVIDER_CATALOG: LlmProviderCatalogEntry[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    kind: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    docsUrl: 'https://platform.openai.com/api-keys',
    listModels: true,
    supportsTools: true,
    suggestedModels: ['gpt-4.1-mini', 'gpt-4.1', 'gpt-4o-mini', 'gpt-4o'],
  },
  {
    id: 'anthropic',
    label: 'Anthropic (Claude)',
    kind: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    docsUrl: 'https://console.anthropic.com/settings/keys',
    listModels: true,
    supportsTools: true,
    suggestedModels: ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5-5'],
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    kind: 'openai',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    docsUrl: 'https://aistudio.google.com/app/apikey',
    listModels: true,
    supportsTools: true,
    suggestedModels: ['gemini-2.5-flash', 'gemini-2.5-pro'],
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    kind: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    docsUrl: 'https://openrouter.ai/keys',
    listModels: true,
    supportsTools: true,
    suggestedModels: ['openai/gpt-4o-mini', 'anthropic/claude-sonnet-5.5', 'deepseek/deepseek-chat', 'meta-llama/llama-3.3-70b-instruct'],
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    kind: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    docsUrl: 'https://platform.deepseek.com/api_keys',
    listModels: true,
    supportsTools: true,
    suggestedModels: ['deepseek-chat', 'deepseek-reasoner'],
  },
  {
    id: 'mistral',
    label: 'Mistral',
    kind: 'openai',
    baseUrl: 'https://api.mistral.ai/v1',
    docsUrl: 'https://console.mistral.ai/api-keys/',
    listModels: true,
    supportsTools: true,
    suggestedModels: ['mistral-large-latest', 'mistral-small-latest', 'codestral-latest'],
  },
  {
    id: 'xai',
    label: 'xAI (Grok)',
    kind: 'openai',
    baseUrl: 'https://api.x.ai/v1',
    docsUrl: 'https://console.x.ai/',
    listModels: true,
    supportsTools: true,
    suggestedModels: ['grok-2', 'grok-2-mini', 'grok-beta'],
  },
  {
    id: 'groq',
    label: 'Groq',
    kind: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1',
    docsUrl: 'https://console.groq.com/keys',
    listModels: true,
    supportsTools: true,
    suggestedModels: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'mixtral-8x7b-32768'],
  },
  {
    id: 'together',
    label: 'Together AI',
    kind: 'openai',
    baseUrl: 'https://api.together.xyz/v1',
    docsUrl: 'https://api.together.xyz/settings/api-keys',
    listModels: true,
    supportsTools: true,
    suggestedModels: ['meta-llama/Llama-3.3-70B-Instruct-Turbo', 'deepseek-ai/DeepSeek-V3'],
  },
  {
    id: 'fireworks',
    label: 'Fireworks AI',
    kind: 'openai',
    baseUrl: 'https://api.fireworks.ai/inference/v1',
    docsUrl: 'https://fireworks.ai/account/api-keys',
    listModels: true,
    supportsTools: true,
    suggestedModels: ['accounts/fireworks/models/llama-v3p3-70b-instruct', 'accounts/fireworks/models/deepseek-v3'],
  },
  {
    id: 'perplexity',
    label: 'Perplexity',
    kind: 'openai',
    baseUrl: 'https://api.perplexity.ai',
    docsUrl: 'https://www.perplexity.ai/settings/api',
    listModels: false,
    supportsTools: false,
    suggestedModels: ['sonar-pro', 'sonar', 'sonar-reasoning'],
  },
  {
    id: 'qwen',
    label: 'Qwen (Alibaba Cloud)',
    kind: 'openai',
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    docsUrl: 'https://www.alibabacloud.com/help/en/model-studio/developer-reference/get-api-key',
    listModels: true,
    supportsTools: true,
    suggestedModels: ['qwen-max', 'qwen-plus', 'qwen-turbo', 'qwen-2.5-72b-instruct'],
  },
  {
    id: 'moonshot',
    label: 'Moonshot (Kimi)',
    kind: 'openai',
    baseUrl: 'https://api.moonshot.ai/v1',
    docsUrl: 'https://platform.moonshot.cn/console/api-keys',
    listModels: true,
    supportsTools: true,
    suggestedModels: ['moonshot-v1-8k', 'moonshot-v1-32k', 'moonshot-v1-128k'],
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
    suggestedModels: ['yandexgpt/latest', 'yandexgpt-lite/latest', 'yandexgpt/rc'],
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
    suggestedModels: ['gpt-4o', 'gpt-4o-mini', 'gpt-35-turbo'],
  },
  {
    id: 'custom',
    label: 'Другое (совместимый с OpenAI)',
    kind: 'openai',
    baseUrl: null,
    docsUrl: '',
    listModels: true,
    supportsTools: true,
    suggestedModels: ['gpt-4o', 'gpt-4o-mini', 'llama-3-70b'],
  },
];

export function getProviderCatalogEntry(providerId: string): LlmProviderCatalogEntry | undefined {
  return LLM_PROVIDER_CATALOG.find((p) => p.id === providerId.toLowerCase().trim());
}
