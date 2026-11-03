import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { MonitorConfig, Snapshot } from './types';

export interface CheckState {
  fail: number; ok: number; alerting: boolean; since?: string; lastCode: string;
  lastNotifiedAt?: string; pending?: 'alert' | 'recovery'; reminder?: boolean; downMin?: number; nextAttemptAt?: string;
}
export interface MonitorState { schemaVersion: 1; checks: Record<string, CheckState>; sent: string[] }

const MAX_CHECKS = 200; const MAX_SENT = 100;
const ID = /^[a-z0-9._-]{1,64}$/; const CODE = /^[A-Z0-9_]{2,40}$/; const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
export const emptyState = (): MonitorState => ({ schemaVersion: 1, checks: {}, sent: [] });

export function validState(o: any): o is MonitorState {
  if (!o || o.schemaVersion !== 1 || typeof o.checks !== 'object' || !Array.isArray(o.sent) || o.sent.length > MAX_SENT) return false;
  if (o.sent.some((s: unknown) => typeof s !== 'string' || !ISO.test(s))) return false;
  const ids = Object.keys(o.checks); if (ids.length > MAX_CHECKS) return false;
  for (const id of ids) {
    const c = o.checks[id];
    if (!ID.test(id) || !c || !Number.isInteger(c.fail) || !Number.isInteger(c.ok) || c.fail < 0 || c.ok < 0 || typeof c.alerting !== 'boolean') return false;
    if (typeof c.lastCode !== 'string' || !CODE.test(c.lastCode)) return false;
    for (const k of ['since', 'lastNotifiedAt', 'nextAttemptAt']) if (c[k] !== undefined && !(typeof c[k] === 'string' && ISO.test(c[k]))) return false;
    if (c.pending !== undefined && c.pending !== 'alert' && c.pending !== 'recovery') return false;
  }
  return true;
}

export class StateReadError extends Error {}
export class StateWriteError extends Error {}

/**
 * Загрузка рабочего состояния.
 *  - нет файла (ENOENT) — первый старт;
 *  - любая другая ошибка чтения (EACCES, EIO, EISDIR…) — StateReadError: достоверно прочесть нельзя, уведомления слать нельзя,
 *    дедупликацию НЕ сбрасываем;
 *  - содержимое невалидно: при readOnly=false файл переименовывается (если не удалось — StateReadError), при readOnly=true
 *    (check/dry-run) НИЧЕГО не меняется на диске, возвращается пустое состояние и corrupt=true.
 */
export function loadState(dir: string, readOnly = false): { state: MonitorState; corrupt: boolean } {
  const f = path.join(dir, 'state.json');
  let text: string;
  try { text = fs.readFileSync(f, 'utf8'); } catch (e: any) {
    if (e?.code === 'ENOENT') return { state: emptyState(), corrupt: false };
    throw new StateReadError(`STATE_READ_FAILED:${e?.code ?? 'UNKNOWN'}`);
  }
  try {
    const o = JSON.parse(text);
    if (text.length <= 64 * 1024 && validState(o)) return { state: o, corrupt: false };
  } catch { /* повреждён */ }
  if (!readOnly) {
    try { fs.renameSync(f, `${f}.corrupt-${Date.now()}`); } catch { throw new StateReadError('STATE_READ_FAILED:RENAME'); }
  }
  return { state: emptyState(), corrupt: true };
}

/** Атомарная запись (tmp -> rename). Бросает при невозможности записи — вызывающий НЕ должен слать уведомления. */
export function saveState(dir: string, s: MonitorState): void {
  const f = path.join(dir, 'state.json'); const tmp = `${f}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(s), { mode: 0o600 });
  fs.renameSync(tmp, f);
}

/** Обновление счётчиков по снимку. Возвращает новое состояние (исходное не меняет). */
export function advance(prev: MonitorState, snap: Snapshot, cfg: MonitorConfig, now: Date): MonitorState {
  const s: MonitorState = JSON.parse(JSON.stringify(prev));
  const seen = new Set<string>();
  for (const c of snap.checks) {
    seen.add(c.id);
    if (c.status === 'skipped' || c.status === 'not_configured') { // проверка выключена/не наблюдается: забываем её, ничего не шлём, фиктивного recovery нет
      delete s.checks[c.id]; continue;
    }
    if (c.status === 'unknown') continue; // не подтверждает ни сбой, ни восстановление: состояние и очередь не трогаем
    const st = s.checks[c.id] ?? (s.checks[c.id] = { fail: 0, ok: 0, alerting: false, lastCode: c.code });
    if (c.status === 'fail') {
      st.ok = 0; st.fail = Math.min(st.fail + 1, 1_000_000); st.lastCode = c.code;
      if (!st.alerting && st.fail >= cfg.failThreshold) {
        st.alerting = true; st.since = now.toISOString();
        if (cfg.notifyEnabled) { st.pending = 'alert'; st.reminder = false; st.nextAttemptAt = undefined; }
      } else if (st.alerting && cfg.notifyEnabled && !st.pending && cfg.cooldownMin > 0 && st.lastNotifiedAt
        && now.getTime() - Date.parse(st.lastNotifiedAt) >= cfg.cooldownMin * 60_000) {
        st.pending = 'alert'; st.reminder = true; st.nextAttemptAt = undefined;
      }
    } else {
      st.fail = 0; st.ok = Math.min(st.ok + 1, 1_000_000);
      if (st.alerting && st.ok >= cfg.recoverThreshold) {
        const downMin = st.since ? Math.max(0, Math.round((now.getTime() - Date.parse(st.since)) / 60000)) : undefined;
        const alertWasDelivered = !!st.lastNotifiedAt && st.pending !== 'alert';
        st.alerting = false; st.since = undefined; st.reminder = false;
        if (alertWasDelivered && cfg.notifyEnabled) { st.pending = 'recovery'; st.downMin = downMin; st.nextAttemptAt = undefined; }
        else { st.pending = undefined; } // тревогу никто не получал — «восстановления» без тревоги не шлём
        st.lastNotifiedAt = alertWasDelivered ? st.lastNotifiedAt : undefined;
      }
    }
  }
  for (const id of Object.keys(s.checks)) { // сняли с наблюдения: забываем (без «восстановления»)
    if (!seen.has(id)) delete s.checks[id];
  }
  const hourAgo = now.getTime() - 3600_000;
  s.sent = s.sent.filter((t) => Date.parse(t) > hourAgo).slice(-MAX_SENT);
  return s;
}

// --- singleton: символическая ссылка monitor.lock -> «хост:PID» ----------------------------------------------
// symlink создаётся атомарно и сразу содержит владельца (нет окна «файл есть, владелец не записан»). Снятие устаревшей
// блокировки сериализует guard-каталог, владелец перечитывается ВНУТРИ guard. Неопределённость (другой хост, мусор,
// EPERM, чужой процесс с живым PID) = fail closed. Повторный захват тем же процессом невозможен (реестр в памяти).
const heldHere = new Set<string>();

function holderState(holder: string): 'dead' | 'alive' | 'unknown' {
  const m = /^([A-Za-z0-9._-]+):(\d+)$/.exec(holder);
  if (!m || m[1] !== os.hostname()) return 'unknown';
  const pid = Number(m[2]);
  if (pid === process.pid) return 'dead'; // тот же PID, но не удерживается в этом процессе (перезапуск контейнера)
  try { process.kill(pid, 0); return 'alive'; } catch (e: any) { return e?.code === 'ESRCH' ? 'dead' : 'unknown'; } // EPERM => неизвестно
}

export function acquireLock(dir: string): (() => void) | null {
  const f = path.join(dir, 'monitor.lock'); const me = `${os.hostname()}:${process.pid}`;
  if (heldHere.has(f)) return null;
  // EEXIST = блокировка занята (обычная ситуация); любая другая ошибка (EACCES, EROFS…) = состояние недоступно: бросаем, а не «занято».
  const create = (): boolean => { try { fs.symlinkSync(me, f); return true; } catch (e: any) { if (e?.code === 'EEXIST') return false; throw new StateWriteError(`STATE_LOCK_FAILED:${e?.code ?? 'UNKNOWN'}`); } };
  const ok = (): (() => void) => {
    heldHere.add(f);
    return () => { heldHere.delete(f); try { if (fs.readlinkSync(f) === me) fs.unlinkSync(f); } catch { /* ignore */ } };
  };
  if (create()) return ok();
  let holder: string;
  try { holder = fs.readlinkSync(f); } catch { return null; } // не symlink или исчезла — неопределённо
  if (holderState(holder) !== 'dead') return null;
  const guard = `${f}.guard`;
  try { fs.mkdirSync(guard); } catch {
    try { if (Date.now() - fs.statSync(guard).mtimeMs > 120_000) fs.rmdirSync(guard); } catch { /* ignore */ } // guard держится миллисекунды
    return null;
  }
  try {
    let again = ''; try { again = fs.readlinkSync(f); } catch { again = ''; }
    if (again !== holder) return null; // за это время блокировку сменили — не трогаем
    try { fs.unlinkSync(f); } catch { return null; }
    return create() ? ok() : null;
  } finally { try { fs.rmdirSync(guard); } catch { /* ignore */ } }
}
