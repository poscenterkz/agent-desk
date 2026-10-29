import { Module } from '@nestjs/common';
import { LlmController } from './llm.controller';
import { LlmService } from './llm.service';
import { LlmCredentialsService } from './llm-credentials.service';
import { AnthropicLlmProvider } from './providers/anthropic-llm.provider';
import { MockLlmProvider } from './providers/mock-llm.provider';
import { OpenAiLlmProvider } from './providers/openai-llm.provider';
import { OpenRouterLlmProvider } from './providers/openrouter-llm.provider';
import { PrismaModule } from '../prisma/prisma.module';
import { CryptoModule } from '../crypto/crypto.module';

@Module({
  imports: [PrismaModule, CryptoModule],
  controllers: [LlmController],
  providers: [
    MockLlmProvider,
    OpenAiLlmProvider,
    AnthropicLlmProvider,
    OpenRouterLlmProvider,
    LlmCredentialsService,
    LlmService,
  ],
  exports: [
    LlmService,
    LlmCredentialsService,
    MockLlmProvider,
    OpenAiLlmProvider,
    AnthropicLlmProvider,
    OpenRouterLlmProvider,
  ],
})
export class LlmModule {}
