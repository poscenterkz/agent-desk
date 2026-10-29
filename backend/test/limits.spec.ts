import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { localDayStart } from '../src/common/utils/day-start';
import { LimitsConfigDto } from '../src/modules/agents/dto/create-agent.dto';
import { LimitsService } from '../src/modules/orchestrator/limits.service';
import { PrismaService } from '../src/modules/prisma/prisma.service';

describe('Stage 8 — Limits Spec', () => {
  describe('1. localDayStart helper', () => {
    it('should compute local midnight correctly for Europe/Moscow', () => {
      // 2026-10-29 03:00:00 UTC = 06:00:00 MSK (UTC+3)
      // Local midnight is 2026-10-29 00:00:00 MSK = 2026-10-28 21:00:00.000 UTC
      const now = new Date('2026-10-29T03:00:00.000Z');
      const start = localDayStart('Europe/Moscow', now);
      expect(start.toISOString()).toBe('2026-10-28T21:00:00.000Z');
    });

    it('should compute local midnight correctly for Asia/Vladivostok', () => {
      // 2026-10-29 03:00:00 UTC = 13:00:00 VLAT (UTC+10)
      // Local midnight is 2026-10-29 00:00:00 VLAT = 2026-10-28 14:00:00.000 UTC
      const now = new Date('2026-10-29T03:00:00.000Z');
      const start = localDayStart('Asia/Vladivostok', now);
      expect(start.toISOString()).toBe('2026-10-28T14:00:00.000Z');
    });

    it('should fallback to Europe/Moscow for unknown timezone', () => {
      const now = new Date('2026-10-29T03:00:00.000Z');
      const start = localDayStart('Unknown/Bad_Zone', now);
      expect(start.toISOString()).toBe('2026-10-28T21:00:00.000Z');
    });
  });

  describe('2. LimitsConfigDto validation', () => {
    it('should pass with valid defaults and values', async () => {
      const dto = plainToInstance(LimitsConfigDto, {
        dailyTokens: 50000,
        clientDailyTokens: 2000,
        limitMessage: 'Лимит токенов исчерпан на сегодня.',
      });
      const errors = await validate(dto);
      expect(errors.length).toBe(0);
    });

    it('should fail if dailyTokens is negative or exceeds 100,000,000', async () => {
      const dtoNegative = plainToInstance(LimitsConfigDto, { dailyTokens: -1 });
      const errNegative = await validate(dtoNegative);
      expect(errNegative.length).toBeGreaterThan(0);

      const dtoOver = plainToInstance(LimitsConfigDto, { dailyTokens: 100000001 });
      const errOver = await validate(dtoOver);
      expect(errOver.length).toBeGreaterThan(0);
    });

    it('should fail if clientDailyTokens is negative or exceeds 10,000,000', async () => {
      const dtoNegative = plainToInstance(LimitsConfigDto, { clientDailyTokens: -10 });
      const errNegative = await validate(dtoNegative);
      expect(errNegative.length).toBeGreaterThan(0);

      const dtoOver = plainToInstance(LimitsConfigDto, { clientDailyTokens: 10000001 });
      const errOver = await validate(dtoOver);
      expect(errOver.length).toBeGreaterThan(0);
    });

    it('should fail if limitMessage exceeds 500 characters', async () => {
      const dto = plainToInstance(LimitsConfigDto, {
        limitMessage: 'a'.repeat(501),
      });
      const errors = await validate(dto);
      expect(errors.length).toBeGreaterThan(0);
    });
  });

  describe('3. LimitsService.checkBeforeReply', () => {
    let limitsService: LimitsService;
    let prismaMock: any;

    beforeEach(() => {
      prismaMock = {
        message: {
          aggregate: jest.fn(),
        },
      };
      limitsService = new LimitsService(prismaMock as unknown as PrismaService);
    });

    it('should allow reply when both limits are 0 (no limits)', async () => {
      const agent = {
        id: 'agent-1',
        timezone: 'Europe/Moscow',
        limitsConfig: { dailyTokens: 0, clientDailyTokens: 0 },
      };

      const res = await limitsService.checkBeforeReply(agent, 'dialog-1');
      expect(res).toEqual({ allowed: true });
      expect(prismaMock.message.aggregate).not.toHaveBeenCalled();
    });

    it('should block when agent dailyTokens limit is reached', async () => {
      const agent = {
        id: 'agent-1',
        timezone: 'Europe/Moscow',
        limitsConfig: { dailyTokens: 1000, clientDailyTokens: 0 },
      };

      prismaMock.message.aggregate.mockResolvedValueOnce({
        _sum: { tokensUsed: 1050 },
      });

      const res = await limitsService.checkBeforeReply(agent, 'dialog-1');
      expect(res).toEqual({ allowed: false, scope: 'agent' });
    });

    it('should block when clientDailyTokens limit is reached (and agent limit is ok)', async () => {
      const agent = {
        id: 'agent-1',
        timezone: 'Europe/Moscow',
        limitsConfig: { dailyTokens: 10000, clientDailyTokens: 500 },
      };

      // Agent usage is under limit
      prismaMock.message.aggregate.mockResolvedValueOnce({
        _sum: { tokensUsed: 2000 },
      });
      // Client usage is at limit
      prismaMock.message.aggregate.mockResolvedValueOnce({
        _sum: { tokensUsed: 500 },
      });

      const res = await limitsService.checkBeforeReply(agent, 'dialog-1');
      expect(res).toEqual({ allowed: false, scope: 'client' });
    });

    it('should allow reply when both usages are under limits (soft limit)', async () => {
      const agent = {
        id: 'agent-1',
        timezone: 'Europe/Moscow',
        limitsConfig: { dailyTokens: 1000, clientDailyTokens: 500 },
      };

      prismaMock.message.aggregate.mockResolvedValueOnce({
        _sum: { tokensUsed: 999 },
      });
      prismaMock.message.aggregate.mockResolvedValueOnce({
        _sum: { tokensUsed: 499 },
      });

      const res = await limitsService.checkBeforeReply(agent, 'dialog-1');
      expect(res).toEqual({ allowed: true });
    });
  });
});
