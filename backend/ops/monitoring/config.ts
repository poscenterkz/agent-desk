import * as fs from 'node:fs';
import { MonitorConfig } from './types';

export class ConfigError extends Error {
  constructor(public readonly problems: string[]) {
    super(`CONFIG_INVALID: ${problems.join('; ')}`);
  }
}

type Env = Record<string, string | undefined>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function int(env: Env, name: string, def: number, min: number, max: number, problems: string[]): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return def;
  if (!/^\d+$/.test(raw) || Number(raw) < min || Number(raw) > max) {
    problems.push(`${name} must be an integer in ${min}..${max}`);
    return def;
  }
  return Number(raw);
}
function num(env: Env, name: string, def: number, min: number, max: number, problems: string[]): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return def;
  const v = Number(raw);
  if (!Number.isFinite(v) || v < min || v > max) {
    problems.push(`${name} must be a number in ${min}..${max}`);
    return def;
  }
  return v;
}
function url(env: Env, name: string, allowHttp: boolean, problems: string[]): string | undefined {
  const raw = env[name];
  if (!raw) return undefined;
  try {
    const u = new URL(raw);
    if (u.username || u.password) throw new Error('credentials');
    if (u.protocol !== 'https:' && !(allowHttp && u.protocol === 'http:')) throw new Error('scheme');
    return u.toString();
  } catch {
    problems.push(`${name} must be an https:// URL without credentials${allowHttp ? ' (http allowed for private targets)' : ''}`);
    return undefined;
  }
}

/** Секрет — только из env или файла (MONITOR_TELEGRAM_BOT_TOKEN_FILE); значение никогда не логируется. */
function secret(env: Env, name: string, problems: string[]): string | undefined {
  const file = env[`${name}_FILE`];
  if (file) {
    try {
      const v = fs.readFileSync(file, 'utf8').trim();
      return v || undefined;
    } catch {
      problems.push(`${name}_FILE is not readable`);
      return undefined;
    }
  }
  return env[name]?.trim() || undefined;
}

export function loadConfig(env: Env = process.env, opts: { profile?: string } = {}): MonitorConfig {
  const problems: string[] = [];
  const profile = (opts.profile ?? env.MONITOR_PROFILE ?? 'full') as 'full' | 'external';
  if (profile !== 'full' && profile !== 'external') problems.push('profile must be full|external');
  const allowPrivate = env.MONITOR_ALLOW_PRIVATE_TARGETS === 'true';
  const label = env.MONITOR_INSTANCE_LABEL ?? 'agentdesk';
  if (!/^[A-Za-z0-9._ -]{1,40}$/.test(label)) problems.push('MONITOR_INSTANCE_LABEL must be 1..40 safe characters');

  const agentIds = Array.from(new Set((env.MONITOR_WHATSAPP_EXPECTED_AGENT_IDS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)));
  if (agentIds.length > 50) problems.push('MONITOR_WHATSAPP_EXPECTED_AGENT_IDS: at most 50 ids');
  if (agentIds.some((i) => !UUID.test(i))) problems.push('MONITOR_WHATSAPP_EXPECTED_AGENT_IDS must be agent UUIDs (no phone numbers)');

  const token = secret(env, 'MONITOR_TELEGRAM_BOT_TOKEN', problems);
  if (token && !/^\d{5,15}:[A-Za-z0-9_-]{30,60}$/.test(token)) problems.push('MONITOR_TELEGRAM_BOT_TOKEN has an invalid format');
  const chat = env.MONITOR_TELEGRAM_CHAT_ID?.trim() || undefined;
  if (chat && !/^(-?\d{1,20}|@[A-Za-z0-9_]{5,32})$/.test(chat)) problems.push('MONITOR_TELEGRAM_CHAT_ID has an invalid format');

  const stateDir = env.MONITOR_STATE_DIR ?? '/state';
  if (!stateDir.startsWith('/')) problems.push('MONITOR_STATE_DIR must be an absolute path');

  const cfg: MonitorConfig = {
    profile,
    instanceLabel: label,
    apiUrl: url(env, 'MONITOR_API_URL', allowPrivate, problems),
    frontendUrl: url(env, 'MONITOR_FRONTEND_URL', allowPrivate, problems),
    allowPrivateTargets: allowPrivate,
    httpTimeoutMs: int(env, 'MONITOR_HTTP_TIMEOUT_MS', 8000, 1000, 60000, problems),
    diskPath: env.MONITOR_DISK_PATH || undefined,
    diskMinFreePercent: num(env, 'MONITOR_DISK_MIN_FREE_PERCENT', 10, 1, 90, problems),
    diskMinFreeBytes: int(env, 'MONITOR_DISK_MIN_FREE_MB', 2048, 1, 10485760, problems) * 1024 * 1024,
    diskAllowRootFs: env.MONITOR_DISK_ALLOW_CONTAINER_ROOT === 'true',
    backupStatusFile: env.MONITOR_BACKUP_STATUS_FILE || undefined,
    backupMaxAgeHours: int(env, 'MONITOR_BACKUP_MAX_AGE_HOURS', 50, 1, 24 * 60, problems),
    backupRunningStaleMin: int(env, 'MONITOR_BACKUP_RUNNING_STALE_MIN', 180, 10, 24 * 60, problems),
    restoreMaxAgeDays: int(env, 'MONITOR_RESTORE_MAX_AGE_DAYS', 35, 1, 3650, problems),
    expectedAgentIds: agentIds,
    databaseUrl: env.MONITOR_DATABASE_URL || undefined,
    dbTimeoutMs: int(env, 'MONITOR_DB_TIMEOUT_MS', 4000, 500, 60000, problems),
    llmWindowMin: int(env, 'MONITOR_LLM_WINDOW_MIN', 30, 5, 1440, problems),
    llmMinFailedDialogs: int(env, 'MONITOR_LLM_MIN_FAILED_DIALOGS', 3, 1, 10000, problems),
    llmMinFailureRatio: num(env, 'MONITOR_LLM_MIN_FAILURE_RATIO', 0.5, 0.01, 1, problems),
    failThreshold: int(env, 'MONITOR_FAIL_THRESHOLD', 3, 1, 20, problems),
    recoverThreshold: int(env, 'MONITOR_RECOVER_THRESHOLD', 2, 1, 20, problems),
    cooldownMin: int(env, 'MONITOR_COOLDOWN_MIN', 360, 0, 10080, problems),
    retryBackoffMin: int(env, 'MONITOR_RETRY_BACKOFF_MIN', 5, 1, 120, problems),
    maxMessagesPerHour: int(env, 'MONITOR_MAX_MESSAGES_PER_HOUR', 6, 1, 60, problems),
    intervalSec: int(env, 'MONITOR_INTERVAL_SEC', 60, 30, 3600, problems),
    stateDir,
    notifyEnabled: env.MONITOR_NOTIFY === 'on',
    telegramToken: token,
    telegramChatId: chat,
  };
  if (cfg.cooldownMin !== 0 && cfg.cooldownMin < 5) problems.push('MONITOR_COOLDOWN_MIN must be 0 (no repeats) or >= 5');
  if (problems.length) throw new ConfigError(problems);
  return cfg;
}
