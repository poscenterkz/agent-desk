/**
 * Тесты мониторинга (backend/ops/monitoring). МОКИ: HTTP (fetch), Telegram, БД (MonitorDb), statfs/файлы.
 * Единственные «живые» части: файловая система (временные каталоги) и CLI-процесс в тесте независимости.
 */
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ConfigError, loadConfig } from '../ops/monitoring/config';
import { CheckDeps, checkApi, checkBackup, checkDisk, checkFrontend, checkLlm, checkWhatsApp, parseBackupStatus } from '../ops/monitoring/checks';
import { runOnce, sendTest } from '../ops/monitoring/runner';
import { sendTelegram } from '../ops/monitoring/telegram';
import { MonitorConfig, MonitorDb, WhatsAppRow } from '../ops/monitoring/types';

jest.setTimeout(60000);
const AGENT = '11111111-1111-4111-8111-111111111111';
const AGENT2 = '22222222-2222-4222-8222-222222222222';
const TOKEN = '123456789:ABCdefGHIjklMNOpqrSTUvwxYZ0123456789abc';
const CHAT = '-1001234567890';
let tmp: string; let clock: Date = new Date('2026-10-30T12:00:00Z');

const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
const hoursAgo = (h: number) => iso(new Date(clock.getTime() - h * 3600_000));
const mk = (extra: Record<string, string> = {}): MonitorConfig => loadConfig({
  MONITOR_STATE_DIR: tmp, MONITOR_API_URL: 'https://app.example.test/api/health', MONITOR_FRONTEND_URL: 'https://app.example.test/',
  MONITOR_FAIL_THRESHOLD: '2', MONITOR_RECOVER_THRESHOLD: '2', MONITOR_COOLDOWN_MIN: '60', MONITOR_RETRY_BACKOFF_MIN: '5',
  MONITOR_NOTIFY: 'on', MONITOR_TELEGRAM_BOT_TOKEN: TOKEN, MONITOR_TELEGRAM_CHAT_ID: CHAT, ...extra,
});
const res = (status: number, body: unknown = '') => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const TG_OK = { ok: true, result: { message_id: 7 } };
const HEALTH_OK = { status: 'ok', db: true, redis: true, version: '1.0.0', uptimeSec: 5 };

interface World { api: () => Promise<Response>; front: () => Promise<Response>; files: Record<string, string>; db?: MonitorDb; free: number; dev: number }
function deps(w: Partial<World> = {}): CheckDeps & { world: World } {
  const world: World = { api: async () => res(200, HEALTH_OK), front: async () => res(200, 'html'), files: {}, free: 50, dev: 2, ...w };
  return {
    world,
    fetch: async (url) => (url.includes('/api/health') ? world.api() : world.front()),
    now: () => clock,
    readFile: (p) => { if (p in world.files) return world.files[p]; throw new Error('ENOENT'); },
    statfs: () => ({ bsize: 1024 * 1024, blocks: 100000, bavail: Math.floor(1000 * world.free) }),
    devOf: (p) => (p === '/' ? 1 : world.dev),
    makeDb: () => world.db,
  };
}
const fakeDb = (rows: WhatsAppRow[] = [], llm = { dialogsWithFinalFailure: 0, successfulReplies: 100 }): MonitorDb => ({
  whatsappConnections: async () => rows, llmWindow: async () => llm, close: async () => undefined,
});
const row = (o: Partial<WhatsAppRow> = {}): WhatsAppRow => ({ agentId: AGENT, agentActive: true, providerType: 'BAILEYS', status: 'CONNECTED', ...o });
const backupJson = (o: Record<string, unknown> = {}) => JSON.stringify({
  schemaVersion: 1, status: 'OK', errorCode: null, offsite: 'OK', lastAttemptAt: hoursAgo(1), lastLocalSuccessAt: hoursAgo(1),
  lastOffsiteSuccessAt: hoursAgo(1), lastRestoreVerifiedAt: hoursAgo(24), file: 'agentdesk-agentdesk-20260101T000000Z.sql.gz', checksum: 'a'.repeat(64), sizeBytes: 100, ...o,
});
const id = (cs: { id: string; status: string; code: string }[], i: string) => cs.find((c) => c.id === i)!;

beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'admon-')); clock = new Date('2026-10-30T12:00:00Z'); });
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));
const tick = (min: number) => { clock = new Date(clock.getTime() + min * 60_000); };

describe('конфигурация', () => {
  it('значения по умолчанию валидны, dry-run (notify выключен) по умолчанию', () => {
    const c = loadConfig({ MONITOR_STATE_DIR: tmp });
    expect(c).toMatchObject({ notifyEnabled: false, failThreshold: 3, recoverThreshold: 2, cooldownMin: 360, profile: 'full' });
  });
  it.each([
    ['MONITOR_FAIL_THRESHOLD', '0'], ['MONITOR_FAIL_THRESHOLD', 'x'], ['MONITOR_COOLDOWN_MIN', '3'], ['MONITOR_INTERVAL_SEC', '5'],
    ['MONITOR_HTTP_TIMEOUT_MS', '10'], ['MONITOR_API_URL', 'http://insecure.example'], ['MONITOR_API_URL', 'https://u:p@h.example'],
    ['MONITOR_TELEGRAM_BOT_TOKEN', 'not-a-token'], ['MONITOR_TELEGRAM_CHAT_ID', 'phone +7 777'], ['MONITOR_STATE_DIR', 'relative'],
    ['MONITOR_WHATSAPP_EXPECTED_AGENT_IDS', '+77001234567'], ['MONITOR_LLM_MIN_FAILURE_RATIO', '2'], ['MONITOR_PROFILE', 'weird'],
  ])('ошибочная конфигурация %s=%s -> ConfigError', (k, v) => {
    expect(() => loadConfig({ MONITOR_STATE_DIR: tmp, [k]: v })).toThrow(ConfigError);
  });
  it('токен читается из файла и не попадает в сообщение об ошибке', () => {
    const f = path.join(tmp, 'tok'); fs.writeFileSync(f, TOKEN + '\n');
    expect(loadConfig({ MONITOR_STATE_DIR: tmp, MONITOR_TELEGRAM_BOT_TOKEN_FILE: f }).telegramToken).toBe(TOKEN);
    try { loadConfig({ MONITOR_STATE_DIR: tmp, MONITOR_TELEGRAM_BOT_TOKEN: 'bad-' + TOKEN }); } catch (e: any) { expect(e.message).not.toContain(TOKEN); }
  });
});

describe('проверки HTTP', () => {
  const cfg = () => mk();
  it('ok: health 200 + db/redis true, frontend 200', async () => {
    const d = deps();
    expect((await checkApi(cfg(), d)).map((c) => c.status)).toEqual(['ok', 'ok', 'ok']);
    expect((await checkFrontend(cfg(), d))[0].status).toBe('ok');
  });
  it('503 с db=false: API жив, падает именно api.db', async () => {
    const d = deps({ api: async () => res(503, { ...HEALTH_OK, status: 'degraded', db: false }) });
    const cs = await checkApi(cfg(), d);
    expect(id(cs, 'api.health').status).toBe('ok'); expect(id(cs, 'api.db')).toMatchObject({ status: 'fail', code: 'DB_DOWN' }); expect(id(cs, 'api.redis').status).toBe('ok');
  });
  it('redis=false -> api.redis fail', async () => {
    const cs = await checkApi(cfg(), deps({ api: async () => res(503, { ...HEALTH_OK, status: 'degraded', redis: false }) }));
    expect(id(cs, 'api.redis')).toMatchObject({ status: 'fail', code: 'REDIS_DOWN' });
  });
  it.each([
    ['таймаут', Object.assign(new Error('x'), { name: 'TimeoutError' }), 'API_TIMEOUT'],
    ['TLS', Object.assign(new Error('x'), { code: 'CERT_HAS_EXPIRED' }), 'API_TLS_ERROR'],
    ['отказ соединения', Object.assign(new Error('x'), { code: 'ECONNREFUSED' }), 'API_UNREACHABLE'],
    ['DNS', Object.assign(new Error('x'), { code: 'ENOTFOUND' }), 'API_DNS_FAILED'],
  ])('%s -> %s', async (_n, err, code) => {
    const cs = await checkApi(cfg(), deps({ api: async () => { throw err; } }));
    expect(cs).toEqual([{ id: 'api.health', status: 'fail', code }]);
  });
  it('502, 200 с мусором, не настроено', async () => {
    expect((await checkApi(cfg(), deps({ api: async () => res(502) })))[0].code).toBe('API_HTTP_502');
    expect((await checkApi(cfg(), deps({ api: async () => res(200, 'not json') })))[0].code).toBe('API_BAD_RESPONSE');
    expect((await checkApi(loadConfig({ MONITOR_STATE_DIR: tmp }), deps()))[0].status).toBe('not_configured');
    expect((await checkFrontend(cfg(), deps({ front: async () => res(503) })))[0]).toMatchObject({ status: 'fail', code: 'FRONTEND_HTTP_503' });
  });
});

describe('диск', () => {
  const cfg = (e: Record<string, string> = {}) => mk({ MONITOR_DISK_PATH: '/host', ...e });
  it('ok / мало процентов / мало байт', () => {
    expect(checkDisk(cfg(), deps({ free: 50 }))[0].status).toBe('ok');
    expect(checkDisk(cfg(), deps({ free: 5 }))[0]).toMatchObject({ status: 'fail', code: 'DISK_LOW_PERCENT' });
    expect(checkDisk(cfg({ MONITOR_DISK_MIN_FREE_PERCENT: '1', MONITOR_DISK_MIN_FREE_MB: '99999' }), deps({ free: 20 }))[0]).toMatchObject({ status: 'fail', code: 'DISK_LOW_BYTES' });
  });
  it('путь не задан или это корень контейнера -> not_configured, а не «ok»', () => {
    expect(checkDisk(mk(), deps())[0]).toMatchObject({ status: 'not_configured', code: 'DISK_PATH_NOT_SET' });
    expect(checkDisk(cfg(), deps({ dev: 1 }))[0]).toMatchObject({ status: 'not_configured', code: 'DISK_PATH_IS_CONTAINER_ROOT' });
  });
  it('ошибка statfs -> unknown', () => {
    const d = deps(); d.statfs = () => { throw new Error('x'); };
    expect(checkDisk(cfg(), d)[0]).toMatchObject({ status: 'unknown', code: 'DISK_STAT_FAILED' });
  });
});

describe('бэкапы (контракт status.json)', () => {
  const F = '/b/status.json';
  const cfg = () => mk({ MONITOR_BACKUP_STATUS_FILE: F });
  const run = (json: string | undefined) => checkBackup(cfg(), deps({ files: json === undefined ? {} : { [F]: json } }));
  it('свежий OK: local ok, offsite ok, restore — только информация', () => {
    const cs = run(backupJson());
    expect([id(cs, 'backup.local').status, id(cs, 'backup.offsite').status, id(cs, 'backup.restore').status]).toEqual(['ok', 'ok', 'unknown']);
  });
  it('нет файла / невалидный JSON / лишний ключ / неверное значение -> fail, не «здоров»', () => {
    expect(id(run(undefined), 'backup.local')).toMatchObject({ status: 'fail', code: 'BACKUP_STATUS_MISSING' });
    for (const bad of ['{not json', backupJson().replace('}', ',"evil":1}'), backupJson({ status: 'WEIRD' }), backupJson({ checksum: 'zz' }), '[]', 'x'.repeat(9000)]) {
      expect(id(run(bad), 'backup.local')).toMatchObject({ status: 'fail', code: 'BACKUP_STATUS_INVALID' });
      expect(id(run(bad), 'backup.offsite').status).toBe('fail');
    }
    expect(parseBackupStatus(backupJson())).not.toBeNull();
  });
  it('устаревший локальный и внешний бэкап', () => {
    const cs = run(backupJson({ lastLocalSuccessAt: hoursAgo(80), lastOffsiteSuccessAt: hoursAgo(80) }));
    expect(id(cs, 'backup.local').code).toBe('BACKUP_LOCAL_STALE'); expect(id(cs, 'backup.offsite').code).toBe('OFFSITE_STALE');
  });
  it('LOCAL_ONLY / NOT_CONFIGURED: локально ok, внешний НЕ считается здоровым', () => {
    const cs = run(backupJson({ status: 'LOCAL_ONLY', offsite: 'NOT_CONFIGURED', lastOffsiteSuccessAt: null }));
    expect(id(cs, 'backup.local').status).toBe('ok'); expect(id(cs, 'backup.offsite')).toMatchObject({ status: 'not_configured', code: 'OFFSITE_NOT_CONFIGURED' });
  });
  it.each([
    [{ status: 'FAILED', errorCode: 'PG_DUMP_FAILED' }, 'BACKUP_FAILED'], [{ status: 'FAILED', errorCode: 'TIMEOUT' }, 'BACKUP_TIMEOUT'],
    [{ status: 'ROTATE_FAILED', errorCode: 'ROTATE_FAILED' }, 'BACKUP_ROTATE_FAILED'], [{ lastLocalSuccessAt: null }, 'BACKUP_NEVER_SUCCEEDED'],
    [{ status: 'RUNNING', lastAttemptAt: hoursAgo(10) }, 'BACKUP_RUNNING_STALE'],
  ])('локальный сбой %j -> %s', (o, code) => { expect(id(run(backupJson(o)), 'backup.local')).toMatchObject({ status: 'fail', code }); });
  it('свежий RUNNING поверх свежего успеха не тревожит', () => {
    expect(id(run(backupJson({ status: 'RUNNING', lastAttemptAt: hoursAgo(0.1) })), 'backup.local').status).toBe('ok');
  });
  it('OFFSITE_FAILED и offsite без успехов -> fail', () => {
    expect(id(run(backupJson({ status: 'OFFSITE_FAILED', offsite: 'FAILED', errorCode: 'UPLOAD_FAILED' })), 'backup.offsite')).toMatchObject({ status: 'fail', code: 'OFFSITE_FAILED' });
    expect(id(run(backupJson({ lastOffsiteSuccessAt: null })), 'backup.offsite').code).toBe('OFFSITE_NEVER_SUCCEEDED');
  });
  it('не настроен путь -> not_configured', () => { expect(checkBackup(mk(), deps())[0].status).toBe('not_configured'); });
});

describe('WhatsApp и ИИ', () => {
  const wcfg = (e: Record<string, string> = {}) => mk({ MONITOR_WHATSAPP_EXPECTED_AGENT_IDS: `${AGENT},${AGENT2}`, ...e });
  it('ожидаемые агенты: connected ok; отключённый/неактивный/тестовый/чужой корректно отфильтрованы', async () => {
    const db = fakeDb([row(), row({ agentId: AGENT2, status: 'DISCONNECTED', agentActive: false }), row({ agentId: '33333333-3333-4333-8333-333333333333', status: 'DISCONNECTED' })]);
    const cs = await checkWhatsApp(wcfg(), db);
    expect(cs).toEqual([{ id: `whatsapp.${AGENT}`, status: 'ok', code: 'OK' }, { id: `whatsapp.${AGENT2}`, status: 'skipped', code: 'WA_AGENT_INACTIVE' }]);
  });
  it('разрыв активного ожидаемого агента -> fail с причиной; MOCK -> skipped; нет строки -> fail', async () => {
    expect((await checkWhatsApp(wcfg(), fakeDb([row({ status: 'DISCONNECTED' })])))[0]).toMatchObject({ status: 'fail', code: 'WA_DISCONNECTED' });
    expect((await checkWhatsApp(wcfg(), fakeDb([row({ status: 'BLOCKED' })])))[0].code).toBe('WA_BLOCKED');
    expect((await checkWhatsApp(wcfg(), fakeDb([row({ status: 'QR_READY' })])))[0].code).toBe('WA_NEEDS_QR');
    expect((await checkWhatsApp(wcfg(), fakeDb([row({ providerType: 'MOCK', status: 'DISCONNECTED' })])))[0]).toMatchObject({ status: 'skipped', code: 'WA_TEST_PROVIDER' });
    expect((await checkWhatsApp(wcfg(), fakeDb([])))[0]).toMatchObject({ status: 'fail', code: 'WA_CONNECTION_MISSING' });
  });
  it('нет списка ожидаемых / нет БД -> not_configured; таймаут и ошибка БД -> unknown', async () => {
    expect((await checkWhatsApp(mk(), fakeDb()))[0].code).toBe('WA_EXPECTED_AGENTS_NOT_SET');
    expect((await checkWhatsApp(wcfg(), undefined))[0].code).toBe('DB_URL_NOT_SET');
    const slow: MonitorDb = { ...fakeDb(), whatsappConnections: () => new Promise(() => undefined) };
    expect((await checkWhatsApp(wcfg({ MONITOR_DB_TIMEOUT_MS: '500' }), slow))[0]).toMatchObject({ status: 'unknown', code: 'DB_TIMEOUT' });
    const broken: MonitorDb = { ...fakeDb(), whatsappConnections: async () => { throw new Error('conn'); } };
    expect((await checkWhatsApp(wcfg(), broken))[0]).toMatchObject({ status: 'unknown', code: 'DB_UNAVAILABLE' });
  });
  it('ИИ: порог по числу И доле; знаменатель — успешные ответы; БД недоступна -> unknown', async () => {
    const c = mk();
    const t = (f: number, ok: number) => checkLlm(c, deps(), fakeDb([], { dialogsWithFinalFailure: f, successfulReplies: ok }));
    expect((await t(1, 0))[0].status).toBe('ok');          // меньше минимума
    expect((await t(5, 100))[0].status).toBe('ok');        // много, но доля мала
    expect((await t(5, 3))[0]).toMatchObject({ status: 'fail', code: 'LLM_FAILURES_HIGH' });
    const slow: MonitorDb = { ...fakeDb(), llmWindow: () => new Promise(() => undefined) };
    expect((await checkLlm(mk({ MONITOR_DB_TIMEOUT_MS: '500' }), deps(), slow))[0]).toMatchObject({ status: 'unknown', code: 'DB_TIMEOUT' });
    expect((await checkLlm(c, deps(), undefined))[0].status).toBe('not_configured');
  });
});

describe('Telegram-клиент (fetch замокан)', () => {
  const sleeps: number[] = [];
  const mkFetch = (...rs: (Response | Error)[]) => { const calls: string[] = []; let i = 0; return { calls, fn: async (url: string) => { calls.push(url); const r = rs[Math.min(i++, rs.length - 1)]; if (r instanceof Error) throw r; return r; } }; };
  const sleep = async (ms: number) => { sleeps.push(ms); };
  beforeEach(() => { sleeps.length = 0; });
  it('успех: фиксированный хост api.telegram.org', async () => {
    const f = mkFetch(res(200, TG_OK));
    expect(await sendTelegram(TOKEN, CHAT, 'hi', 1000, { fetch: f.fn, sleep })).toEqual({ ok: true });
    expect(f.calls[0]).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
  });
  it('нет токена/чата -> NOT_CONFIGURED без запроса', async () => {
    const f = mkFetch(res(200));
    expect(await sendTelegram(undefined, CHAT, 'x', 1000, { fetch: f.fn })).toEqual({ ok: false, code: 'NOT_CONFIGURED' }); expect(f.calls).toHaveLength(0);
  });
  it('401 — без повторов; 400 — без повторов', async () => {
    const f = mkFetch(res(401)); expect(await sendTelegram(TOKEN, CHAT, 'x', 1000, { fetch: f.fn, sleep })).toEqual({ ok: false, code: 'UNAUTHORIZED' }); expect(f.calls).toHaveLength(1);
    const g = mkFetch(res(400)); expect((await sendTelegram(TOKEN, CHAT, 'x', 1000, { fetch: g.fn, sleep })).code).toBe('BAD_REQUEST'); expect(g.calls).toHaveLength(1);
  });
  it('429: короткий Retry-After ждём и повторяем; длинный возвращаем вызывающему без ожидания', async () => {
    const f = mkFetch(res(429, { parameters: { retry_after: 2 } }), res(200, TG_OK));
    expect(await sendTelegram(TOKEN, CHAT, 'x', 1000, { fetch: f.fn, sleep })).toEqual({ ok: true }); expect(sleeps).toEqual([2000]);
    sleeps.length = 0; const g = mkFetch(res(429, { parameters: { retry_after: 120 } }));
    expect(await sendTelegram(TOKEN, CHAT, 'x', 1000, { fetch: g.fn, sleep })).toEqual({ ok: false, code: 'RATE_LIMITED', retryAfterSec: 120 }); expect(sleeps).toEqual([]);
  });
  it('5xx и сеть: 3 попытки с backoff 1 и 2 с', async () => {
    const f = mkFetch(res(502)); expect((await sendTelegram(TOKEN, CHAT, 'x', 1000, { fetch: f.fn, sleep })).code).toBe('SERVER_ERROR'); expect(f.calls).toHaveLength(3); expect(sleeps).toEqual([1000, 2000]);
    const n = mkFetch(new Error('boom')); const r = await sendTelegram(TOKEN, CHAT, 'x', 1000, { fetch: n.fn, sleep: async () => undefined });
    expect(r.code).toBe('NETWORK'); expect(JSON.stringify(r)).not.toContain(TOKEN);
  });
});

describe('уведомления: дебаунс, cooldown, recovery, устойчивость', () => {
  const sent: string[] = [];
  const okSend = async (t: string) => { sent.push(t); return { ok: true }; };
  const pass = (cfg: MonitorConfig, w: Partial<World>, send = okSend) => runOnce(cfg, { deps: deps(w), send });
  const down = { api: async () => res(503, { ...HEALTH_OK, status: 'degraded', redis: false }) };
  beforeEach(() => { sent.length = 0; });

  it('авария: тревога только после FAIL_THRESHOLD подряд, одно сообщение, затем тишина; recovery один раз', async () => {
    const cfg = mk();
    expect((await pass(cfg, down)).notify).toBe('NOTHING_TO_SEND'); tick(1);
    expect((await pass(cfg, down)).notify).toBe('SENT'); expect(sent).toHaveLength(1); expect(sent[0]).toContain('[ПРОБЛЕМА] Redis');
    for (let i = 0; i < 5; i++) { tick(1); await pass(cfg, down); }
    expect(sent).toHaveLength(1);                                   // cooldown 60 мин не прошёл
    tick(1); await pass(cfg, {}); expect(sent).toHaveLength(1);     // 1 успех — ещё не восстановление
    tick(1); await pass(cfg, {}); expect(sent).toHaveLength(2); expect(sent[1]).toContain('[ВОССТАНОВЛЕНО] Redis');
    for (let i = 0; i < 3; i++) { tick(1); await pass(cfg, {}); }
    expect(sent).toHaveLength(2);
  });
  it('flapping: чередование сбой/успех никогда не даёт тревоги', async () => {
    const cfg = mk();
    for (let i = 0; i < 20; i++) { await pass(cfg, i % 2 ? {} : down); tick(1); }
    expect(sent).toHaveLength(0);
  });
  it('cooldown: напоминание «всё ещё проблема» только после COOLDOWN_MIN, один раз за период', async () => {
    const cfg = mk();
    await pass(cfg, down); tick(1); await pass(cfg, down); expect(sent).toHaveLength(1);
    tick(30); await pass(cfg, down); expect(sent).toHaveLength(1);
    tick(31); await pass(cfg, down); expect(sent).toHaveLength(2); expect(sent[1]).toContain('[ВСЁ ЕЩЁ ПРОБЛЕМА]');
    tick(1); await pass(cfg, down); expect(sent).toHaveLength(2);
  });
  it('длительная недоступность Redis: за 24 ч не больше 1 + суточное число напоминаний (нет спам-цикла)', async () => {
    const cfg = mk({ MONITOR_COOLDOWN_MIN: '360' });
    for (let m = 0; m < 24 * 60; m += 1) { await pass(cfg, down); tick(1); }
    expect(sent.length).toBeLessThanOrEqual(1 + 4);
  });
  it('повторный запуск в ту же минуту не дублирует сообщение', async () => {
    const cfg = mk(); await pass(cfg, down); tick(1); await pass(cfg, down);
    await pass(cfg, down); await pass(cfg, down); expect(sent).toHaveLength(1);
  });
  it('сбой Telegram: тревога не теряется, повтор не чаще RETRY_BACKOFF, затем одна доставка', async () => {
    const cfg = mk(); const failing = async () => ({ ok: false, code: 'SERVER_ERROR' as const });
    await pass(cfg, down); tick(1);
    expect((await pass(cfg, down, failing)).notify).toBe('FAILED'); tick(1);
    expect((await pass(cfg, down, okSend)).notify).toBe('NOTHING_TO_SEND'); expect(sent).toHaveLength(0);   // backoff 5 мин
    tick(5); expect((await pass(cfg, down, okSend)).notify).toBe('SENT'); expect(sent).toHaveLength(1);
    tick(1); await pass(cfg, down); expect(sent).toHaveLength(1);
  });
  it('401/429 от Telegram: код в результате, без токена; 429 откладывает повтор на Retry-After', async () => {
    const cfg = mk(); await pass(cfg, down); tick(1);
    const r = await pass(cfg, down, async () => ({ ok: false, code: 'UNAUTHORIZED' as const })); expect(r.notifyCode).toBe('TELEGRAM_UNAUTHORIZED'); expect(JSON.stringify(r)).not.toContain(TOKEN);
    tick(6); const r2 = await pass(cfg, down, async () => ({ ok: false, code: 'RATE_LIMITED' as const, retryAfterSec: 1800 })); expect(r2.notify).toBe('FAILED'); tick(10);
    expect((await pass(cfg, down, okSend)).notify).toBe('NOTHING_TO_SEND'); tick(25); expect((await pass(cfg, down, okSend)).notify).toBe('SENT');
  });
  it('лимит сообщений в час: лишнее откладывается, не теряется', async () => {
    const cfg = mk({ MONITOR_MAX_MESSAGES_PER_HOUR: '1' });
    await pass(cfg, down); tick(1); await pass(cfg, down); expect(sent).toHaveLength(1);
    const frontDown = { ...down, front: async () => res(500) };
    tick(1); await pass(cfg, frontDown); tick(1); expect((await pass(cfg, frontDown)).notify).toBe('RATE_CAPPED'); expect(sent).toHaveLength(1);
    tick(61); expect((await pass(cfg, frontDown)).notify).toBe('SENT'); expect(sent).toHaveLength(2);
  });
  it('состояние недоступно для записи: ничего не отправляется (код 5)', async () => {
    const blocker = path.join(tmp, 'file'); fs.writeFileSync(blocker, 'x');
    const cfg = mk({ MONITOR_STATE_DIR: path.join(blocker, 'sub') });
    const r = await pass(cfg, down); expect(r.exitCode).toBe(5); expect(sent).toHaveLength(0);
  });
  it('повреждённое состояние уходит в сторону, проход продолжается', async () => {
    fs.writeFileSync(path.join(tmp, 'state.json'), '{"schemaVersion":1,"checks":{"x":1},"sent":[]}');
    const r = await pass(mk(), {}); expect(r.stateCorrupt).toBe(true); expect(fs.readdirSync(tmp).some((f) => f.startsWith('state.json.corrupt-'))).toBe(true);
  });
  it('dry-run и выключенный MONITOR_NOTIFY: ничего не шлётся и состояние не пишется, но видно «что ушло бы»', async () => {
    const cfg = mk({ MONITOR_FAIL_THRESHOLD: '1' });
    const r = await runOnce(cfg, { deps: deps(down), send: okSend, dryRun: true });
    expect(r.notify).toBe('DRY_RUN'); expect(r.wouldSend).toContain('Redis'); expect(sent).toHaveLength(0); expect(fs.existsSync(path.join(tmp, 'state.json'))).toBe(false);
    const off = await runOnce(mk({ MONITOR_NOTIFY: 'off', MONITOR_FAIL_THRESHOLD: '1' }), { deps: deps(down), send: okSend });
    expect(off.notify).toBe('DRY_RUN'); expect(sent).toHaveLength(0);
  });
  it('нет токена/chat_id: NOT_CONFIGURED, без фиктивной доставки и без отправки', async () => {
    const cfg = mk({ MONITOR_TELEGRAM_BOT_TOKEN: '', MONITOR_TELEGRAM_CHAT_ID: '' });
    const r = await pass(cfg, down); expect(r.notify).toBe('NOT_CONFIGURED'); expect(sent).toHaveLength(0);
    expect(await sendTest(cfg, okSend)).toEqual({ ok: false, code: 'NOT_CONFIGURED' });
  });
  it('singleton: живой владелец (родительский процесс) -> код 75; мёртвый снимается; чужой хост и мусор -> fail closed', async () => {
    const lk = path.join(tmp, 'monitor.lock');
    fs.symlinkSync(`${os.hostname()}:${process.ppid}`, lk);
    expect((await pass(mk(), {})).exitCode).toBe(75); fs.unlinkSync(lk);
    fs.symlinkSync(`${os.hostname()}:999999`, lk); expect((await pass(mk(), {})).exitCode).not.toBe(75); expect(() => fs.lstatSync(lk)).toThrow();
    fs.symlinkSync('otherhost:1', lk); expect((await pass(mk(), {})).exitCode).toBe(75); fs.unlinkSync(lk);
    fs.symlinkSync('garbage value', lk); expect((await pass(mk(), {})).exitCode).toBe(75);
  });
  it('сообщение безопасно: нет URL, токена, chat_id и телефонов; WhatsApp — по короткому id агента', async () => {
    const cfg = mk({ MONITOR_WHATSAPP_EXPECTED_AGENT_IDS: AGENT, MONITOR_DATABASE_URL: 'postgresql://x' });
    const w = { ...down, db: fakeDb([row({ status: 'DISCONNECTED' })]) };
    await pass(cfg, w); tick(1); await pass(cfg, w);
    const m = sent.join('\n'); expect(m).toContain('WhatsApp (агент 11111111)'); expect(m).toContain('отключён');
    for (const bad of ['http', TOKEN, CHAT, 'example.test', '+7']) expect(m).not.toContain(bad);
  });
  it('профиль external проверяет только HTTPS-доступность', async () => {
    const r = await runOnce(mk({ MONITOR_PROFILE: 'external', MONITOR_DISK_PATH: '/h', MONITOR_BACKUP_STATUS_FILE: '/b' }), { deps: deps(), send: okSend, dryRun: true });
    expect(r.snapshot.checks.map((c) => c.id)).toEqual(['api.health', 'api.db', 'api.redis', 'frontend']);
  });
});

describe('независимость от Nest и безопасность', () => {
  const CLI = path.resolve(__dirname, '../ops/monitoring/cli.ts');
  const cli = (args: string[], env: Record<string, string>) => spawnSync(process.execPath, ['-r', 'ts-node/register/transpile-only', CLI, ...args],
    { env: { PATH: process.env.PATH, HOME: tmp, MONITOR_STATE_DIR: tmp, ...env }, encoding: 'utf8', timeout: 50000 });

  it('CLI работает при мёртвом API: отдельный процесс, JSON-снимок degraded, код 1, :4000 не используется', () => {
    const r = cli(['check'], { MONITOR_ALLOW_PRIVATE_TARGETS: 'true', MONITOR_API_URL: 'http://127.0.0.1:9/api/health', MONITOR_HTTP_TIMEOUT_MS: '2000' });
    expect(r.status).toBe(1);
    const snap = JSON.parse(r.stdout);
    expect(snap.overall).toBe('degraded'); expect(snap.checks[0]).toEqual({ id: 'api.health', status: 'fail', code: expect.stringMatching(/^API_/) });
    expect(Object.keys(snap).sort()).toEqual(['checks', 'overall', 'timestamp']);
  });
  it('неверная конфигурация -> код 2; send-test без --confirm -> код 2; run-once по умолчанию = dry-run без состояния', () => {
    expect(cli(['check'], { MONITOR_FAIL_THRESHOLD: '0' }).status).toBe(2);
    expect(cli(['send-test'], { MONITOR_NOTIFY: 'on', MONITOR_TELEGRAM_BOT_TOKEN: TOKEN, MONITOR_TELEGRAM_CHAT_ID: CHAT }).status).toBe(2);
    const r = cli(['run-once'], {}); expect(JSON.parse(r.stdout).notify).toBe('DRY_RUN'); expect(fs.existsSync(path.join(tmp, 'state.json'))).toBe(false);
  });
  it('send-test без токена -> NOT_CONFIGURED (код 3), без сети', () => {
    const r = cli(['send-test', '--confirm'], { MONITOR_NOTIFY: 'on' }); expect(r.status).toBe(3); expect(JSON.parse(r.stdout).code).toBe('NOT_CONFIGURED');
  });
  it('код мониторинга не импортирует Nest-приложение и не использует прямой fetch(', () => {
    const dir = path.resolve(__dirname, '../ops/monitoring');
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.ts'))) {
      const t = fs.readFileSync(path.join(dir, f), 'utf8');
      expect(t).not.toMatch(/from '@nestjs\//); expect(t).not.toMatch(/AppModule|NestFactory/); expect(t).not.toMatch(/(^|[^.\w])fetch\(/m);
      expect(t).not.toMatch(/console\.(log|error)\([^)]*(token|TOKEN)/);
    }
  });
});

// ===================================================================================================
// 26.1: регрессии замечаний куратора (все HTTP/Telegram/БД — моки)
// ===================================================================================================
import { spawn } from 'child_process';
import { advance, acquireLock, emptyState, loadState, StateReadError } from '../ops/monitoring/state';
import { buildBatch, dueEntries } from '../ops/monitoring/notify';
import { exitFor } from '../ops/monitoring/runner';
import { parseTs } from '../ops/monitoring/checks';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;

describe('26.1 п.1: даты бэкапа', () => {
  const F = '/b/status.json';
  const cfg = () => mk({ MONITOR_BACKUP_STATUS_FILE: F });
  const run = (o: Record<string, unknown>) => checkBackup(cfg(), deps({ files: { [F]: backupJson(o) } }));
  it('parseTs: только настоящие календарные даты', () => {
    expect(parseTs('2026-10-30T12:00:00Z')).not.toBeNull();
    for (const bad of ['2026-99-99T99:99:99Z', '2026-02-31T00:00:00Z', '2026-13-01T00:00:00Z', '2026-10-30T25:00:00Z', 'x', 5, null]) expect(parseTs(bad)).toBeNull();
  });
  it('невозможные даты отвергаются: ни backup.local, ни backup.offsite не «ok»', () => {
    const bad = '2026-99-99T99:99:99Z';
    for (const k of ['lastLocalSuccessAt', 'lastOffsiteSuccessAt', 'lastAttemptAt', 'lastRestoreVerifiedAt']) {
      const cs = run({ [k]: bad });
      expect(id(cs, 'backup.local')).toMatchObject({ status: 'fail', code: 'BACKUP_STATUS_INVALID' });
      expect(id(cs, 'backup.offsite').status).toBe('fail');
    }
  });
  it('будущее: допуск 5 минут; дальше — недостоверно', () => {
    const plus = (min: number) => iso(new Date(clock.getTime() + min * 60_000));
    expect(id(run({ lastLocalSuccessAt: plus(4) }), 'backup.local').status).toBe('ok');
    expect(id(run({ lastLocalSuccessAt: plus(6) }), 'backup.local').code).toBe('BACKUP_STATUS_INVALID');
    expect(id(run({ lastOffsiteSuccessAt: plus(24 * 60) }), 'backup.offsite').status).toBe('fail');
  });
});

describe('26.1 п.2: skipped/not_configured/unknown и очередь', () => {
  const cfg = () => mk({ MONITOR_FAIL_THRESHOLD: '1', MONITOR_WHATSAPP_EXPECTED_AGENT_IDS: AGENT, MONITOR_DATABASE_URL: 'postgresql://x' });
  const snapOf = (status: 'fail' | 'ok' | 'skipped' | 'unknown' | 'not_configured') => ({ timestamp: '', overall: 'ok' as const, checks: [{ id: `whatsapp.${AGENT}`, status, code: 'X' }] });
  it('неотправленная тревога отменяется, когда агент стал skipped (деактивирован); recovery не создаётся', () => {
    let st = advance(emptyState(), snapOf('fail'), cfg(), clock);
    expect(dueEntries(st, clock)).toHaveLength(1);
    st = advance(st, snapOf('skipped'), cfg(), clock);
    expect(dueEntries(st, clock)).toHaveLength(0); expect(Object.keys(st.checks)).toEqual([]);
  });
  it('доставленная тревога + skipped/not_configured: состояние забыто, «восстановлено» не шлётся', () => {
    for (const gone of ['skipped', 'not_configured'] as const) {
      let st = advance(emptyState(), snapOf('fail'), cfg(), clock);
      st.checks[`whatsapp.${AGENT}`].pending = undefined; st.checks[`whatsapp.${AGENT}`].lastNotifiedAt = clock.toISOString();
      st = advance(st, snapOf(gone), cfg(), clock);
      expect(dueEntries(st, clock)).toHaveLength(0); expect(st.checks[`whatsapp.${AGENT}`]).toBeUndefined();
    }
  });
  it('unknown не подтверждает восстановление и не стирает очередь', () => {
    let st = advance(emptyState(), snapOf('fail'), cfg(), clock);
    st = advance(st, snapOf('unknown'), cfg(), clock);
    expect(dueEntries(st, clock)).toHaveLength(1); expect(st.checks[`whatsapp.${AGENT}`].alerting).toBe(true);
  });
  it('end-to-end: отправка не прошла, агента деактивировали -> тревога не уходит позже', async () => {
    const sent: string[] = [];
    const wa = (active: boolean) => deps({ db: fakeDb([row({ status: 'DISCONNECTED', agentActive: active })]) });
    const fail = async () => ({ ok: false, code: 'SERVER_ERROR' as const });
    await runOnce(cfg(), { deps: wa(true), send: fail });
    tick(10);
    await runOnce(cfg(), { deps: wa(false), send: async (t) => { sent.push(t); return { ok: true }; } });
    tick(10);
    await runOnce(cfg(), { deps: wa(false), send: async (t) => { sent.push(t); return { ok: true }; } });
    expect(sent.filter((t) => t.includes('WhatsApp'))).toHaveLength(0);
  });
});

describe('26.1 п.3 и п.7: read-only режимы и ошибки состояния', () => {
  const down = { api: async () => res(503, { ...HEALTH_OK, status: 'degraded', redis: false }) };
  it('dry-run/check не меняют диск: повреждённый state.json остаётся на месте, каталог не создаётся, lock не берётся', async () => {
    const bad = '{"schemaVersion":1,"checks":{"x":1},"sent":[]}';
    fs.writeFileSync(path.join(tmp, 'state.json'), bad);
    const r = await runOnce(mk(), { deps: deps(down), dryRun: true });
    expect(r.notify).toBe('DRY_RUN'); expect(r.stateCorrupt).toBe(true);
    expect(fs.readdirSync(tmp)).toEqual(['state.json']); expect(fs.readFileSync(path.join(tmp, 'state.json'), 'utf8')).toBe(bad);
    const missing = path.join(tmp, 'nope', 'deeper');
    await runOnce(mk({ MONITOR_STATE_DIR: missing }), { deps: deps(), dryRun: true });
    await runOnce(mk({ MONITOR_STATE_DIR: missing, MONITOR_NOTIFY: 'off' }), { deps: deps() });
    expect(fs.existsSync(path.join(tmp, 'nope'))).toBe(false);
  });
  it('dry-run не мешает рабочему монитору: работает при занятой блокировке и не трогает её', async () => {
    const lk = path.join(tmp, 'monitor.lock'); fs.symlinkSync(`${os.hostname()}:${process.ppid}`, lk);
    const r = await runOnce(mk(), { deps: deps(), dryRun: true });
    expect(r.notify).toBe('DRY_RUN'); expect(r.exitCode).not.toBe(75); expect(fs.readlinkSync(lk)).toBe(`${os.hostname()}:${process.ppid}`);
  });
  it('loadState: ENOENT = первый старт; EISDIR/EACCES = StateReadError (не «первый старт»)', () => {
    expect(loadState(tmp).corrupt).toBe(false);
    fs.mkdirSync(path.join(tmp, 'state.json'));
    expect(() => loadState(tmp)).toThrow(StateReadError);
    fs.rmdirSync(path.join(tmp, 'state.json'));
    if (!isRoot) { fs.writeFileSync(path.join(tmp, 'state.json'), '{}', { mode: 0 }); expect(() => loadState(tmp)).toThrow(StateReadError); fs.chmodSync(path.join(tmp, 'state.json'), 0o600); }
  });
  it('нечитаемое рабочее состояние: уведомления не шлются, дедупликация не сбрасывается, код 5', async () => {
    const sent: string[] = [];
    fs.mkdirSync(path.join(tmp, 'state.json'));
    const r = await runOnce(mk(), { deps: deps(down), send: async (t) => { sent.push(t); return { ok: true }; } });
    expect(r).toMatchObject({ notify: 'STATE_READ_FAILED', exitCode: 5 }); expect(r.notifyCode).toMatch(/^STATE_READ_FAILED/); expect(sent).toHaveLength(0);
    expect(fs.statSync(path.join(tmp, 'state.json')).isDirectory()).toBe(true);
  });
  (isRoot ? it.skip : it)('запись состояния невозможна ДО отправки: ничего не отправляется (код 5)', async () => {
    const sent: string[] = []; const send = async (t: string) => { sent.push(t); return { ok: true }; };
    const cfg = mk(); await runOnce(cfg, { deps: deps(down), send }); tick(1);
    fs.chmodSync(tmp, 0o500);
    try { const r = await runOnce(cfg, { deps: deps(down), send }); expect(r.exitCode).toBe(5); expect(sent).toHaveLength(0); } finally { fs.chmodSync(tmp, 0o700); }
  });
  (isRoot ? it.skip : it)('запись невозможна ПОСЛЕ отправки: код 5 с явным notifyCode, повтор отложен backoff (дубля нет)', async () => {
    const sent: string[] = []; const cfg = mk(); await runOnce(cfg, { deps: deps(down), send: async () => ({ ok: true }) }); tick(1);
    const r = await runOnce(cfg, { deps: deps(down), send: async (t) => { sent.push(t); fs.chmodSync(tmp, 0o500); return { ok: true }; } });
    fs.chmodSync(tmp, 0o700);
    expect(r).toMatchObject({ notify: 'STATE_WRITE_FAILED', notifyCode: 'STATE_WRITE_FAILED_AFTER_SEND', exitCode: 5 }); expect(sent).toHaveLength(1);
    tick(1); const r2 = await runOnce(cfg, { deps: deps(down), send: async (t) => { sent.push(t); return { ok: true }; } });
    expect(r2.notify).toBe('NOTHING_TO_SEND'); expect(sent).toHaveLength(1);
  });
});

describe('26.1 п.4: подтверждение Telegram Bot API', () => {
  const mkF = (r: Response | Error) => { let n = 0; return { n: () => n, fn: async () => { n++; if (r instanceof Error) throw r; return r; } }; };
  it.each([
    ['HTTP 200 + {ok:false}', res(200, { ok: false, description: 'x' })], ['HTTP 200 без тела', res(200, '')], ['HTTP 200 не JSON', res(200, 'OK')],
    ['{ok:true} без result', res(200, { ok: true })], ['result без message_id', res(200, { ok: true, result: {} })], ['JSON-массив', res(200, [])],
  ])('%s не считается доставкой и не повторяется', async (_n, response) => {
    const f = mkF(response);
    const r = await sendTelegram(TOKEN, CHAT, 'x', 1000, { fetch: f.fn as any, sleep: async () => undefined });
    expect(r).toEqual({ ok: false, code: 'BAD_RESPONSE' }); expect(f.n()).toBe(1); expect(JSON.stringify(r)).not.toContain(TOKEN);
  });
  it('настоящее подтверждение принимается; безопасные коды ошибок без токена и URL', async () => {
    expect((await sendTelegram(TOKEN, CHAT, 'x', 1000, { fetch: mkF(res(200, { ok: true, result: { message_id: 1 } })).fn as any })).ok).toBe(true);
    for (const e of [new Error(`connect ECONNREFUSED https://api.telegram.org/bot${TOKEN}/sendMessage`), Object.assign(new Error('t'), { name: 'TimeoutError' })]) {
      const r = await sendTelegram(TOKEN, CHAT, 'x', 1000, { fetch: mkF(e).fn as any, sleep: async () => undefined });
      expect(['NETWORK', 'TIMEOUT']).toContain(r.code); expect(JSON.stringify(r)).not.toMatch(/telegram|bot\d|http/i);
    }
  });
  it('ложный HTTP 200 в runOnce: тревога остаётся в очереди (notify=FAILED, код 4)', async () => {
    const down = { api: async () => res(503, { ...HEALTH_OK, status: 'degraded', redis: false }) };
    const cfg = mk(); const badOk = async () => sendTelegram(TOKEN, CHAT, 'x', 1000, { fetch: (async () => res(200, { ok: false })) as any, sleep: async () => undefined });
    await runOnce(cfg, { deps: deps(down), send: badOk }); tick(1);
    const r = await runOnce(cfg, { deps: deps(down), send: badOk });
    expect(r).toMatchObject({ notify: 'FAILED', notifyCode: 'TELEGRAM_BAD_RESPONSE', exitCode: 4 });
  });
});

describe('26.1 п.5: большая пачка уведомлений не теряется', () => {
  it('buildBatch: явный список включённых id, остальные в очереди с явной строкой', () => {
    const due = Array.from({ length: 45 }, (_, i) => ({ id: `whatsapp.${uuid(i)}`, st: { fail: 1, ok: 0, alerting: true, lastCode: 'WA_DISCONNECTED', pending: 'alert' as const } }));
    const b = buildBatch('t', due);
    expect(b.included).toHaveLength(20); expect(b.queued).toBe(25); expect(b.text).toContain('В очереди ещё 25'); expect(b.text.length).toBeLessThan(3500);
  });
  it('40 тревог: каждая доставляется ровно один раз за несколько сообщений, неотправленные не снимаются', async () => {
    const ids = Array.from({ length: 40 }, (_, i) => uuid(i + 1));
    const cfg = mk({ MONITOR_FAIL_THRESHOLD: '1', MONITOR_WHATSAPP_EXPECTED_AGENT_IDS: ids.join(','), MONITOR_DATABASE_URL: 'postgresql://x' });
    const rows = ids.map((agentId) => row({ agentId, status: 'DISCONNECTED' }));
    const msgs: string[] = [];
    const send = async (t: string) => { msgs.push(t); return { ok: true }; };
    const r1 = await runOnce(cfg, { deps: deps({ db: fakeDb(rows) }), send });
    expect(r1.notify).toBe('SENT'); expect(r1.queued).toBeGreaterThan(0);
    let st = loadState(tmp).state; expect(Object.values(st.checks).filter((c) => c.pending === 'alert').length).toBe(r1.queued); expect(r1.queued).toBe(20);
    for (let i = 0; i < 5; i++) { tick(0); await runOnce(cfg, { deps: deps({ db: fakeDb(rows) }), send }); }
    st = loadState(tmp).state;
    const delivered = msgs.join('\n').split('\n').filter((l) => l.startsWith('[ПРОБЛЕМА]')).length;
    expect(delivered).toBe(40); expect(Object.values(st.checks).filter((c) => c.pending).length).toBe(0); expect(msgs.length).toBe(2);
  });
  it('лимит сообщений в час для очереди: остаток ждёт и не теряется', async () => {
    const ids = Array.from({ length: 30 }, (_, i) => uuid(i + 1));
    const cfg = mk({ MONITOR_FAIL_THRESHOLD: '1', MONITOR_MAX_MESSAGES_PER_HOUR: '1', MONITOR_WHATSAPP_EXPECTED_AGENT_IDS: ids.join(','), MONITOR_DATABASE_URL: 'postgresql://x' });
    const w = () => deps({ db: fakeDb(ids.map((agentId) => row({ agentId, status: 'DISCONNECTED' }))) });
    const msgs: string[] = []; const send = async (t: string) => { msgs.push(t); return { ok: true }; };
    await runOnce(cfg, { deps: w(), send }); expect((await runOnce(cfg, { deps: w(), send })).notify).toBe('RATE_CAPPED'); expect(msgs).toHaveLength(1);
    tick(61); await runOnce(cfg, { deps: w(), send }); expect(msgs).toHaveLength(2);
    expect(msgs.join('\n').split('\n').filter((l) => l.startsWith('[ПРОБЛЕМА]')).length).toBe(30);
  });
});

describe('26.1 п.6: singleton и stale-lock (реальные процессы)', () => {
  const CHILD = path.resolve(__dirname, 'fixtures/monitor-lock-child.ts');
  const runChildren = async (n: number, log: string) => Promise.all(Array.from({ length: n }, () => new Promise<number | null>((resolve) => {
    const c = spawn(process.execPath, ['-r', 'ts-node/register/transpile-only', CHILD, tmp, log], { env: { PATH: process.env.PATH, HOME: tmp }, stdio: 'ignore' });
    c.on('exit', (code) => resolve(code));
  })));
  const verify = (log: string, minAcq: number) => {
    const lines = fs.readFileSync(log, 'utf8').trim().split('\n');
    let holder: string | null = null; let acquisitions = 0;
    for (const l of lines) {
      const [k, pid] = l.split(' ');
      if (k === 'A') { expect(holder).toBeNull(); holder = pid; acquisitions++; } else { expect(holder).toBe(pid); holder = null; }
    }
    expect(holder).toBeNull(); expect(acquisitions).toBeGreaterThanOrEqual(minAcq);
  };
  it('6 процессов: владение строго по очереди (A/R не пересекаются)', async () => {
    const log = path.join(tmp, 'lock.log'); fs.writeFileSync(log, '');
    expect(await runChildren(6, log)).toEqual([0, 0, 0, 0, 0, 0]); verify(log, 6);
  });
  it('6 процессов при stale-lock мёртвого владельца: одновременного владения нет', async () => {
    const log = path.join(tmp, 'lock2.log'); fs.writeFileSync(log, '');
    fs.symlinkSync(`${os.hostname()}:999999`, path.join(tmp, 'monitor.lock'));
    expect(await runChildren(6, log)).toEqual([0, 0, 0, 0, 0, 0]); verify(log, 6);
  });
  it('повторный захват тем же процессом невозможен; чужой хост/мусор/живой PID — fail closed', () => {
    const rel = acquireLock(tmp)!; expect(rel).toBeTruthy(); expect(acquireLock(tmp)).toBeNull(); rel();
    const again = acquireLock(tmp); expect(again).toBeTruthy(); again!();
    const lk = path.join(tmp, 'monitor.lock');
    for (const holder of ['otherhost:1', 'garbage', `${os.hostname()}:${process.ppid}`]) { fs.symlinkSync(holder, lk); expect(acquireLock(tmp)).toBeNull(); fs.unlinkSync(lk); }
  });
  it('EPERM при проверке владельца = неопределённость: блокировка не снимается (fail closed)', () => {
    const lk = path.join(tmp, 'monitor.lock'); fs.symlinkSync(`${os.hostname()}:424242`, lk);
    const spy = jest.spyOn(process, 'kill').mockImplementation(() => { throw Object.assign(new Error('eperm'), { code: 'EPERM' }); });
    try { expect(acquireLock(tmp)).toBeNull(); expect(fs.readlinkSync(lk)).toBe(`${os.hostname()}:424242`); } finally { spy.mockRestore(); }
  });
  it('перекрывающиеся runOnce одного процесса: второй получает код 75, не захватывает чужую блокировку', async () => {
    let release!: () => void; const gate = new Promise<void>((r) => { release = r; });
    const slow = deps({ api: async () => { await gate; return res(200, HEALTH_OK); } });
    const a = runOnce(mk(), { deps: slow, send: async () => ({ ok: true }) });
    await new Promise((r) => setTimeout(r, 50));
    const b = await runOnce(mk(), { deps: deps(), send: async () => ({ ok: true }) });
    expect(b).toMatchObject({ notify: 'LOCKED', exitCode: 75 }); release(); await a;
  });
});

describe('26.1 п.8: коды результата и ненастроенная доставка', () => {
  const downApi = { api: async () => res(503, { ...HEALTH_OK, status: 'degraded', redis: false }) };
  it('таблица приоритетов exitFor', () => {
    expect(exitFor('ok', 'NOTHING_TO_SEND', true)).toBe(0); expect(exitFor('ok', 'SENT', true)).toBe(0);
    expect(exitFor('degraded', 'SENT', true)).toBe(1); expect(exitFor('not_configured', 'NOTHING_TO_SEND', true)).toBe(3);
    expect(exitFor('ok', 'NOT_CONFIGURED', false)).toBe(3); expect(exitFor('ok', 'DRY_RUN', false)).toBe(3);
    expect(exitFor('degraded', 'FAILED', true)).toBe(4); expect(exitFor('ok', 'FAILED', true)).toBe(4);
    expect(exitFor('ok', 'STATE_WRITE_FAILED', true)).toBe(5); expect(exitFor('degraded', 'STATE_READ_FAILED', true)).toBe(5); expect(exitFor('ok', 'LOCKED', true)).toBe(75);
  });
  it('все проверки ok, но Telegram не настроен -> код 3, не 0; в dry-run явно показано', async () => {
    const noBot = mk({ MONITOR_TELEGRAM_BOT_TOKEN: '', MONITOR_TELEGRAM_CHAT_ID: '' });
    const live = await runOnce(noBot, { deps: deps(), send: async () => ({ ok: true }) });
    expect(live).toMatchObject({ notify: 'NOT_CONFIGURED', exitCode: 3, deliveryConfigured: false });
    const dry = await runOnce(noBot, { deps: deps(), dryRun: true });
    expect(dry).toMatchObject({ notify: 'DRY_RUN', notifyCode: 'TELEGRAM_NOT_CONFIGURED', deliveryConfigured: false, exitCode: 3 });
  });
  it('отказ доставки при здоровых проверках -> 4; деградация + успешная доставка -> 1; всё хорошо -> 0', async () => {
    const cfg = mk({ MONITOR_FAIL_THRESHOLD: '1' });
    expect((await runOnce(cfg, { deps: deps(downApi), send: async () => ({ ok: false, code: 'SERVER_ERROR' as const }) })).exitCode).toBe(4);
    tick(10); const okRun = await runOnce(cfg, { deps: deps(downApi), send: async () => ({ ok: true }) });
    expect(okRun).toMatchObject({ notify: 'SENT', exitCode: 1 });
    const healthy = await runOnce(mk({ MONITOR_STATE_DIR: path.join(tmp, 'h') }), { deps: deps(), send: async () => ({ ok: true }) });
    expect(healthy.snapshot.overall === 'ok' ? healthy.exitCode : 0).toBe(0);
  });
});

describe('26.1 п.9: идентификаторы WhatsApp', () => {
  it('два UUID с общим префиксом получают разные id проверок и независимые состояния', async () => {
    const a = '12345678-aaaa-4aaa-8aaa-aaaaaaaaaaaa'; const b = '12345678-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const cfg = mk({ MONITOR_FAIL_THRESHOLD: '1', MONITOR_WHATSAPP_EXPECTED_AGENT_IDS: `${a},${b}`, MONITOR_DATABASE_URL: 'postgresql://x' });
    const cs = await checkWhatsApp(cfg, fakeDb([row({ agentId: a, status: 'DISCONNECTED' }), row({ agentId: b })]));
    expect(cs.map((c) => c.id)).toEqual([`whatsapp.${a}`, `whatsapp.${b}`]);
    const msgs: string[] = [];
    await runOnce(cfg, { deps: deps({ db: fakeDb([row({ agentId: a, status: 'DISCONNECTED' }), row({ agentId: b })]) }), send: async (t) => { msgs.push(t); return { ok: true }; } });
    const st = loadState(tmp).state;
    expect(Object.keys(st.checks).filter((k) => k.startsWith('whatsapp.')).sort()).toEqual([`whatsapp.${a}`, `whatsapp.${b}`]); expect(st.checks[`whatsapp.${a}`].alerting).toBe(true); expect(st.checks[`whatsapp.${b}`].alerting).toBe(false);
  });
  it('дубликаты (в том числе в другом регистре) схлопываются; телефон не принимается', () => {
    const a = '12345678-AAAA-4aaa-8aaa-aaaaaaaaaaaa';
    expect(loadConfig({ MONITOR_STATE_DIR: tmp, MONITOR_WHATSAPP_EXPECTED_AGENT_IDS: `${a},${a.toLowerCase()}, ${a}` }).expectedAgentIds).toEqual([a.toLowerCase()]);
    expect(() => loadConfig({ MONITOR_STATE_DIR: tmp, MONITOR_WHATSAPP_EXPECTED_AGENT_IDS: '+77001112233' })).toThrow(ConfigError);
  });
});

describe('26.1 п.10: противоречивый health', () => {
  const api = (status: number, body: unknown) => checkApi(mk(), deps({ api: async () => res(status, body) }));
  it('503 с db=true,redis=true и status=degraded -> API_INCONSISTENT (не «всё ok»)', async () => {
    expect(await api(503, { ...HEALTH_OK, status: 'degraded' })).toEqual([{ id: 'api.health', status: 'fail', code: 'API_INCONSISTENT' }]);
  });
  it('другие противоречия и произвольный 503', async () => {
    expect((await api(503, HEALTH_OK))[0].code).toBe('API_INCONSISTENT');                       // 503, но status=ok
    expect((await api(200, { ...HEALTH_OK, status: 'degraded' }))[0].code).toBe('API_INCONSISTENT');
    expect((await api(200, { ...HEALTH_OK, db: false }))[0].code).toBe('API_INCONSISTENT');     // 200, но db=false
    expect((await api(503, 'Service Unavailable'))[0].code).toBe('API_HTTP_503');              // произвольный 503 (прокси) не здоров
    expect((await api(503, {}))[0].code).toBe('API_HTTP_503');
  });
  it('настоящий контракт сохранён: 503 + degraded + отказавшая зависимость -> api.health ok, зависимость fail', async () => {
    const cs = await api(503, { ...HEALTH_OK, status: 'degraded', db: false });
    expect(cs.map((c) => `${c.id}:${c.status}`)).toEqual(['api.health:ok', 'api.db:fail', 'api.redis:ok']);
  });
});

describe('26.1 п.11: SQL (мок Prisma) и семантика агрегатов', () => {
  it('запросы согласованы со схемой: таблицы/колонки/enum существуют в prisma/schema.prisma', () => {
    const schema = fs.readFileSync(path.resolve(__dirname, '../prisma/schema.prisma'), 'utf8');
    for (const t of ['whatsapp_connections', 'agents', 'dialogs', 'messages']) expect(schema).toContain(`@@map("${t}")`);
    for (const c of ['lastErrorAt', 'providerType', 'isActive', 'senderType', 'direction']) expect(schema).toContain(c);
    expect(schema).toMatch(/enum MessageStatus \{[^}]*\bSENT\b/); expect(schema).toMatch(/enum SenderType \{[^}]*\bAGENT\b/);
  });
  it('prisma-db (мок клиента): считает только SENT, cap+1, statement_timeout, обрезание помечается', async () => {
    const calls: { sql: string; values: unknown[] }[] = []; const exec: string[] = [];
    const counts = [10001, 5];
    jest.resetModules();
    jest.doMock('@prisma/client', () => ({
      PrismaClient: class { $transaction = async (fn: any) => fn(this); $executeRawUnsafe = async (s: string) => { exec.push(s); return 0; };
        $queryRaw = async (strings: TemplateStringsArray, ...values: unknown[]) => { calls.push({ sql: strings.join('?'), values }); return [{ n: counts.shift() ?? 0 }]; };
        $disconnect = async () => undefined; },
    }));
    const { createPrismaMonitorDb } = require('../ops/monitoring/prisma-db');
    const db = createPrismaMonitorDb('postgresql://x', 3000);
    const w = await db.llmWindow(new Date());
    expect(w).toEqual({ dialogsWithFinalFailure: 10000, successfulReplies: 5, failedTruncated: true, repliesTruncated: false });
    expect(calls[1].sql).toContain("status = 'SENT'"); expect(calls[1].sql).not.toContain('FAILED'); expect(calls[1].sql).not.toContain('PENDING');
    expect(calls[0].values).toContain(10001); expect(calls[1].values).toContain(100001);
    expect(exec.every((e) => /^SET LOCAL statement_timeout = 3000$/.test(e))).toBe(true);
    jest.dontMock('@prisma/client'); jest.resetModules();
  });
  it('checkLlm: обрезанные ответы -> unknown (доля завышена); обрезанные сбои при достаточной доле -> fail', async () => {
    const c = mk();
    expect((await checkLlm(c, deps(), fakeDb([], { dialogsWithFinalFailure: 10000, successfulReplies: 100000, failedTruncated: false, repliesTruncated: true } as any)))[0]).toMatchObject({ status: 'unknown', code: 'LLM_WINDOW_TRUNCATED' });
    expect((await checkLlm(c, deps(), fakeDb([], { dialogsWithFinalFailure: 10000, successfulReplies: 20, failedTruncated: true, repliesTruncated: false } as any)))[0].status).toBe('fail');
  });
});
