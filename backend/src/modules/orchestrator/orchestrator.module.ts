import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from '../prisma/prisma.module';
import { LlmModule } from '../llm/llm.module';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';
import { KnowledgeModule } from '../knowledge/knowledge.module';
import { BufferService } from './buffer.service';
import { PreSendValidatorService } from './pre-send-validator.service';
import { SplittingService } from './splitting.service';
import { LimitsService } from './limits.service';
import { OrchestratorService } from './orchestrator.service';
import { OrchestratorQueueService } from './orchestrator-queue.service';

@Module({
  imports: [ConfigModule, PrismaModule, LlmModule, WhatsAppModule, KnowledgeModule],
  providers: [
    BufferService,
    PreSendValidatorService,
    SplittingService,
    LimitsService,
    OrchestratorQueueService,
    OrchestratorService,
  ],
  exports: [
    OrchestratorService,
    BufferService,
    PreSendValidatorService,
    SplittingService,
    LimitsService,
    OrchestratorQueueService,
  ],
})
export class OrchestratorModule {}
