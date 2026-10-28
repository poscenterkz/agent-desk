import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { LlmService } from './llm.service';
import { MockLlmProvider } from './providers/mock-llm.provider';
import { OpenAiLlmProvider } from './providers/openai-llm.provider';

@Module({
  imports: [ConfigModule],
  providers: [MockLlmProvider, OpenAiLlmProvider, LlmService],
  exports: [LlmService],
})
export class LlmModule {}
