import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  AnalyticsService,
  validateAnalyticsQuery,
  getDaysRange,
  getNextDayStr,
  parseTzBoundary,
  convertBigIntToNumber,
} from '../src/modules/analytics/analytics.service';
import { PrismaService } from '../src/modules/prisma/prisma.service';

describe('AnalyticsService & Pure Logic Test Suite', () => {
  describe('1. Query Validation (400 / 404)', () => {
    it('should throw BadRequestException (400) when from > to', () => {
      expect(() =>
        validateAnalyticsQuery({
          from: '2026-10-28',
          to: '2026-10-20',
          tz: 'Europe/Moscow',
        }),
      ).toThrow(BadRequestException);
    });

    it('should throw BadRequestException (400) when date range > 92 days', () => {
      expect(() =>
        validateAnalyticsQuery({
          from: '2026-01-01',
          to: '2026-05-01', // 121 days
          tz: 'Europe/Moscow',
        }),
      ).toThrow('Диапазон дат не может превышать 92 дней');
    });

    it('should throw BadRequestException (400) when timezone is invalid or unknown', () => {
      expect(() =>
        validateAnalyticsQuery({
          from: '2026-10-01',
          to: '2026-10-05',
          tz: 'Invalid/NonExistent_Zone',
        }),
      ).toThrow('Неизвестный часовой пояс (tz)');
    });

    it('should throw BadRequestException (400) on invalid date formats', () => {
      expect(() =>
        validateAnalyticsQuery({
          from: '28-10-2026',
          to: '2026-10-30',
        }),
      ).toThrow(BadRequestException);

      expect(() =>
        validateAnalyticsQuery({
          from: '2026-10-01',
          to: 'not-a-date',
        }),
      ).toThrow(BadRequestException);
    });

    it('should throw BadRequestException (400) on non-existent calendar dates (e.g. 2026-02-31, 2026-13-01)', () => {
      // February 31st does not exist
      expect(() =>
        validateAnalyticsQuery({
          from: '2026-02-31',
          to: '2026-03-10',
        }),
      ).toThrow(BadRequestException);

      // Month 13 does not exist
      expect(() =>
        validateAnalyticsQuery({
          from: '2026-10-01',
          to: '2026-13-01',
        }),
      ).toThrow(BadRequestException);

      // April 31st does not exist (April has 30 days)
      expect(() =>
        validateAnalyticsQuery({
          from: '2026-04-31',
          to: '2026-05-10',
        }),
      ).toThrow(BadRequestException);

      // 2025 is not a leap year (Feb 29 does not exist)
      expect(() =>
        validateAnalyticsQuery({
          from: '2025-02-29',
          to: '2025-03-05',
        }),
      ).toThrow(BadRequestException);
    });

    it('should throw NotFoundException (404) if agentId does not belong to organization', async () => {
      const prismaMock = {
        agent: {
          findFirst: jest.fn().mockResolvedValue(null),
        },
      } as unknown as PrismaService;

      const service = new AnalyticsService(prismaMock);

      await expect(
        service.getSummary('org-123', {
          from: '2026-10-01',
          to: '2026-10-05',
          agentId: 'a0000000-0000-0000-0000-000000000001',
          tz: 'Europe/Moscow',
        }),
      ).rejects.toThrow(NotFoundException);

      expect(prismaMock.agent.findFirst).toHaveBeenCalledWith({
        where: { id: 'a0000000-0000-0000-0000-000000000001', organizationId: 'org-123' },
      });
    });
  });

  describe('2. Timezone Date Boundaries (Intl & UTC Conversion)', () => {
    it('should correctly convert Europe/Moscow calendar day boundaries to UTC', () => {
      // Europe/Moscow is UTC+3 in 2026 (no daylight saving time)
      // 2026-10-28 00:00:00 MSK = 2026-10-27 21:00:00.000 UTC
      const startUtc = parseTzBoundary('2026-10-28', 'Europe/Moscow');
      expect(startUtc.toISOString()).toBe('2026-10-27T21:00:00.000Z');

      const nextDay = getNextDayStr('2026-10-28');
      expect(nextDay).toBe('2026-10-29');

      // 2026-10-29 00:00:00 MSK = 2026-10-28 21:00:00.000 UTC
      const endUtc = parseTzBoundary(nextDay, 'Europe/Moscow');
      expect(endUtc.toISOString()).toBe('2026-10-28T21:00:00.000Z');

      // A message sent at 2026-10-27T21:30:00Z is 00:30 on 2026-10-28 in Moscow:
      const messageDate = new Date('2026-10-27T21:30:00.000Z');
      expect(messageDate.getTime()).toBeGreaterThanOrEqual(startUtc.getTime());
      expect(messageDate.getTime()).toBeLessThan(endUtc.getTime());
    });

    it('should calculate next day string across month and year boundaries', () => {
      expect(getNextDayStr('2026-01-31')).toBe('2026-02-01');
      expect(getNextDayStr('2026-12-31')).toBe('2027-01-01');
      expect(getNextDayStr('2026-02-28')).toBe('2026-03-01');
    });
  });

  describe('3. BigInt & Type Coercion', () => {
    it('should coerce BigInt, string, null, and undefined into standard numbers safely', () => {
      expect(convertBigIntToNumber(100n)).toBe(100);
      expect(convertBigIntToNumber('42')).toBe(42);
      expect(convertBigIntToNumber(0n)).toBe(0);
      expect(convertBigIntToNumber(null)).toBe(0);
      expect(convertBigIntToNumber(undefined)).toBe(0);
      expect(convertBigIntToNumber('not_a_num')).toBe(0);
    });
  });

  describe('4. Daily Array Gap Filling (Every Single Day with Zeros)', () => {
    it('should generate all days in range in ascending order and fill empty days with zeros', () => {
      const days = getDaysRange('2026-10-01', '2026-10-05');
      expect(days).toEqual([
        '2026-10-01',
        '2026-10-02',
        '2026-10-03',
        '2026-10-04',
        '2026-10-05',
      ]);
    });
  });

  describe('5. Organization Isolation & Aggregation Integration', () => {
    it('should isolate queries by organizationId and assemble response matching contract', async () => {
      const orgId = 'org-tenant-1';

      const prismaMock = {
        agent: {
          findFirst: jest.fn().mockResolvedValue({ id: 'agent-1', organizationId: orgId }),
        },
        $queryRaw: jest.fn().mockImplementation((queryParts: any) => {
          const sql = Array.isArray(queryParts) ? queryParts.join(' ') : String(queryParts);

          // 1. Messages daily
          if (sql.includes('COUNT(CASE WHEN m.direction = \'INBOUND\'')) {
            return Promise.resolve([
              {
                day: '2026-10-02',
                inbound: 5n,
                ai: 4n,
                operator: 1n,
                failed: 0n,
                tokens: 450n,
              },
            ]);
          }

          // 2. Current snapshot of paused dialogs (checked before daily dialogs)
          if (sql.includes('"isPaused" = true') || sql.includes('"pauseReason"')) {
            return Promise.resolve([
              { pauseReason: 'OPERATOR_INTERVENTION', cnt: 2n },
              { pauseReason: 'FUNCTION', cnt: 1n },
            ]);
          }

          // 3. Dialogs daily
          if (sql.includes('COUNT(d.id)::bigint AS cnt')) {
            return Promise.resolve([
              {
                day: '2026-10-01',
                cnt: 3n,
              },
            ]);
          }

          // 4. Active dialogs
          if (sql.includes('COUNT(DISTINCT m."dialogId")::bigint AS active')) {
            return Promise.resolve([
              {
                active: 2n,
                with_operator: 1n,
              },
            ]);
          }

          // 5. Function calls daily
          if (sql.includes('COUNT(fc.id)::bigint AS total')) {
            return Promise.resolve([
              {
                day: '2026-10-02',
                total: 2n,
                failed: 0n,
              },
            ]);
          }

          // 6. Agents in organization
          if (sql.includes('FROM agents a')) {
            return Promise.resolve([
              { id: 'agent-1', name: 'Бот Поддержки' },
              { id: 'agent-2', name: 'Бот Продаж' },
            ]);
          }

          // 7. Message stats by agent
          if (sql.includes('GROUP BY d."agentId"') && sql.includes('messages_ai')) {
            return Promise.resolve([
              { agentId: 'agent-1', dialogs_active: 2n, messages_ai: 4n, tokens: 450n },
            ]);
          }

          // 8. Function stats by agent
          if (sql.includes('GROUP BY d."agentId"') && sql.includes('calls')) {
            return Promise.resolve([
              { agentId: 'agent-1', calls: 2n, failed: 0n },
            ]);
          }

          // 9. Functions summary
          if (sql.includes('GROUP BY fc.name')) {
            return Promise.resolve([
              {
                name: 'save_user_data',
                calls: 2n,
                ok: 2n,
                errors: 0n,
                invalid_args: 0n,
                avg_duration_ms: 250n,
              },
            ]);
          }

          return Promise.resolve([]);
        }),
      } as unknown as PrismaService;

      const service = new AnalyticsService(prismaMock);

      const result = await service.getSummary(orgId, {
        from: '2026-10-01',
        to: '2026-10-03',
        tz: 'Europe/Moscow',
      });

      // Verify contract structure
      expect(result.range).toEqual({
        from: '2026-10-01',
        to: '2026-10-03',
        tz: 'Europe/Moscow',
      });

      // Totals
      expect(result.totals).toEqual({
        dialogsNew: 3,
        dialogsActive: 2,
        dialogsWithOperator: 1,
        messagesInbound: 5,
        messagesAi: 4,
        messagesOperator: 1,
        messagesFailed: 0,
        tokens: 450,
        functionCalls: 2,
        functionCallsFailed: 0,
        pausedNow: {
          OPERATOR_INTERVENTION: 2,
          MANUAL_OPERATOR: 0,
          STOP_PHRASE: 0,
          FUNCTION: 1,
        },
      });

      // Daily array has all 3 days in ascending order, with zero-filling
      expect(result.daily.length).toBe(3);
      expect(result.daily[0]).toEqual({
        date: '2026-10-01',
        dialogsNew: 3,
        messagesInbound: 0,
        messagesAi: 0,
        messagesOperator: 0,
        tokens: 0,
        functionCalls: 0,
      });
      expect(result.daily[1]).toEqual({
        date: '2026-10-02',
        dialogsNew: 0,
        messagesInbound: 5,
        messagesAi: 4,
        messagesOperator: 1,
        tokens: 450,
        functionCalls: 2,
      });
      expect(result.daily[2]).toEqual({
        date: '2026-10-03',
        dialogsNew: 0,
        messagesInbound: 0,
        messagesAi: 0,
        messagesOperator: 0,
        tokens: 0,
        functionCalls: 0,
      });

      // byAgent has both agents sorted by tokens desc
      expect(result.byAgent.length).toBe(2);
      expect(result.byAgent[0]).toEqual({
        agentId: 'agent-1',
        agentName: 'Бот Поддержки',
        dialogsActive: 2,
        messagesAi: 4,
        tokens: 450,
        functionCalls: 2,
        functionCallsFailed: 0,
      });
      expect(result.byAgent[1]).toEqual({
        agentId: 'agent-2',
        agentName: 'Бот Продаж',
        dialogsActive: 0,
        messagesAi: 0,
        tokens: 0,
        functionCalls: 0,
        functionCallsFailed: 0,
      });

      // functions summary
      expect(result.functions.length).toBe(1);
      expect(result.functions[0]).toEqual({
        name: 'save_user_data',
        calls: 2,
        ok: 2,
        errors: 0,
        invalidArgs: 0,
        avgDurationMs: 250,
      });
    });
  });
});
