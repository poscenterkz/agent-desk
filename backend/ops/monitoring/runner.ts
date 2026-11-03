import * as fs from 'node:fs';
import { CheckDeps, defaultDeps, runChecks } from './checks';
import { buildBatch, dueEntries } from './notify';
import { acquireLock, advance, loadState, saveState, StateReadError, StateWriteError } from './state';
import { sendTelegram, SendResult } from './telegram';
import { MonitorConfig, Snapshot } from './types';

export interface RunOptions { dryRun?: boolean; deps?: CheckDeps; send?: (text: string) => Promise<SendResult> }
export type NotifyStatus = 'DRY_RUN' | 'OFF' | 'NOT_CONFIGURED' | 'NOTHING_TO_SEND' | 'SENT' | 'RATE_CAPPED' | 'FAILED'
  | 'STATE_WRITE_FAILED' | 'STATE_READ_FAILED' | 'LOCKED';
export interface RunResult {
  snapshot: Snapshot;
  /** Приоритет (сверху вниз): 5 состояние недоступно | 75 уже идёт проход | 4 доставка не удалась | 1 деградация | 3 not_configured
   *  (проверки ИЛИ не настроена доставка в Telegram) | 0 всё хорошо. Подробности — в notify/notifyCode и snapshot. */
  exitCode: number;
  notify: NotifyStatus;
  notifyCode?: string;
  deliveryConfigured: boolean;
  wouldSend?: string;
  queued?: number;
  stateCorrupt?: boolean;
}

export function exitFor(overall: Snapshot['overall'], notify: NotifyStatus, deliveryConfigured: boolean): number {
  if (notify === 'STATE_WRITE_FAILED' || notify === 'STATE_READ_FAILED') return 5;
  if (notify === 'LOCKED') return 75;
  if (notify === 'FAILED') return 4;
  if (overall === 'degraded') return 1;
  if (overall === 'not_configured' || !deliveryConfigured) return 3; // бот не настроен — это не здоровая эксплуатация
  return 0;
}

/**
 * Один проход. Режим dry-run (и MONITOR_NOTIFY!=on) ТОЛЬКО читает состояние: без mkdir, rename, записи и блокировки.
 * В рабочем режиме сначала сохраняется состояние «пытаемся отправить», потом идёт отправка: если состояние нельзя
 * прочитать/записать, уведомления не отправляются.
 */
export async function runOnce(cfg: MonitorConfig, opts: RunOptions = {}): Promise<RunResult> {
  const deps = opts.deps ?? defaultDeps(cfg);
  const now = () => deps.now();
  const configured = !!(cfg.telegramToken && cfg.telegramChatId);
  const persist = cfg.notifyEnabled && !opts.dryRun;
  const fin = async (snapshot: Snapshot, notify: NotifyStatus, extra: Partial<RunResult> = {}): Promise<RunResult> =>
    ({ snapshot, notify, deliveryConfigured: configured, exitCode: exitFor(snapshot.overall, notify, configured), ...extra });

  if (!persist) {
    const snapshot = await runChecks(cfg, deps);
    let prev; let corrupt = false;
    try { ({ state: prev, corrupt } = loadState(cfg.stateDir, true)); } catch { prev = undefined; }
    if (!prev) return fin(snapshot, 'DRY_RUN', { notifyCode: 'STATE_UNREADABLE', stateCorrupt: undefined });
    const due = dueEntries(advance(prev, snapshot, { ...cfg, notifyEnabled: true }, now()), now());
    const batch = due.length ? buildBatch(cfg.instanceLabel, due) : undefined;
    return fin(snapshot, opts.dryRun || !cfg.notifyEnabled ? 'DRY_RUN' : 'OFF',
      { wouldSend: batch?.text, queued: batch?.queued, stateCorrupt: corrupt, notifyCode: configured ? undefined : 'TELEGRAM_NOT_CONFIGURED' });
  }

  try { fs.mkdirSync(cfg.stateDir, { recursive: true, mode: 0o700 }); } catch {
    return fin(await runChecks(cfg, deps), 'STATE_WRITE_FAILED', { notifyCode: 'STATE_DIR_ERROR' });
  }
  let release: (() => void) | null;
  try { release = acquireLock(cfg.stateDir); } catch (e) {
    return fin(await runChecks(cfg, deps), 'STATE_WRITE_FAILED', { notifyCode: e instanceof StateWriteError ? e.message : 'STATE_LOCK_FAILED' });
  }
  if (!release) return fin(await runChecks(cfg, deps), 'LOCKED', { notifyCode: 'LOCKED' });
  try {
    const snapshot = await runChecks(cfg, deps);
    let prev; let corrupt: boolean;
    try { ({ state: prev, corrupt } = loadState(cfg.stateDir, false)); } catch (e) {
      return fin(snapshot, 'STATE_READ_FAILED', { notifyCode: e instanceof StateReadError ? e.message : 'STATE_READ_FAILED' });
    }
    if (!configured) return fin(snapshot, 'NOT_CONFIGURED', { notifyCode: 'TELEGRAM_NOT_CONFIGURED', stateCorrupt: corrupt });

    const state = advance(prev, snapshot, cfg, now());
    const save = (): boolean => { try { saveState(cfg.stateDir, state); return true; } catch { return false; } };
    const due = dueEntries(state, now());
    if (!due.length) return save() ? fin(snapshot, 'NOTHING_TO_SEND', { stateCorrupt: corrupt }) : fin(snapshot, 'STATE_WRITE_FAILED');
    if (state.sent.length >= cfg.maxMessagesPerHour) {
      return save() ? fin(snapshot, 'RATE_CAPPED', { stateCorrupt: corrupt, queued: due.length }) : fin(snapshot, 'STATE_WRITE_FAILED');
    }
    const batch = buildBatch(cfg.instanceLabel, due);
    const retryAt = new Date(now().getTime() + cfg.retryBackoffMin * 60_000).toISOString();
    for (const id of batch.included) state.checks[id].nextAttemptAt = retryAt; // откладываем ТОЛЬКО то, что пытаемся отправить
    if (!save()) return fin(snapshot, 'STATE_WRITE_FAILED', { notifyCode: 'STATE_WRITE_FAILED' }); // до отправки: не шлём

    const send = opts.send ?? ((t: string) => sendTelegram(cfg.telegramToken, cfg.telegramChatId, t));
    const res = await send(batch.text);
    if (res.ok) {
      for (const id of batch.included) { // подтверждаем только отправленные; остальные остаются в очереди
        const st = state.checks[id];
        if (st.pending === 'alert') st.lastNotifiedAt = now().toISOString(); else st.lastNotifiedAt = undefined;
        st.pending = undefined; st.nextAttemptAt = undefined; st.reminder = false;
      }
      state.sent.push(now().toISOString());
      // Сообщение УЖЕ отправлено, но запись не удалась: повтор отложен на retryBackoff (nextAttemptAt сохранён заранее).
      if (!save()) return fin(snapshot, 'STATE_WRITE_FAILED', { notifyCode: 'STATE_WRITE_FAILED_AFTER_SEND', queued: batch.queued });
      return fin(snapshot, 'SENT', { queued: batch.queued, stateCorrupt: corrupt });
    }
    if (res.code === 'RATE_LIMITED' && res.retryAfterSec) {
      const at = new Date(now().getTime() + res.retryAfterSec * 1000).toISOString();
      for (const id of batch.included) state.checks[id].nextAttemptAt = at;
      save();
    }
    return fin(snapshot, 'FAILED', { notifyCode: `TELEGRAM_${res.code}`, queued: due.length });
  } finally { release(); }
}

export async function sendTest(cfg: MonitorConfig, send?: (t: string) => Promise<SendResult>): Promise<{ ok: boolean; code: string }> {
  if (!cfg.telegramToken || !cfg.telegramChatId) return { ok: false, code: 'NOT_CONFIGURED' };
  const res = await (send ?? ((t) => sendTelegram(cfg.telegramToken, cfg.telegramChatId, t)))(`Agent Desk (${cfg.instanceLabel}): тестовое сообщение мониторинга`);
  return res.ok ? { ok: true, code: 'SENT' } : { ok: false, code: res.code };
}
