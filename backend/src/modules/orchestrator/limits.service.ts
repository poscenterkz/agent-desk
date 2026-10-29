import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { localDayStart } from '../../common/utils/day-start';

@Injectable()
export class LimitsService {
  constructor(private readonly prisma: PrismaService) {}

  async checkBeforeReply(
    agent: any,
    dialogId: string,
  ): Promise<{ allowed: true } | { allowed: false; scope: 'agent' | 'client' }> {
    const limitsConfig = (agent.limitsConfig as any) || {};
    const dailyTokens = Number(limitsConfig.dailyTokens ?? 0);
    const clientDailyTokens = Number(limitsConfig.clientDailyTokens ?? 0);

    // If both limits are 0 (no limits), immediately allow
    if (dailyTokens <= 0 && clientDailyTokens <= 0) {
      return { allowed: true };
    }

    const tz = agent.timezone || 'Europe/Moscow';
    const dayStart = localDayStart(tz);

    // 1. Check agent dailyTokens
    if (dailyTokens > 0) {
      const agentUsage = await this.prisma.message.aggregate({
        where: {
          dialog: { agentId: agent.id },
          createdAt: { gte: dayStart },
        },
        _sum: { tokensUsed: true },
      });
      const agentTokensToday = agentUsage._sum.tokensUsed ?? 0;
      if (agentTokensToday >= dailyTokens) {
        return { allowed: false, scope: 'agent' };
      }
    }

    // 2. Check client dailyTokens
    if (clientDailyTokens > 0) {
      const clientUsage = await this.prisma.message.aggregate({
        where: {
          dialogId,
          createdAt: { gte: dayStart },
        },
        _sum: { tokensUsed: true },
      });
      const clientTokensToday = clientUsage._sum.tokensUsed ?? 0;
      if (clientTokensToday >= clientDailyTokens) {
        return { allowed: false, scope: 'client' };
      }
    }

    return { allowed: true };
  }
}
