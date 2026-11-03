import { MonitorDb, WhatsAppRow } from './types';

/**
 * Доступ к БД через Prisma-клиент приложения БЕЗ Nest. Рекомендуется отдельная роль PostgreSQL только на SELECT
 * (MONITOR_DATABASE_URL). Запросы фиксированные, параметризованные, ограничены statement_timeout и LIMIT;
 * схема не меняется, индексы не добавляются.
 */
export function createPrismaMonitorDb(url: string, timeoutMs: number): MonitorDb {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient({ datasources: { db: { url } }, log: [] });
  const stmt = Math.max(500, Math.min(timeoutMs, 30000));
  const q = async <T>(run: (tx: any) => Promise<T>): Promise<T> =>
    prisma.$transaction(async (tx: any) => { await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = ${Math.floor(stmt)}`); return run(tx); });
  return {
    async whatsappConnections(agentIds: string[]): Promise<WhatsAppRow[]> {
      const rows = await q((tx) => tx.$queryRaw`
        SELECT c."agentId"::text AS "agentId", a."isActive" AS "agentActive", c."providerType"::text AS "providerType", c."status"::text AS "status"
        FROM whatsapp_connections c JOIN agents a ON a.id = c."agentId"
        WHERE c."agentId"::text = ANY(${agentIds}) LIMIT 200`);
      return rows as WhatsAppRow[];
    },
    async llmWindow(since: Date) {
      // Семантика: LIMIT внутри подзапроса ограничивает ЧИСЛО возвращаемых/считаемых строк, но НЕ гарантирует, что БД не
      // читает больше (без индексов по lastErrorAt/createdAt возможен просмотр таблицы); защита по времени — statement_timeout.
      // Берём cap+1, чтобы отличить «ровно cap» от «обрезано»; обрезанные значения помечаются и не выдаются за точные.
      const CAP_F = 10000; const CAP_R = 100000;
      const [failed] = (await q((tx) => tx.$queryRaw`SELECT count(*)::int AS n FROM (SELECT 1 FROM dialogs WHERE "lastErrorAt" >= ${since} LIMIT ${CAP_F + 1}) t`)) as any[];
      // Подтверждённый успех = SENT (PENDING и FAILED не считаются).
      const [okRep] = (await q((tx) => tx.$queryRaw`SELECT count(*)::int AS n FROM (SELECT 1 FROM messages WHERE "createdAt" >= ${since} AND direction = 'OUTBOUND' AND "senderType" = 'AGENT' AND status = 'SENT' LIMIT ${CAP_R + 1}) t`)) as any[];
      const f = Number(failed?.n ?? 0); const s = Number(okRep?.n ?? 0);
      return { dialogsWithFinalFailure: Math.min(f, CAP_F), successfulReplies: Math.min(s, CAP_R), failedTruncated: f > CAP_F, repliesTruncated: s > CAP_R };
    },
    async close() { await prisma.$disconnect(); },
  };
}
