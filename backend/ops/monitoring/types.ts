/**
 * Мониторинг Agent Desk: общие типы. Модуль НЕ использует Nest-приложение и не требует работающего API:
 * это отдельный процесс (CLI), который сам опрашивает сигналы и сам шлёт уведомления.
 */
export type CheckStatus = 'ok' | 'fail' | 'not_configured' | 'unknown' | 'skipped';

export interface CheckResult {
  id: string; // [a-z0-9._-]{1,64}
  status: CheckStatus;
  code: string; // короткий код причины, [A-Z0-9_]{2,40}; никаких секретов и текстов диалогов
}

export interface Snapshot {
  timestamp: string; // ISO UTC
  overall: 'ok' | 'degraded' | 'not_configured';
  checks: CheckResult[];
}

export interface WhatsAppRow {
  agentId: string;
  agentActive: boolean;
  providerType: string;
  status: string; // DISCONNECTED | QR_READY | CONNECTED | BLOCKED
}

/** Узкий доступ к БД для монитора (только агрегаты и статусы; ни текстов, ни телефонов, ни ключей). */
export interface MonitorDb {
  whatsappConnections(agentIds: string[]): Promise<WhatsAppRow[]>;
  /** dialogsWithFinalFailure — число диалогов, чьё ПОСЛЕДНЕЕ окончательное падение (Dialog.lastErrorAt) попало в окно;
   *  successfulReplies — число подтверждённо отправленных (SENT) ответов агента в окне. Счётчики ограничены сверху (…Truncated=true — значение обрезано). Это НЕ частота неуспешных LLM-вызовов. */
  llmWindow(since: Date): Promise<{ dialogsWithFinalFailure: number; successfulReplies: number; failedTruncated?: boolean; repliesTruncated?: boolean }>;
  close(): Promise<void>;
}

export interface MonitorConfig {
  profile: 'full' | 'external';
  instanceLabel: string;
  apiUrl?: string;
  frontendUrl?: string;
  allowPrivateTargets: boolean;
  httpTimeoutMs: number;
  diskPath?: string;
  diskMinFreePercent: number;
  diskMinFreeBytes: number;
  diskAllowRootFs: boolean;
  backupStatusFile?: string;
  backupMaxAgeHours: number;
  backupRunningStaleMin: number;
  restoreMaxAgeDays: number;
  expectedAgentIds: string[];
  databaseUrl?: string;
  dbTimeoutMs: number;
  llmWindowMin: number;
  llmMinFailedDialogs: number;
  llmMinFailureRatio: number;
  failThreshold: number;
  recoverThreshold: number;
  cooldownMin: number;
  retryBackoffMin: number;
  maxMessagesPerHour: number;
  intervalSec: number;
  stateDir: string;
  notifyEnabled: boolean;
  telegramToken?: string;
  telegramChatId?: string;
}
