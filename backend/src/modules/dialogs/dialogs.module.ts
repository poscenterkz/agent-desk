import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';
import { OrchestratorModule } from '../orchestrator/orchestrator.module';
import { DialogsService } from './dialogs.service';
import { DialogsController } from './dialogs.controller';

@Module({
  imports: [PrismaModule, WhatsAppModule, OrchestratorModule],
  providers: [DialogsService],
  controllers: [DialogsController],
  exports: [DialogsService],
})
export class DialogsModule {}
