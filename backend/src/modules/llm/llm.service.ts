import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ILlmProvider, LlmMessage, LlmOptions, LlmResult } from './interfaces/llm-provider.interface';
import { MockLlmProvider } from './providers/mock-llm.provider';
import { OpenAiLlmProvider } from './providers/openai-llm.provider';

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
  private provider: ILlmProvider;
  private activeCallsPerOrg: Map<string, number> = new Map();

  constructor(
    private readonly config: ConfigService,
    private readonly mockProvider: MockLlmProvider,
    private readonly openAiProvider: OpenAiLlmProvider,
  ) {
    const providerName = this.config.get<string>('LLM_PROVIDER', 'mock').toLowerCase();

    if (providerName === 'openai') {
      const apiKey = this.config.get<string>('OPENAI_API_KEY');
      if (!apiKey) {
        throw new Error('OPENAI_API_KEY is required when LLM_PROVIDER is set to "openai"');
      }
      this.logger.log('LlmService initialized with OpenAiLlmProvider');
      this.provider = this.openAiProvider;
    } else {
      this.logger.log('LlmService initialized with MockLlmProvider');
      this.provider = this.mockProvider;
    }
  }

  async generateReply(
    organizationId: string,
    messages: LlmMessage[],
    options?: LlmOptions,
  ): Promise<LlmResult> {
    const maxConcurrency = this.config.get<number>('MAX_CONCURRENT_LLM_PER_ORG', 5);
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

      return await Promise.race([
        this.provider.generateResponse(messages, options, abortController.signal),
        abortPromise,
      ]);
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
