import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { RedisModule } from './modules/redis/redis.module';
import { PrismaModule } from './modules/prisma/prisma.module';
import { CryptoModule } from './modules/crypto/crypto.module';
import { AuthModule } from './modules/auth/auth.module';
import { AgentsModule } from './modules/agents/agents.module';
import { WhatsAppModule } from './modules/whatsapp/whatsapp.module';
import { LlmModule } from './modules/llm/llm.module';
import { OrchestratorModule } from './modules/orchestrator/orchestrator.module';
import { DialogsModule } from './modules/dialogs/dialogs.module';
import { MockModule } from './modules/mock/mock.module';
import { FunctionsModule } from './modules/functions/functions.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { KnowledgeModule } from './modules/knowledge/knowledge.module';
import { TeamModule } from './modules/team/team.module';
import { CampaignsModule } from './modules/campaigns/campaigns.module';
import { HealthModule } from './modules/health/health.module';
import { validateEnv } from './config/env.validation';

const isProd = process.env.NODE_ENV === 'production';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env', '../.env'],
      expandVariables: true,
      validate: validateEnv,
    }),
    RedisModule,
    PrismaModule,
    CryptoModule,
    AuthModule,
    AgentsModule,
    WhatsAppModule,
    LlmModule,
    OrchestratorModule,
    DialogsModule,
    ...(isProd ? [] : [MockModule]),
    FunctionsModule,
    AnalyticsModule,
    KnowledgeModule,
    TeamModule,
    CampaignsModule,
    HealthModule,
  ],
})
export class AppModule {}
