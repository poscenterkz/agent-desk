import { Module } from '@nestjs/common';
import { LlmController } from './llm.controller';
import { LlmService } from './llm.service';
import { AnthropicLlmProvider } from './providers/anthropic-llm.provider';
import { MockLlmProvider } from './providers/mock-llm.provider';
import { OpenAiLlmProvider } from './providers/openai-llm.provider';
import { OpenRouterLlmProvider } from './providers/openrouter-llm.provider';

@Module({
  controllers: [LlmController],
  providers: [
    MockLlmProvider,
    OpenAiLlmProvider,
    AnthropicLlmProvider,
    OpenRouterLlmProvider,
    LlmService,
  ],
  exports: [
    LlmService,
    MockLlmProvider,
    OpenAiLlmProvider,
    AnthropicLlmProvider,
    OpenRouterLlmProvider,
  ],
})
export class LlmModule {}
