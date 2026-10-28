import { Injectable, BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AnalyticsSummaryQueryDto } from './dto/analytics-summary.dto';

export function isValidDateStr(str: string): boolean {
  const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
  if (!str || !dateRegex.test(str)) return false;
  const [y, m, d] = str.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (y < 100) {
    date.setUTCFullYear(y);
  }
  return (
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === m - 1 &&
    date.getUTCDate() === d
  );
}

export function getDaysRange(fromStr: string, toStr: string): string[] {
  const [y1, m1, d1] = fromStr.split('-').map(Number);
  const [y2, m2, d2] = toStr.split('-').map(Number);

  const cur = new Date(Date.UTC(y1, m1 - 1, d1));
  const end = new Date(Date.UTC(y2, m2 - 1, d2));

  if (cur.getTime() > end.getTime()) {
    throw new BadRequestException('Дата начала "from" не может быть позже даты окончания "to"');
  }

  const days: string[] = [];
  while (cur <= end) {
    const y = cur.getUTCFullYear();
    const m = String(cur.getUTCMonth() + 1).padStart(2, '0');
    const d = String(cur.getUTCDate()).padStart(2, '0');
    days.push(`${y}-${m}-${d}`);
    cur.setUTCDate(cur.getUTCDate() + 1);
  }

  return days;
}

export function getNextDayStr(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  const ny = next.getUTCFullYear();
  const nm = String(next.getUTCMonth() + 1).padStart(2, '0');
  const nd = String(next.getUTCDate()).padStart(2, '0');
  return `${ny}-${nm}-${nd}`;
}

/**
 * Converts a YYYY-MM-DD 00:00:00 timestamp in given IANA timezone to UTC Date
 */
export function parseTzBoundary(dateStr: string, tz: string): Date {
  const [year, month, day] = dateStr.split('-').map(Number);
  let utcDate = new Date(Date.UTC(year, month - 1, day, 0, 0, 0));

  function getTzParts(d: Date) {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      hour12: false,
    });
    const parts = formatter.formatToParts(d);
    const get = (type: string) => parseInt(parts.find((p) => p.type === type)?.value || '0', 10);
    return {
      year: get('year'),
      month: get('month'),
      day: get('day'),
      hour: get('hour') === 24 ? 0 : get('hour'),
      minute: get('minute'),
      second: get('second'),
    };
  }

  for (let i = 0; i < 3; i++) {
    const p = getTzParts(utcDate);
    const targetUtc = Date.UTC(year, month - 1, day, 0, 0, 0);
    const currentTzUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const diff = targetUtc - currentTzUtc;
    if (diff === 0) break;
    utcDate = new Date(utcDate.getTime() + diff);
  }

  return utcDate;
}

export function convertBigIntToNumber(val: any): number {
  if (val === null || val === undefined) return 0;
  if (typeof val === 'bigint') return Number(val);
  const num = Number(val);
  return isNaN(num) ? 0 : num;
}

export function validateAnalyticsQuery(query: { from: string; to: string; tz?: string; agentId?: string }): {
  from: string;
  to: string;
  tz: string;
  agentId?: string;
  days: string[];
} {
  if (!query.from || !isValidDateStr(query.from)) {
    throw new BadRequestException('Неверный формат или несуществующая дата "from", ожидается YYYY-MM-DD');
  }
  if (!query.to || !isValidDateStr(query.to)) {
    throw new BadRequestException('Неверный формат или несуществующая дата "to", ожидается YYYY-MM-DD');
  }

  const tz = query.tz?.trim() || 'Europe/Moscow';
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
  } catch {
    throw new BadRequestException(`Неизвестный часовой пояс (tz): "${tz}"`);
  }

  if (query.from > query.to) {
    throw new BadRequestException('Дата начала "from" не может быть позже даты окончания "to"');
  }

  const days = getDaysRange(query.from, query.to);
  if (days.length > 92) {
    throw new BadRequestException('Диапазон дат не может превышать 92 дней');
  }

  return { from: query.from, to: query.to, tz, agentId: query.agentId, days };
}

@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  async getSummary(organizationId: string, query: AnalyticsSummaryQueryDto) {
    const { from, to, tz, agentId, days } = validateAnalyticsQuery(query);

    if (agentId) {
      const agent = await this.prisma.agent.findFirst({
        where: { id: agentId, organizationId },
      });
      if (!agent) {
        throw new NotFoundException(`Агент с ID ${agentId} не найден в данной организации`);
      }
    }

    const startUtc = parseTzBoundary(from, tz);
    const nextDayAfterTo = getNextDayStr(to);
    const endUtc = parseTzBoundary(nextDayAfterTo, tz);

    const safeAgentId = agentId || null;

    // Run parallel SQL queries
    const [
      messagesDailyRows,
      dialogsDailyRows,
      activeDialogsRows,
      functionCallsDailyRows,
      pausedNowRows,
      orgAgents,
      agentMessageStatsRows,
      agentFunctionStatsRows,
      functionsSummaryRows,
    ] = await Promise.all([
      // 1. Messages aggregated by day in tz
      this.prisma.$queryRaw<any[]>`
        SELECT
          to_char(date_trunc('day', (m."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${tz}), 'YYYY-MM-DD') AS day,
          COUNT(CASE WHEN m.direction = 'INBOUND' THEN 1 END)::bigint AS inbound,
          COUNT(CASE WHEN m."senderType" = 'AGENT' AND m.status = 'SENT' THEN 1 END)::bigint AS ai,
          COUNT(CASE WHEN m."senderType" = 'OPERATOR' AND m.status = 'SENT' THEN 1 END)::bigint AS operator,
          COUNT(CASE WHEN m.status = 'FAILED' AND m."senderType" IN ('AGENT', 'OPERATOR') THEN 1 END)::bigint AS failed,
          COALESCE(SUM(m."tokensUsed"), 0)::bigint AS tokens
        FROM messages m
        JOIN dialogs d ON m."dialogId" = d.id
        WHERE d."organizationId" = ${organizationId}::uuid
          AND (${safeAgentId}::uuid IS NULL OR d."agentId" = ${safeAgentId}::uuid)
          AND m."createdAt" >= ${startUtc}
          AND m."createdAt" < ${endUtc}
        GROUP BY 1
        ORDER BY 1;
      `,

      // 2. Dialogs created by day in tz
      this.prisma.$queryRaw<any[]>`
        SELECT
          to_char(date_trunc('day', (d."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${tz}), 'YYYY-MM-DD') AS day,
          COUNT(d.id)::bigint AS cnt
        FROM dialogs d
        WHERE d."organizationId" = ${organizationId}::uuid
          AND (${safeAgentId}::uuid IS NULL OR d."agentId" = ${safeAgentId}::uuid)
          AND d."createdAt" >= ${startUtc}
          AND d."createdAt" < ${endUtc}
        GROUP BY 1
        ORDER BY 1;
      `,

      // 3. Distinct active and with_operator dialogs in period
      this.prisma.$queryRaw<any[]>`
        SELECT
          COUNT(DISTINCT m."dialogId")::bigint AS active,
          COUNT(DISTINCT CASE WHEN m."senderType" = 'OPERATOR' THEN m."dialogId" END)::bigint AS with_operator
        FROM messages m
        JOIN dialogs d ON m."dialogId" = d.id
        WHERE d."organizationId" = ${organizationId}::uuid
          AND (${safeAgentId}::uuid IS NULL OR d."agentId" = ${safeAgentId}::uuid)
          AND m."createdAt" >= ${startUtc}
          AND m."createdAt" < ${endUtc};
      `,

      // 4. Function calls aggregated by day in tz
      this.prisma.$queryRaw<any[]>`
        SELECT
          to_char(date_trunc('day', (fc."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${tz}), 'YYYY-MM-DD') AS day,
          COUNT(fc.id)::bigint AS total,
          COUNT(CASE WHEN fc.status IN ('ERROR', 'INVALID_ARGS') THEN 1 END)::bigint AS failed
        FROM function_calls fc
        JOIN dialogs d ON fc."dialogId" = d.id
        WHERE d."organizationId" = ${organizationId}::uuid
          AND (${safeAgentId}::uuid IS NULL OR d."agentId" = ${safeAgentId}::uuid)
          AND fc."createdAt" >= ${startUtc}
          AND fc."createdAt" < ${endUtc}
        GROUP BY 1
        ORDER BY 1;
      `,

      // 5. Current snapshot of paused dialogs
      this.prisma.$queryRaw<any[]>`
        SELECT
          d."pauseReason",
          COUNT(d.id)::bigint AS cnt
        FROM dialogs d
        WHERE d."organizationId" = ${organizationId}::uuid
          AND (${safeAgentId}::uuid IS NULL OR d."agentId" = ${safeAgentId}::uuid)
          AND d."isPaused" = true
        GROUP BY d."pauseReason";
      `,

      // 6. Agents in organization (or single if safeAgentId)
      this.prisma.$queryRaw<any[]>`
        SELECT a.id, a.name
        FROM agents a
        WHERE a."organizationId" = ${organizationId}::uuid
          AND (${safeAgentId}::uuid IS NULL OR a.id = ${safeAgentId}::uuid)
        ORDER BY a.name ASC;
      `,

      // 7. Message stats grouped by agent
      this.prisma.$queryRaw<any[]>`
        SELECT
          d."agentId",
          COUNT(DISTINCT m."dialogId")::bigint AS dialogs_active,
          COUNT(CASE WHEN m."senderType" = 'AGENT' AND m.status = 'SENT' THEN 1 END)::bigint AS messages_ai,
          COALESCE(SUM(m."tokensUsed"), 0)::bigint AS tokens
        FROM messages m
        JOIN dialogs d ON m."dialogId" = d.id
        WHERE d."organizationId" = ${organizationId}::uuid
          AND (${safeAgentId}::uuid IS NULL OR d."agentId" = ${safeAgentId}::uuid)
          AND m."createdAt" >= ${startUtc}
          AND m."createdAt" < ${endUtc}
        GROUP BY d."agentId";
      `,

      // 8. Function call stats grouped by agent
      this.prisma.$queryRaw<any[]>`
        SELECT
          d."agentId",
          COUNT(fc.id)::bigint AS calls,
          COUNT(CASE WHEN fc.status IN ('ERROR', 'INVALID_ARGS') THEN 1 END)::bigint AS failed
        FROM function_calls fc
        JOIN dialogs d ON fc."dialogId" = d.id
        WHERE d."organizationId" = ${organizationId}::uuid
          AND (${safeAgentId}::uuid IS NULL OR d."agentId" = ${safeAgentId}::uuid)
          AND fc."createdAt" >= ${startUtc}
          AND fc."createdAt" < ${endUtc}
        GROUP BY d."agentId";
      `,

      // 9. Functions summary grouped by FunctionCall.name
      this.prisma.$queryRaw<any[]>`
        SELECT
          fc.name,
          COUNT(fc.id)::bigint AS calls,
          COUNT(CASE WHEN fc.status = 'OK' THEN 1 END)::bigint AS ok,
          COUNT(CASE WHEN fc.status = 'ERROR' THEN 1 END)::bigint AS errors,
          COUNT(CASE WHEN fc.status = 'INVALID_ARGS' THEN 1 END)::bigint AS invalid_args,
          COALESCE(ROUND(AVG(fc."durationMs")), 0)::bigint AS avg_duration_ms
        FROM function_calls fc
        JOIN dialogs d ON fc."dialogId" = d.id
        WHERE d."organizationId" = ${organizationId}::uuid
          AND (${safeAgentId}::uuid IS NULL OR d."agentId" = ${safeAgentId}::uuid)
          AND fc."createdAt" >= ${startUtc}
          AND fc."createdAt" < ${endUtc}
        GROUP BY fc.name
        ORDER BY calls DESC;
      `,
    ]);

    // Build Maps for fast day lookups
    const msgDayMap = new Map<string, any>();
    for (const r of messagesDailyRows) {
      msgDayMap.set(r.day, r);
    }

    const dlgDayMap = new Map<string, any>();
    for (const r of dialogsDailyRows) {
      dlgDayMap.set(r.day, r);
    }

    const fnDayMap = new Map<string, any>();
    for (const r of functionCallsDailyRows) {
      fnDayMap.set(r.day, r);
    }

    // Accumulate daily array and running totals
    let totalDialogsNew = 0;
    let totalMessagesInbound = 0;
    let totalMessagesAi = 0;
    let totalMessagesOperator = 0;
    let totalMessagesFailed = 0;
    let totalTokens = 0;
    let totalFunctionCalls = 0;
    let totalFunctionCallsFailed = 0;

    const daily = days.map((dateStr) => {
      const dRow = dlgDayMap.get(dateStr);
      const mRow = msgDayMap.get(dateStr);
      const fRow = fnDayMap.get(dateStr);

      const dialogsNew = convertBigIntToNumber(dRow?.cnt);
      const messagesInbound = convertBigIntToNumber(mRow?.inbound);
      const messagesAi = convertBigIntToNumber(mRow?.ai);
      const messagesOperator = convertBigIntToNumber(mRow?.operator);
      const messagesFailed = convertBigIntToNumber(mRow?.failed);
      const tokens = convertBigIntToNumber(mRow?.tokens);
      const functionCalls = convertBigIntToNumber(fRow?.total);
      const functionCallsFailed = convertBigIntToNumber(fRow?.failed);

      totalDialogsNew += dialogsNew;
      totalMessagesInbound += messagesInbound;
      totalMessagesAi += messagesAi;
      totalMessagesOperator += messagesOperator;
      totalMessagesFailed += messagesFailed;
      totalTokens += tokens;
      totalFunctionCalls += functionCalls;
      totalFunctionCallsFailed += functionCallsFailed;

      return {
        date: dateStr,
        dialogsNew,
        messagesInbound,
        messagesAi,
        messagesOperator,
        tokens,
        functionCalls,
      };
    });

    // Totals
    const activeRow = activeDialogsRows[0] || {};
    const dialogsActive = convertBigIntToNumber(activeRow.active);
    const dialogsWithOperator = convertBigIntToNumber(activeRow.with_operator);

    const pausedNow = {
      OPERATOR_INTERVENTION: 0,
      MANUAL_OPERATOR: 0,
      STOP_PHRASE: 0,
      FUNCTION: 0,
    };
    for (const r of pausedNowRows) {
      if (r.pauseReason && r.pauseReason in pausedNow) {
        pausedNow[r.pauseReason as keyof typeof pausedNow] = convertBigIntToNumber(r.cnt);
      }
    }

    const totals = {
      dialogsNew: totalDialogsNew,
      dialogsActive,
      dialogsWithOperator,
      messagesInbound: totalMessagesInbound,
      messagesAi: totalMessagesAi,
      messagesOperator: totalMessagesOperator,
      messagesFailed: totalMessagesFailed,
      tokens: totalTokens,
      functionCalls: totalFunctionCalls,
      functionCallsFailed: totalFunctionCallsFailed,
      pausedNow,
    };

    // byAgent array
    const agentMsgMap = new Map<string, any>();
    for (const r of agentMessageStatsRows) {
      agentMsgMap.set(r.agentId, r);
    }

    const agentFnMap = new Map<string, any>();
    for (const r of agentFunctionStatsRows) {
      agentFnMap.set(r.agentId, r);
    }

    const byAgent = orgAgents.map((ag) => {
      const mStat = agentMsgMap.get(ag.id);
      const fStat = agentFnMap.get(ag.id);
      return {
        agentId: ag.id,
        agentName: ag.name,
        dialogsActive: convertBigIntToNumber(mStat?.dialogs_active),
        messagesAi: convertBigIntToNumber(mStat?.messages_ai),
        tokens: convertBigIntToNumber(mStat?.tokens),
        functionCalls: convertBigIntToNumber(fStat?.calls),
        functionCallsFailed: convertBigIntToNumber(fStat?.failed),
      };
    });
    byAgent.sort((a, b) => b.tokens - a.tokens);

    // functions array
    const functions = functionsSummaryRows.map((r) => ({
      name: r.name,
      calls: convertBigIntToNumber(r.calls),
      ok: convertBigIntToNumber(r.ok),
      errors: convertBigIntToNumber(r.errors),
      invalidArgs: convertBigIntToNumber(r.invalid_args),
      avgDurationMs: convertBigIntToNumber(r.avg_duration_ms),
    }));

    return {
      range: { from, to, tz },
      totals,
      daily,
      byAgent,
      functions,
    };
  }
}
