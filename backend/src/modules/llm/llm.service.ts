import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ILlmProvider, LlmMessage, LlmOptions, LlmResult } from './interfaces/llm-provider.interface';
import { LlmError } from './llm-error';
import { LLM_MODELS, resolveModel } from './models';
import { AnthropicLlmProvider } from './providers/anthropic-llm.provider';
import { MockLlmProvider } from './providers/mock-llm.provider';
import { OpenAiLlmProvider } from './providers/openai-llm.provider';
import { OpenRouterLlmProvider } from './providers/openrouter-llm.provider';
import { PrismaService } from '../prisma/prisma.service';
import { CryptoService } from '../crypto/crypto.service';
import { getProviderCatalogEntry } from './provider-catalog';

export class LlmConcurrencyLimitException extends Error {
  readonly code = 'CONCURRENCY_LIMIT';
  constructor(message: string) {
    super(message);
    this.name = 'LlmConcurrencyLimitException';
  }
}

export interface ExtendedGenerateOptions extends LlmOptions {
  agent?: any;
  agentId?: string;
  llmCredentialId?: string | null;
  credential?: any;
  apiKey?: string;
  baseUrl?: string;
  provider?: string;
  extra?: Record<string, any>;
  extraHeaders?: Record<string, string>;
}

@Injectable()
export class LlmService {
  private readonly logger = new Logger(LlmService.name);
  private readonly mode: 'mock' | 'live';
  private activeCallsPerOrg: Map<string, number> = new Map();
  private warnedToolsPerProvider = new Set<string>();

  constructor(
    private readonly config: ConfigService,
    private readonly mockProvider: MockLlmProvider,
    private readonly openAiProvider: OpenAiLlmProvider,
    @Optional() private readonly anthropicProvider?: AnthropicLlmProvider,
    @Optional() private readonly openRouterProvider?: OpenRouterLlmProvider,
    @Optional() private readonly prisma?: PrismaService,
    @Optional() private readonly cryptoService?: CryptoService,
  ) {
    const providerSetting = (this.config.get<string>('LLM_PROVIDER', 'mock') || 'mock').toLowerCase();

    if (providerSetting === 'live' || providerSetting === 'openai') {
      this.mode = 'live';
      this.logger.log('LlmService initialized in LIVE mode (tenant-provided credentials)');
    } else {
      this.mode = 'mock';
      this.logger.log('LlmService initialized with MockLlmProvider (MOCK mode)');
    }
  }

  isProviderAvailable(provider: 'openai' | 'anthropic' | 'openrouter'): boolean {
    if (this.mode === 'mock') {
      return true;
    }
    return true;
  }

  getModelsCatalog() {
    if (this.mode === 'live') {
      return {
        mode: this.mode,
        models: [],
      };
    }
    return {
      mode: this.mode,
      models: LLM_MODELS.map((m) => ({
        id: m.id,
        label: m.label,
        provider: m.provider,
        tier: m.tier,
        available: true,
      })),
    };
  }

  getMode(): 'mock' | 'live' {
    return this.mode;
  }

  async generateReply(
    organizationId: string,
    messages: LlmMessage[],
    options?: ExtendedGenerateOptions,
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
    let targetCredentialId: string | null = null;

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
      let effectiveOptions: ExtendedGenerateOptions = { ...options };

      if (this.mode === 'mock') {
        targetProvider = this.mockProvider;
        selectedProviderName = 'mock';
      } else {
        // LIVE mode: pick credential for tenant
        let credential = options?.credential;

        if (!credential) {
          let credentialId = options?.llmCredentialId ?? options?.agent?.llmCredentialId;

          if (!credentialId && options?.agentId && this.prisma) {
            const ag = await this.prisma.agent.findFirst({
              where: { id: options.agentId, organizationId },
            });
            credentialId = ag?.llmCredentialId;
          }

          if (!credentialId) {
            throw new LlmError(
              'provider_unavailable',
              'Не подключён ключ ИИ: добавьте его в разделе «Провайдеры ИИ»',
              false,
            );
          }

          targetCredentialId = credentialId;

          if (this.prisma) {
            credential = await this.prisma.llmCredential.findFirst({
              where: { id: credentialId, organizationId },
            });
          }
        }

        if (!credential) {
          throw new LlmError(
            'provider_unavailable',
            'Не подключён ключ ИИ: добавьте его в разделе «Провайдеры ИИ»',
            false,
          );
        }

        targetCredentialId = credential.id;
        selectedProviderName = credential.provider;

        const catalogEntry = getProviderCatalogEntry(credential.provider);

        let plainApiKey = options?.apiKey;
        if (!plainApiKey && credential.encryptedKey && this.cryptoService) {
          plainApiKey = this.cryptoService.decrypt(credential.encryptedKey);
        }

        if (!plainApiKey && !options?.apiKey) {
          throw new LlmError('auth', 'Неверный API-ключ провайдера ИИ', false);
        }

        // Strip prefix from model if prefix matches credential provider
        let model = options?.model || 'gpt-4o-mini';
        if (credential.provider && model.startsWith(credential.provider + '/')) {
          model = model.slice(credential.provider.length + 1);
        } else if (credential.provider === 'openai' && model.startsWith('openai/')) {
          model = model.slice(7);
        }
        selectedModel = model;

        // Check tool support
        let tools = options?.tools;
        if (catalogEntry?.supportsTools === false) {
          if (tools && tools.length > 0) {
            if (!this.warnedToolsPerProvider.has(credential.provider)) {
              this.warnedToolsPerProvider.add(credential.provider);
              this.logger.warn(`Provider ${credential.provider} does not support tools; omitting tools`);
            }
          }
          tools = undefined;
        }

        effectiveOptions = {
          ...options,
          model,
          tools,
          apiKey: plainApiKey,
          baseUrl: credential.baseUrl || catalogEntry?.baseUrl || undefined,
          provider: credential.provider,
          extra: credential.extra as any,
        };

        if (catalogEntry?.kind === 'anthropic') {
          targetProvider = this.anthropicProvider || new AnthropicLlmProvider(this.config);
        } else {
          targetProvider = this.openAiProvider;
        }
      }

      const result = await Promise.race([
        targetProvider.generateResponse(messages, effectiveOptions, abortController.signal),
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

      // On 401/403: update credential status to invalid
      if (
        targetCredentialId &&
        this.prisma &&
        (err?.status === 401 || err?.status === 403 || err?.code === 'auth')
      ) {
        await this.prisma.llmCredential
          .update({
            where: { id: targetCredentialId },
            data: {
              status: 'invalid',
              lastError: 'Неверный ключ или нет доступа',
              lastCheckedAt: new Date(),
            },
          })
          .catch(() => {});
      }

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
