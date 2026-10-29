import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ILlmProvider, LlmMessage, LlmOptions, LlmResult } from './interfaces/llm-provider.interface';
import { LlmError } from './llm-error';
import { LLM_MODELS, resolveModel } from './models';
import { AnthropicLlmProvider } from './providers/anthropic-llm.provider';
import { MockLlmProvider } from './providers/mock-llm.provider';
import { OpenAiLlmProvider } from './providers/openai-llm.provider';
import { OpenRouterLlmProvider } from './providers/openrouter-llm.provider';

export class LlmConcurrencyLimitException extends Error {
  readonly code = 'CONCURRENCY_LIMIT';
  constructor(message: string) {
    super(message);
    this.name = 'LlmConcurrencyLimitException';
  }
}

@Injectable()
export class LlmService {
  private readonly logger = new Logger(LlmService.name);
  private readonly mode: 'mock' | 'live';
  private activeCallsPerOrg: Map<string, number> = new Map();

  constructor(
    private readonly config: ConfigService,
    private readonly mockProvider: MockLlmProvider,
    private readonly openAiProvider: OpenAiLlmProvider,
    @Optional() private readonly anthropicProvider?: AnthropicLlmProvider,
    @Optional() private readonly openRouterProvider?: OpenRouterLlmProvider,
  ) {
    const providerSetting = (this.config.get<string>('LLM_PROVIDER', 'mock') || 'mock').toLowerCase();

    if (providerSetting === 'live' || providerSetting === 'openai') {
      this.mode = 'live';

      const hasOpenAi = !!this.config.get<string>('OPENAI_API_KEY');
      const hasAnthropic = !!this.config.get<string>('ANTHROPIC_API_KEY');
      const hasOpenRouter = !!this.config.get<string>('OPENROUTER_API_KEY');

      if (!hasOpenAi && !hasAnthropic && !hasOpenRouter) {
        throw new Error(
          'LLM_PROVIDER is set to "live" (or "openai"), but no API keys configured (OPENAI_API_KEY, ANTHROPIC_API_KEY, OPENROUTER_API_KEY). At least one key is required.',
        );
      }
      this.logger.log(`LlmService initialized in LIVE mode (configured: OpenAI=${hasOpenAi}, Anthropic=${hasAnthropic}, OpenRouter=${hasOpenRouter})`);
    } else {
      this.mode = 'mock';
      this.logger.log('LlmService initialized with MockLlmProvider (MOCK mode)');
    }
  }

  isProviderAvailable(provider: 'openai' | 'anthropic' | 'openrouter'): boolean {
    if (this.mode === 'mock') {
      return true;
    }
    switch (provider) {
      case 'openai':
        return !!this.config.get<string>('OPENAI_API_KEY');
      case 'anthropic':
        return !!this.config.get<string>('ANTHROPIC_API_KEY');
      case 'openrouter':
        return !!this.config.get<string>('OPENROUTER_API_KEY');
      default:
        return false;
    }
  }

  getModelsCatalog() {
    return {
      mode: this.mode,
      models: LLM_MODELS.map((m) => ({
        id: m.id,
        label: m.label,
        provider: m.provider,
        tier: m.tier,
        available: this.isProviderAvailable(m.provider),
      })),
    };
  }

  getMode(): 'mock' | 'live' {
    return this.mode;
  }

  async generateReply(
    organizationId: string,
    messages: LlmMessage[],
    options?: LlmOptions,
  ): Promise<LlmResult> {
    const maxConcurrency = Number(this.config.get<number>('MAX_CONCURRENT_LLM_PER_ORG', 5)) || 5;
    const current = this.activeCallsPerOrg.get(organizationId) || 0;

    if (current >= maxConcurrency) {
      this.logger.warn(`Org ${organizationId} exceeded LLM concurrency limit (${maxConcurrency})`);
      throw new LlmConcurrencyLimitException(`LLM concurrency limit of ${maxConcurrency} exceeded for organization.`);
    }

    this.activeCallsPerOrg.set(organizationId, current + 1);

    const rawTimeout = this.config.get('LLM_TIMEOUT_MS');
    const parsedTimeout = Number(rawTimeout);
    const timeoutMs = Number.isFinite(parsedTimeout) && parsedTimeout > 0 ? parsedTimeout : 60000;

    const abortController = new AbortController();
    let timer: NodeJS.Timeout | undefined;

    const startTime = Date.now();
    let selectedProviderName = 'mock';
    let selectedModel = options?.model || 'gpt-4o-mini';

    try {
      timer = setTimeout(() => {
        abortController.abort(new Error(`LLM provider timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      const abortPromise = new Promise<never>((_, reject) => {
        if (abortController.signal.aborted) {
          reject(abortController.signal.reason || new Error(`LLM provider timed out after ${timeoutMs}ms`));
        } else {
          abortController.signal.addEventListener(
            'abort',
            () => {
              reject(abortController.signal.reason || new Error(`LLM provider timed out after ${timeoutMs}ms`));
            },
            { once: true },
          );
        }
      });

      let targetProvider: ILlmProvider;

      if (this.mode === 'mock') {
        targetProvider = this.mockProvider;
        selectedProviderName = 'mock';
      } else {
        // LIVE mode: pick provider by agent model
        const resolved = resolveModel(options?.model);
        if (!resolved) {
          throw new LlmError('bad_request', `Неизвестная модель: ${options?.model}`, false);
        }

        selectedProviderName = resolved.provider;
        selectedModel = resolved.providerModel;

        if (!this.isProviderAvailable(resolved.provider)) {
          throw new LlmError(
            'provider_unavailable',
            `Модель недоступна: не задан ключ провайдера ${resolved.provider.toUpperCase()}`,
            false,
          );
        }

        if (resolved.provider === 'openai') {
          targetProvider = this.openAiProvider;
        } else if (resolved.provider === 'anthropic') {
          targetProvider = this.anthropicProvider || new AnthropicLlmProvider(this.config);
        } else if (resolved.provider === 'openrouter') {
          targetProvider = this.openRouterProvider || new OpenRouterLlmProvider(this.config);
        } else {
          throw new LlmError('bad_request', `Неподдерживаемый провайдер: ${resolved.provider}`, false);
        }
      }

      const result = await Promise.race([
        targetProvider.generateResponse(messages, options, abortController.signal),
        abortPromise,
      ]);

      const durationMs = Date.now() - startTime;
      const promptTok = result.usage?.promptTokens ?? 0;
      const compTok = result.usage?.completionTokens ?? 0;
      this.logger.log(
        `LLM call succeeded [provider: ${selectedProviderName}, model: ${selectedModel}, duration: ${durationMs}ms, tokens: prompt=${promptTok}, completion=${compTok}]`,
      );

      return result;
    } catch (err: any) {
      const durationMs = Date.now() - startTime;
      this.logger.warn(
        `LLM call failed [provider: ${selectedProviderName}, model: ${selectedModel}, duration: ${durationMs}ms, error: ${err?.message || err}]`,
      );
      throw err;
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
      const updated = (this.activeCallsPerOrg.get(organizationId) || 1) - 1;
      if (updated <= 0) {
        this.activeCallsPerOrg.delete(organizationId);
      } else {
        this.activeCallsPerOrg.set(organizationId, updated);
      }
    }
  }
}
