import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from '../prisma/prisma.module';
import { LlmModule } from '../llm/llm.module';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';
import { BufferService } from './buffer.service';
import { PreSendValidatorService } from './pre-send-validator.service';
import { SplittingService } from './splitting.service';
import { OrchestratorService } from './orchestrator.service';
import { OrchestratorQueueService } from './orchestrator-queue.service';

@Module({
  imports: [ConfigModule, PrismaModule, LlmModule, WhatsAppModule],
  providers: [
    BufferService,
    PreSendValidatorService,
    SplittingService,
    OrchestratorQueueService,
    OrchestratorService,
  ],
  exports: [
    OrchestratorService,
    BufferService,
    PreSendValidatorService,
    SplittingService,
    OrchestratorQueueService,
  ],
})
export class OrchestratorModule {}
