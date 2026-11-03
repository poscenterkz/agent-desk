import * as fs from 'node:fs';
import { CheckResult, MonitorConfig, MonitorDb, Snapshot } from './types';
import { safeFetch } from '../../src/common/net/safe-fetch';

export type FetchFn = (url: string, init: { method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number; maxResponseBytes?: number }, opts: { allowHttp?: boolean; allowPrivate?: boolean }) => Promise<Response>;

export interface CheckDeps {
  fetch: FetchFn;
  now: () => Date;
  readFile: (p: string) => string;
  statfs: (p: string) => { bsize: number; blocks: number; bavail: number };
  devOf: (p: string) => number;
  makeDb: () => MonitorDb | undefined;
}

export const defaultDeps = (cfg: MonitorConfig): CheckDeps => ({
  fetch: safeFetch as unknown as FetchFn,
  now: () => new Date(),
  readFile: (p) => fs.readFileSync(p, 'utf8'),
  statfs: (p) => fs.statfsSync(p),
  devOf: (p) => fs.statSync(p).dev,
  makeDb: () => {
    if (!cfg.databaseUrl) return undefined;
    // Ленивая загрузка: монитору без БД Prisma не нужен.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { createPrismaMonitorDb } = require('./prisma-db');
    return createPrismaMonitorDb(cfg.databaseUrl, cfg.dbTimeoutMs);
  },
});

const r = (id: string, status: CheckResult['status'], code: string): CheckResult => ({ id, status, code });
const TLS_CODES = new Set(['CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'ERR_TLS_CERT_ALTNAME_INVALID', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'CERT_NOT_YET_VALID', 'ERR_SSL_WRONG_VERSION_NUMBER']);

/** Код ошибки сетевого запроса БЕЗ текста исключения (в тексте бывают адреса/пути с токенами). */
export function classifyNetError(e: any): string {
  const code = String(e?.code ?? e?.cause?.code ?? '');
  const name = String(e?.name ?? '');
  if (TLS_CODES.has(code)) return 'TLS_ERROR';
  if (name === 'TimeoutError' || name === 'AbortError' || code === 'ETIMEDOUT' || code === 'UND_ERR_HEADERS_TIMEOUT') return 'TIMEOUT';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'DNS_FAILED';
  if (code === 'ECONNREFUSED' || code === 'ECONNRESET' || code === 'EHOSTUNREACH') return 'UNREACHABLE';
  return 'REQUEST_FAILED';
}

async function get(cfg: MonitorConfig, deps: CheckDeps, url: string): Promise<{ res?: Response; err?: string }> {
  try {
    const res = await deps.fetch(url, { method: 'GET', headers: { accept: 'application/json', 'user-agent': 'agentdesk-monitor/1' }, timeoutMs: cfg.httpTimeoutMs, maxResponseBytes: 64 * 1024 },
      { allowHttp: cfg.allowPrivateTargets, allowPrivate: cfg.allowPrivateTargets });
    return { res };
  } catch (e) {
    return { err: classifyNetError(e) };
  }
}

export async function checkApi(cfg: MonitorConfig, deps: CheckDeps): Promise<CheckResult[]> {
  if (!cfg.apiUrl) return [r('api.health', 'not_configured', 'API_URL_NOT_SET')];
  const { res, err } = await get(cfg, deps, cfg.apiUrl);
  if (err || !res) return [r('api.health', 'fail', `API_${err}`)];
  let body: any = null;
  try { body = JSON.parse(await res.text()); } catch { body = null; }
  const hasDbRedis = body && typeof body.db === 'boolean' && typeof body.redis === 'boolean' && (body.status === 'ok' || body.status === 'degraded');
  const deps3 = (): CheckResult[] => [r('api.health', 'ok', 'OK'), r('api.db', body.db ? 'ok' : 'fail', body.db ? 'OK' : 'DB_DOWN'), r('api.redis', body.redis ? 'ok' : 'fail', body.redis ? 'OK' : 'REDIS_DOWN')];
  const consistent = hasDbRedis && ((body.status === 'ok') === (body.db && body.redis));
  // Настоящий контракт: 200 только при status=ok и db&&redis; 503 — при отказавшей зависимости (status=degraded).
  if (res.status === 200 && consistent) return deps3();
  if (res.status === 503 && consistent && body.status === 'degraded') return deps3(); // API жив, падает конкретная зависимость
  if (res.status === 200 || res.status === 503) return [r('api.health', 'fail', hasDbRedis ? 'API_INCONSISTENT' : res.status === 200 ? 'API_BAD_RESPONSE' : 'API_HTTP_503')];
  return [r('api.health', 'fail', `API_HTTP_${res.status}`)];
}

export async function checkFrontend(cfg: MonitorConfig, deps: CheckDeps): Promise<CheckResult[]> {
  if (!cfg.frontendUrl) return [r('frontend', 'not_configured', 'FRONTEND_URL_NOT_SET')];
  const { res, err } = await get(cfg, deps, cfg.frontendUrl);
  if (err || !res) return [r('frontend', 'fail', `FRONTEND_${err}`)];
  return [res.status >= 200 && res.status < 400 ? r('frontend', 'ok', 'OK') : r('frontend', 'fail', `FRONTEND_HTTP_${res.status}`)];
}

/** Диск считается только по явно заданному ПУТИ ХОСТА (read-only bind mount). df корня контейнера — не диск VPS. */
export function checkDisk(cfg: MonitorConfig, deps: CheckDeps): CheckResult[] {
  if (!cfg.diskPath) return [r('disk', 'not_configured', 'DISK_PATH_NOT_SET')];
  try {
    if (!cfg.diskAllowRootFs && deps.devOf(cfg.diskPath) === deps.devOf('/')) return [r('disk', 'not_configured', 'DISK_PATH_IS_CONTAINER_ROOT')];
    const s = deps.statfs(cfg.diskPath);
    const total = s.blocks * s.bsize; const free = s.bavail * s.bsize;
    if (!(total > 0)) return [r('disk', 'unknown', 'DISK_STAT_INVALID')];
    const pct = (free / total) * 100;
    if (pct < cfg.diskMinFreePercent) return [r('disk', 'fail', 'DISK_LOW_PERCENT')];
    if (free < cfg.diskMinFreeBytes) return [r('disk', 'fail', 'DISK_LOW_BYTES')];
    return [r('disk', 'ok', 'OK')];
  } catch {
    return [r('disk', 'unknown', 'DISK_STAT_FAILED')];
  }
}

// --- бэкапы: строгая валидация status.json по контракту этапа 25 (schemaVersion=1) --------------------
const TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
/** Допуск рассинхронизации часов: метка из будущего дальше этого значения считается недопустимой. */
export const CLOCK_SKEW_MS = 5 * 60_000;
/** Реальная календарная дата в формате контракта (не только форма строки): иначе null. */
export function parseTs(v: unknown): number | null {
  if (typeof v !== 'string' || !TS.test(v)) return null;
  const ms = Date.parse(v);
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 19) + 'Z' !== v) return null; // 2026-99-99 и 31 февраля не проходят
  return ms;
}
const tsOrNull = (v: unknown) => v === null || parseTs(v) !== null;
const KEYS: Record<string, (v: unknown) => boolean> = {
  schemaVersion: (v) => v === 1,
  status: (v) => typeof v === 'string' && /^(RUNNING|OK|LOCAL_ONLY|OFFSITE_FAILED|ROTATE_FAILED|FAILED)$/.test(v),
  errorCode: (v) => v === null || (typeof v === 'string' && /^[A-Z_]{3,32}$/.test(v)),
  offsite: (v) => v === null || (typeof v === 'string' && /^(OK|FAILED|NOT_CONFIGURED)$/.test(v)),
  lastAttemptAt: tsOrNull,
  lastLocalSuccessAt: tsOrNull,
  lastOffsiteSuccessAt: tsOrNull,
  lastRestoreVerifiedAt: tsOrNull,
  file: (v) => v === null || (typeof v === 'string' && v.length <= 120),
  checksum: (v) => v === null || (typeof v === 'string' && /^[0-9a-f]{64}$/.test(v)),
  sizeBytes: (v) => v === null || (Number.isInteger(v) && (v as number) >= 0),
};
export interface BackupStatus { status: string; errorCode: string | null; offsite: string | null; lastAttemptAt: string | null; lastLocalSuccessAt: string | null; lastOffsiteSuccessAt: string | null; lastRestoreVerifiedAt: string | null }

export function parseBackupStatus(text: string, now: Date = new Date()): BackupStatus | null {
  if (text.length > 8192) return null;
  let o: any;
  try { o = JSON.parse(text); } catch { return null; }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const keys = Object.keys(o);
  if (keys.length !== Object.keys(KEYS).length) return null; // неизвестные/отсутствующие ключи = нарушение контракта
  for (const k of keys) if (!(k in KEYS) || !KEYS[k](o[k])) return null;
  for (const k of ['lastAttemptAt', 'lastLocalSuccessAt', 'lastOffsiteSuccessAt', 'lastRestoreVerifiedAt']) {
    const ms = parseTs(o[k]);
    if (ms !== null && ms > now.getTime() + CLOCK_SKEW_MS) return null; // «будущее» дальше допуска — недостоверно
  }
  return o as BackupStatus;
}
const ageMs = (iso: string | null, now: Date) => { const ms = parseTs(iso); return ms === null ? Infinity : now.getTime() - ms; };

export function checkBackup(cfg: MonitorConfig, deps: CheckDeps): CheckResult[] {
  if (!cfg.backupStatusFile) return [r('backup.local', 'not_configured', 'BACKUP_STATUS_PATH_NOT_SET'), r('backup.offsite', 'not_configured', 'BACKUP_STATUS_PATH_NOT_SET')];
  let text: string;
  try { text = deps.readFile(cfg.backupStatusFile); } catch {
    return [r('backup.local', 'fail', 'BACKUP_STATUS_MISSING'), r('backup.offsite', 'fail', 'BACKUP_STATUS_MISSING')];
  }
  const s = parseBackupStatus(text, deps.now());
  if (!s) return [r('backup.local', 'fail', 'BACKUP_STATUS_INVALID'), r('backup.offsite', 'fail', 'BACKUP_STATUS_INVALID')];
  const now = deps.now(); const maxAge = cfg.backupMaxAgeHours * 3600_000;
  let local: CheckResult; let off: CheckResult;

  if (s.status === 'RUNNING' && ageMs(s.lastAttemptAt, now) > cfg.backupRunningStaleMin * 60_000) {
    local = r('backup.local', 'fail', 'BACKUP_RUNNING_STALE');
  } else if (s.status === 'FAILED' || s.status === 'ROTATE_FAILED') {
    local = r('backup.local', 'fail', s.status === 'ROTATE_FAILED' ? 'BACKUP_ROTATE_FAILED' : s.errorCode === 'TIMEOUT' ? 'BACKUP_TIMEOUT' : 'BACKUP_FAILED');
  } else if (!s.lastLocalSuccessAt) {
    local = r('backup.local', 'fail', 'BACKUP_NEVER_SUCCEEDED');
  } else if (ageMs(s.lastLocalSuccessAt, now) > maxAge) {
    local = r('backup.local', 'fail', 'BACKUP_LOCAL_STALE');
  } else {
    local = r('backup.local', 'ok', 'OK');
  }

  // Внешний бэкап: NOT_CONFIGURED — НЕ здоровье; без offsite-успеха и свежести он не «ok».
  if (s.offsite === 'NOT_CONFIGURED' || (s.status === 'LOCAL_ONLY' && !s.lastOffsiteSuccessAt)) {
    off = r('backup.offsite', 'not_configured', 'OFFSITE_NOT_CONFIGURED');
  } else if (s.status === 'OFFSITE_FAILED' || s.offsite === 'FAILED') {
    off = r('backup.offsite', 'fail', 'OFFSITE_FAILED');
  } else if (!s.lastOffsiteSuccessAt) {
    off = r('backup.offsite', 'fail', 'OFFSITE_NEVER_SUCCEEDED');
  } else if (ageMs(s.lastOffsiteSuccessAt, now) > maxAge) {
    off = r('backup.offsite', 'fail', 'OFFSITE_STALE');
  } else {
    off = r('backup.offsite', 'ok', 'OK');
  }
  // Проверка восстановления — только информация (без уведомлений): 'unknown' не меняет состояние тревог.
  const restoreAge = ageMs(s.lastRestoreVerifiedAt, now);
  const restore = r('backup.restore', 'unknown', !s.lastRestoreVerifiedAt ? 'RESTORE_NEVER_VERIFIED' : restoreAge > cfg.restoreMaxAgeDays * 86400_000 ? 'RESTORE_STALE' : 'RESTORE_RECENT');
  return [local, off, restore];
}

// --- WhatsApp: только явно ожидаемые агенты --------------------------------------------------------
async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: NodeJS.Timeout | undefined;
  try { return await Promise.race([p, new Promise<T>((_, rej) => { t = setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'DB_TIMEOUT' })), ms); })]); }
  finally { if (t) clearTimeout(t); }
}

export async function checkWhatsApp(cfg: MonitorConfig, db: MonitorDb | undefined): Promise<CheckResult[]> {
  if (!cfg.expectedAgentIds.length) return [r('whatsapp', 'not_configured', 'WA_EXPECTED_AGENTS_NOT_SET')];
  if (!db) return [r('whatsapp', 'not_configured', 'DB_URL_NOT_SET')];
  let rows;
  try { rows = await withTimeout(db.whatsappConnections(cfg.expectedAgentIds), cfg.dbTimeoutMs); } catch (e: any) {
    return [r('whatsapp', 'unknown', e?.code === 'DB_TIMEOUT' ? 'DB_TIMEOUT' : 'DB_UNAVAILABLE')];
  }
  const out: CheckResult[] = [];
  for (const id of cfg.expectedAgentIds) {
    const cid = `whatsapp.${id.toLowerCase()}`;
    const mine = rows.filter((x) => x.agentId.toLowerCase() === id.toLowerCase());
    if (!mine.length) { out.push(r(cid, 'fail', 'WA_CONNECTION_MISSING')); continue; }
    if (!mine.some((x) => x.agentActive)) { out.push(r(cid, 'skipped', 'WA_AGENT_INACTIVE')); continue; }
    const real = mine.filter((x) => x.providerType !== 'MOCK');
    if (!real.length) { out.push(r(cid, 'skipped', 'WA_TEST_PROVIDER')); continue; }
    if (real.some((x) => x.status === 'CONNECTED')) out.push(r(cid, 'ok', 'OK'));
    else if (real.some((x) => x.status === 'BLOCKED')) out.push(r(cid, 'fail', 'WA_BLOCKED'));
    else if (real.some((x) => x.status === 'QR_READY')) out.push(r(cid, 'fail', 'WA_NEEDS_QR'));
    else out.push(r(cid, 'fail', 'WA_DISCONNECTED'));
  }
  return out;
}

// --- ИИ: агрегат за окно, без текстов ------------------------------------------------------------
export async function checkLlm(cfg: MonitorConfig, deps: CheckDeps, db: MonitorDb | undefined): Promise<CheckResult[]> {
  if (!db) return [r('llm.failures', 'not_configured', 'DB_URL_NOT_SET')];
  try {
    const since = new Date(deps.now().getTime() - cfg.llmWindowMin * 60_000);
    const w = await withTimeout(db.llmWindow(since), cfg.dbTimeoutMs);
    const { dialogsWithFinalFailure: f, successfulReplies: ok } = w;
    // Если число ответов обрезано верхней границей, доля сбоев завышена (знаменатель занижен): подтвердить её нельзя.
    if (w.repliesTruncated) return [r('llm.failures', 'unknown', 'LLM_WINDOW_TRUNCATED')];
    const ratio = f / Math.max(1, f + ok); // при обрезанных сбоях это нижняя граница доли — срабатывание достоверно
    return [f >= cfg.llmMinFailedDialogs && ratio >= cfg.llmMinFailureRatio ? r('llm.failures', 'fail', 'LLM_FAILURES_HIGH') : r('llm.failures', 'ok', 'OK')];
  } catch (e: any) {
    return [r('llm.failures', 'unknown', e?.code === 'DB_TIMEOUT' ? 'DB_TIMEOUT' : 'DB_UNAVAILABLE')];
  }
}

export async function runChecks(cfg: MonitorConfig, deps: CheckDeps): Promise<Snapshot> {
  const checks: CheckResult[] = [];
  checks.push(...(await checkApi(cfg, deps)), ...(await checkFrontend(cfg, deps)));
  if (cfg.profile === 'full') {
    checks.push(...checkDisk(cfg, deps), ...checkBackup(cfg, deps));
    const db = deps.makeDb();
    try { checks.push(...(await checkWhatsApp(cfg, db)), ...(await checkLlm(cfg, deps, db))); } finally { await db?.close().catch(() => undefined); }
  }
  let overall: Snapshot['overall'] = 'ok';
  if (checks.some((c) => c.status === 'fail')) overall = 'degraded';
  else if (checks.some((c) => c.status === 'not_configured' || c.status === 'unknown')) overall = 'not_configured';
  return { timestamp: deps.now().toISOString(), overall, checks };
}
