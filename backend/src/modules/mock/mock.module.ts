import { Module } from '@nestjs/common';
import { OrchestratorModule } from '../orchestrator/orchestrator.module';
import { PrismaModule } from '../prisma/prisma.module';
import { MockController } from './mock.controller';

@Module({
  imports: [OrchestratorModule, PrismaModule],
  controllers: [MockController],
})
export class MockModule {}

