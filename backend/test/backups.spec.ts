/**
 * Контрактные тесты backup/restore (backend/ops/backups).
 * ВАЖНО: pg_dump, psql, gzip(сбои), aws, age, df, mv, timeout здесь — МОКИ из test/fixtures/backup-bin
 * (имитация сбоев и S3 в каталоге). Настоящие pg_dump -> age -> restore проверяет
 * ops/backups/integration-test.sh в изолированном контейнере.
 */
import { spawn, spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const OPS = path.resolve(__dirname, '../ops/backups');
const BIN = path.resolve(__dirname, 'fixtures/backup-bin');
const SECRET = 'SUPERSECRETKEY123456';
const RECIPIENT = 'age1' + 'q'.repeat(58);
jest.setTimeout(60000);

let root: string;
let dir: string;
let s3: string;
let n = 0;

function baseEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    PATH: `${BIN}:${process.env.PATH}`, REAL_PATH: process.env.PATH, HOME: root,
    POSTGRES_HOST: 'db.test.invalid', POSTGRES_USER: 'u', POSTGRES_DB: 'agentdesk', POSTGRES_PASSWORD: 'pw-not-secret',
    BACKUP_DIR: dir, BACKUP_MIN_FREE_MB: '1', BACKUP_RETRY_DELAY_SEC: '0',
    FAKE_LOG: path.join(root, 'fake'), FAKE_S3_DIR: s3, ...extra,
  } as NodeJS.ProcessEnv;
}
const offsite = (extra: Record<string, string> = {}) => baseEnv({
  AWS_ACCESS_KEY_ID: 'AKIATESTTESTTEST', AWS_SECRET_ACCESS_KEY: SECRET, BACKUP_S3_ENDPOINT: 'https://s3.example.invalid',
  BACKUP_S3_REGION: 'eu-test-1', BACKUP_S3_BUCKET: 'test-bucket', BACKUP_S3_PREFIX: 'agentdesk-prod',
  BACKUP_AGE_RECIPIENT: RECIPIENT, BACKUP_OFFSITE_KEEP: '3', BACKUP_S3_RETRIES: '3', ...extra,
});
const run = (env: NodeJS.ProcessEnv, script = 'agentdesk-backup.sh', args: string[] = ['once']) =>
  spawnSync('bash', [path.join(OPS, script), ...args], { env, encoding: 'utf8' });
const status = () => JSON.parse(fs.readFileSync(path.join(dir, 'status.json'), 'utf8'));
const dumps = () => fs.readdirSync(dir).filter((f) => /^agentdesk-agentdesk-.*\.sql\.gz$/.test(f)).sort();
const read = (f: string) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');
const s3Files = () => {
  const out: string[] = [];
  const walk = (d: string) => fs.existsSync(d) && fs.readdirSync(d, { withFileTypes: true }).forEach((e) =>
    e.isDirectory() ? walk(path.join(d, e.name)) : !e.name.endsWith('.meta') && !e.name.startsWith('.') && out.push(path.relative(s3, path.join(d, e.name))));
  walk(s3); return out.sort();
};
const seedDump = (name: string) => {
  fs.writeFileSync(path.join(dir, name), 'old'); fs.writeFileSync(path.join(dir, name.replace('.sql.gz', '.manifest.json')), '{}');
};
const stamp = (i: number) => `2020010${i}T000000Z`;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), `adbk-${++n}-`));
  dir = path.join(root, 'with space', 'backups'); s3 = path.join(root, 's3');
  fs.mkdirSync(dir, { recursive: true }); fs.mkdirSync(s3);
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe('локальный бэкап', () => {
  it('успех без S3: LOCAL_ONLY / NOT_CONFIGURED, права 600, sha256 и manifest, путь с пробелом', () => {
    const r = run(baseEnv());
    expect(r.status).toBe(0);
    const [f] = dumps(); expect(f).toBeDefined();
    expect(fs.statSync(path.join(dir, f)).mode & 0o777).toBe(0o600);
    expect(fs.existsSync(path.join(dir, `${f}.sha256`))).toBe(true);
    const mf = JSON.parse(read(path.join(dir, f.replace('.sql.gz', '.manifest.json'))));
    expect(mf).toMatchObject({ database: 'agentdesk', tableCount: 2, format: 'pg_dump-plain+gzip' });
    expect(mf.sha256).toBe(status().checksum);
    const s = status();
    expect(s).toMatchObject({ schemaVersion: 1, status: 'LOCAL_ONLY', offsite: 'NOT_CONFIGURED', errorCode: null,
      lastOffsiteSuccessAt: null, lastRestoreVerifiedAt: null, file: f });
    expect(s.lastLocalSuccessAt).toBeTruthy(); expect(s.sizeBytes).toBeGreaterThan(0);
    expect(fs.readdirSync(dir).filter((x) => x.includes('partial'))).toEqual([]);
    expect(fs.existsSync(path.join(dir, '.agentdesk-backup.lock'))).toBe(false);
  });

  it('ошибка pg_dump при УСПЕШНОМ gzip -> ошибка, нет итогового файла, прошлый дамп и ротация не тронуты', () => {
    for (let i = 1; i <= 4; i++) seedDump(`agentdesk-agentdesk-${stamp(i)}.sql.gz`);
    const r = run(baseEnv({ FAKE_PGDUMP: 'fail', BACKUP_LOCAL_KEEP: '2' }));
    expect(r.status).toBe(1);
    expect(status()).toMatchObject({ status: 'FAILED', errorCode: 'PG_DUMP_FAILED', lastLocalSuccessAt: null });
    expect(dumps()).toHaveLength(4);
  });

  it('ошибка gzip -> GZIP_FAILED', () => {
    expect(run(baseEnv({ FAKE_GZIP_FAIL: '1' })).status).toBe(1);
    expect(status().errorCode).toBe('GZIP_FAILED'); expect(dumps()).toEqual([]);
  });

  it('невалидный архив и обрезанный дамп -> ARCHIVE_INVALID, итогового файла нет', () => {
    expect(run(baseEnv({ FAKE_GZIP_GARBAGE: '1' })).status).toBe(1);
    expect(status().errorCode).toBe('ARCHIVE_INVALID');
    expect(run(baseEnv({ FAKE_PGDUMP: 'trunc' })).status).toBe(1);
    expect(status().errorCode).toBe('ARCHIVE_INVALID'); expect(dumps()).toEqual([]);
  });

  it('мало места -> DISK_SPACE, pg_dump даже не запускался', () => {
    expect(run(baseEnv({ FAKE_FREE_KB: '10' })).status).toBe(1);
    expect(status().errorCode).toBe('DISK_SPACE');
    expect(fs.existsSync(path.join(root, 'fake.pgdump'))).toBe(false);
  });

  it('ошибка записи при переименовании -> WRITE_FAILED, partial удалён', () => {
    expect(run(baseEnv({ FAKE_MV_FAIL: '1' })).status).toBe(1);
    expect(status().errorCode).toBe('WRITE_FAILED');
    expect(fs.readdirSync(dir).filter((x) => x.startsWith('.agentdesk-'))).toEqual([]);
  });

  const lockPath = () => path.join(dir, '.agentdesk-backup.lock');

  it('конкурирующий запуск: живой держатель lock -> код 75, status.json не меняется', () => {
    fs.symlinkSync(`${os.hostname()}:${process.pid}`, lockPath());
    expect(run(baseEnv()).status).toBe(75);
    expect(fs.existsSync(path.join(dir, 'status.json'))).toBe(false); expect(dumps()).toEqual([]);
  });

  it('ЖИВОЙ, но «старый» lock не снимается по возрасту (BACKUP_MAX_RUNTIME_SEC не даёт права на снятие)', () => {
    fs.symlinkSync(`${os.hostname()}:${process.pid}`, lockPath());
    const old = new Date(Date.now() - 48 * 3600 * 1000);
    fs.lutimesSync(lockPath(), old, old);
    expect(run(baseEnv({ BACKUP_MAX_RUNTIME_SEC: '5' })).status).toBe(75);
    expect(dumps()).toEqual([]); expect(fs.lstatSync(lockPath()).isSymbolicLink()).toBe(true);
  });

  it('владелец неизвестен (другой хост, мусор, пустой каталог без владельца) -> fail closed, код 75', () => {
    for (const make of [
      () => fs.symlinkSync('another-host:1', lockPath()),
      () => fs.symlinkSync('garbage value', lockPath()),
      () => fs.mkdirSync(lockPath()), // «holder ещё не записан»: каталог без владельца
    ]) {
      make();
      expect(run(baseEnv()).status).toBe(75);
      expect(dumps()).toEqual([]); fs.rmSync(lockPath(), { recursive: true, force: true });
    }
  });

  it('устаревший lock (владелец на этом хосте мёртв) снимается', () => {
    fs.symlinkSync(`${os.hostname()}:999999`, lockPath());
    expect(run(baseEnv()).status).toBe(0); expect(dumps()).toHaveLength(1);
  });

  it('конкурентное снятие stale lock: 6 одновременных запусков никогда не работают одновременно', async () => {
    fs.symlinkSync(`${os.hostname()}:999999`, lockPath());
    const codes = await Promise.all(Array.from({ length: 6 }, () => new Promise<number | null>((res) => {
      const c = spawn('bash', [path.join(OPS, 'agentdesk-backup.sh'), 'once'], { env: baseEnv({ FAKE_PGDUMP: 'hold' }) });
      c.on('exit', (code) => res(code));
    })));
    expect(codes.filter((c) => c === 0).length).toBeGreaterThanOrEqual(1);
    codes.forEach((c) => expect([0, 75]).toContain(c));
    expect(fs.existsSync(path.join(root, 'fake.overlap'))).toBe(false);
  });

  it('unlock: без подтверждения отказ, с подтверждением снимает lock', () => {
    fs.symlinkSync('another-host:1', lockPath());
    expect(run(baseEnv(), 'agentdesk-backup.sh', ['unlock']).status).toBe(2); expect(fs.lstatSync(lockPath()).isSymbolicLink()).toBe(true);
    expect(run(baseEnv({ BACKUP_UNLOCK_CONFIRM: 'yes' }), 'agentdesk-backup.sh', ['unlock']).status).toBe(0);
    expect(() => fs.lstatSync(lockPath())).toThrow();
  });

  it('превышение BACKUP_MAX_RUNTIME_SEC: дерево процессов остановлено, код 124, status TIMEOUT, lock и workspace сняты', () => {
    const t0 = Date.now();
    const r = run(baseEnv({ FAKE_PGDUMP: 'slow', BACKUP_MAX_RUNTIME_SEC: '5' }));
    expect(r.status).toBe(124); expect(Date.now() - t0).toBeLessThan(20000);
    expect(status()).toMatchObject({ status: 'FAILED', errorCode: 'TIMEOUT' });
    const pid = Number(read(path.join(root, 'fake.pid')).trim());
    expect(pid).toBeGreaterThan(0); expect(() => process.kill(pid, 0)).toThrow();
    expect(fs.readdirSync(dir).filter((x) => x.startsWith('.agentdesk-'))).toEqual([]);
    expect(dumps()).toEqual([]);
  });

  it('чужие временные файлы и рабочий каталог живого запуска сохраняются, каталог мёртвого запуска убирается', () => {
    fs.writeFileSync(path.join(dir, '.agentdesk-foreign.partial'), 'x'); fs.writeFileSync(path.join(dir, '.agentdesk-foreign.err'), 'x');
    fs.mkdirSync(path.join(dir, '.agentdesk-tmp.live')); fs.writeFileSync(path.join(dir, '.agentdesk-tmp.live', 'owner'), `${os.hostname()}:${process.pid}\n`);
    fs.writeFileSync(path.join(dir, '.agentdesk-tmp.live', 'dump.partial'), 'in progress');
    fs.mkdirSync(path.join(dir, '.agentdesk-tmp.dead')); fs.writeFileSync(path.join(dir, '.agentdesk-tmp.dead', 'owner'), `${os.hostname()}:999999\n`);
    fs.mkdirSync(path.join(dir, '.agentdesk-tmp.alien')); fs.writeFileSync(path.join(dir, '.agentdesk-tmp.alien', 'owner'), 'otherhost:5\n');
    expect(run(baseEnv()).status).toBe(0);
    expect(read(path.join(dir, '.agentdesk-tmp.live', 'dump.partial'))).toBe('in progress');
    expect(fs.existsSync(path.join(dir, '.agentdesk-foreign.partial'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.agentdesk-foreign.err'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.agentdesk-tmp.alien'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.agentdesk-tmp.dead'))).toBe(false);
  });

  it('обязательные артефакты: ошибка записи .sha256 / manifest / дампа -> FAILED, нового комплекта нет, старые не тронуты', () => {
    for (const mode of ['sha', 'manifest', 'dump']) {
      for (let i = 1; i <= 3; i++) seedDump(`agentdesk-agentdesk-${stamp(i)}.sql.gz`);
      expect(run(baseEnv({ FAKE_MV_FAIL: mode, BACKUP_LOCAL_KEEP: '2' })).status).toBe(1);
      expect(status()).toMatchObject({ status: 'FAILED', errorCode: 'WRITE_FAILED' });
      expect(dumps()).toHaveLength(3);
      expect(fs.readdirSync(dir).filter((x) => /\.(sha256|manifest\.json)$/.test(x) && !x.includes('2020'))).toEqual([]);
      for (let i = 1; i <= 3; i++) fs.rmSync(path.join(dir, `agentdesk-agentdesk-${stamp(i)}.sql.gz`)), fs.rmSync(path.join(dir, `agentdesk-agentdesk-${stamp(i)}.manifest.json`));
    }
  });

  it('status.json недоступен для записи в начале -> код 1, дамп даже не начинается', () => {
    const r = run(baseEnv({ BACKUP_STATUS_FILE: path.join(root, 'no-such-dir', 'status.json') }));
    expect(r.status).toBe(1); expect(fs.existsSync(path.join(root, 'fake.pgdump'))).toBe(false); expect(dumps()).toEqual([]);
  });

  it('не удалась ИТОГОВАЯ запись status.json -> код 1 (успех не объявляется), комплект остаётся', () => {
    const r = run(baseEnv({ FAKE_MV_FAIL_STATUS_AFTER: '2' }));
    expect(r.status).toBe(1); expect(dumps()).toHaveLength(1);
  });

  it('повреждённый status.json уходит в сторону и не переносится в новый', () => {
    fs.writeFileSync(path.join(dir, 'status.json'), '{\n  "schemaVersion": 1,\n  "evil": "rm -rf /",\n  "status": "OK"\n}\n');
    expect(run(baseEnv()).status).toBe(0);
    expect(fs.readdirSync(dir).some((x) => x.startsWith('status.json.corrupt-'))).toBe(true);
    expect(read(path.join(dir, 'status.json'))).not.toContain('evil'); expect(status().status).toBe('LOCAL_ONLY');
  });

  it('ошибка удаления при локальной ротации -> ROTATE_FAILED, код 4, новый комплект цел, ошибка не маскируется', () => {
    for (let i = 1; i <= 4; i++) seedDump(`agentdesk-agentdesk-${stamp(i)}.sql.gz`);
    const r = run(baseEnv({ BACKUP_LOCAL_KEEP: '2', FAKE_RM_FAIL: stamp(1) }));
    expect(r.status).toBe(4);
    expect(status()).toMatchObject({ status: 'ROTATE_FAILED', errorCode: 'ROTATE_FAILED', offsite: 'NOT_CONFIGURED' });
    expect(status().lastLocalSuccessAt).toBeTruthy(); expect(dumps().length).toBeGreaterThanOrEqual(2);
  });

  it('параллельные обновления status.json (как backup + restore) не теряют поля', async () => {
    const f = path.join(root, 'status.json');
    const script = path.resolve(__dirname, 'fixtures/agentdesk-statustest.sh');
    const spawnSet = (n: string, ...kv: string[]) => new Promise<number | null>((res) => {
      const c = spawn('bash', [script, f, n, ...kv], { env: baseEnv() }); c.on('exit', (code) => res(code));
    });
    const codes = await Promise.all([
      spawnSet('15', 'lastRestoreVerifiedAt=2026-01-01T00:00:00Z'), spawnSet('15', 'sizeBytes=123'),
      spawnSet('15', 'lastLocalSuccessAt=2026-01-02T00:00:00Z', 'status=RUNNING'), spawnSet('15', 'checksum=' + 'a'.repeat(64)),
    ]);
    expect(codes).toEqual([0, 0, 0, 0]);
    const s = JSON.parse(read(f));
    expect(s).toMatchObject({ lastRestoreVerifiedAt: '2026-01-01T00:00:00Z', sizeBytes: 123, lastLocalSuccessAt: '2026-01-02T00:00:00Z', status: 'RUNNING' });
    expect(s.checksum).toBe('a'.repeat(64)); expect(fs.existsSync(f + '.lock')).toBe(false);
  });

  it('ротация: только свои файлы своей БД, чужие архивы и manifest-пары нетронуты', () => {
    for (let i = 1; i <= 5; i++) seedDump(`agentdesk-agentdesk-${stamp(i)}.sql.gz`);
    fs.writeFileSync(path.join(dir, 'backup_agentdesk_20200101_000000.sql.gz'), 'legacy');
    fs.writeFileSync(path.join(dir, 'agentdesk-otherdb-20200101T000000Z.sql.gz'), 'other');
    fs.writeFileSync(path.join(dir, 'agentdesk-agentdesk-notes.sql.gz'), 'not ours');
    expect(run(baseEnv({ BACKUP_LOCAL_KEEP: '3' })).status).toBe(0);
    const left = dumps().filter((f) => /\d{8}T\d{6}Z/.test(f));
    expect(left).toHaveLength(3);
    expect(left).not.toContain(`agentdesk-agentdesk-${stamp(1)}.sql.gz`);
    expect(fs.existsSync(path.join(dir, `agentdesk-agentdesk-${stamp(1)}.manifest.json`))).toBe(false);
    ['backup_agentdesk_20200101_000000.sql.gz', 'agentdesk-otherdb-20200101T000000Z.sql.gz', 'agentdesk-agentdesk-notes.sql.gz']
      .forEach((f) => expect(fs.existsSync(path.join(dir, f))).toBe(true));
  });

  it.each([
    ['BACKUP_LOCAL_KEEP', '1'], ['BACKUP_LOCAL_KEEP', 'abc'], ['BACKUP_INTERVAL_HOURS', '0'], ['BACKUP_INTERVAL_HOURS', '9999'],
    ['BACKUP_DIR', 'relative/dir'], ['POSTGRES_DB', 'bad name;drop'],
  ])('невалидная конфигурация %s=%s -> код 2, ничего не делает', (k, v) => {
    const r = run(baseEnv({ [k]: v }));
    expect(r.status).toBe(2); expect(fs.existsSync(path.join(root, 'fake.pgdump'))).toBe(false);
  });

  it('SIGTERM во время дампа: код 143, нет partial и lock, status INTERRUPTED', async () => {
    const child = spawn('bash', [path.join(OPS, 'agentdesk-backup.sh'), 'once'], { env: baseEnv({ FAKE_PGDUMP: 'slow' }) });
    const exited = new Promise<number | null>((res) => child.on('exit', (c) => res(c)));
    await new Promise((r) => setTimeout(r, 1500));
    child.kill('SIGTERM');
    const code = await Promise.race([exited, new Promise<string>((r) => setTimeout(() => r('hang'), 10000))]);
    if (code === 'hang') { child.kill('SIGKILL'); }
    expect(code).toBe(143);
    expect(status()).toMatchObject({ status: 'FAILED', errorCode: 'INTERRUPTED' });
    expect(fs.readdirSync(dir).filter((x) => x.startsWith('.agentdesk-'))).toEqual([]);
    const pid = Number(read(path.join(root, 'fake.pid')).trim());
    expect(pid).toBeGreaterThan(0); expect(() => process.kill(pid, 0)).toThrow(); // зависший дочерний процесс действительно остановлен
  });
});

describe('внешнее хранилище', () => {
  it('успех: шифрование ДО загрузки, подтверждение метаданными, manifest, секреты не утекают', () => {
    const r = run(offsite());
    expect(r.status).toBe(0);
    const s = status();
    expect(s).toMatchObject({ status: 'OK', offsite: 'OK', errorCode: null });
    expect(s.lastOffsiteSuccessAt).toBeTruthy(); expect(s.lastRestoreVerifiedAt).toBeNull();
    const files = s3Files(); const [f] = dumps();
    expect(files).toEqual([`test-bucket/agentdesk-prod/${f.replace('.sql.gz', '.manifest.json')}`, `test-bucket/agentdesk-prod/${f}.age`]);
    expect(read(path.join(s3, `test-bucket/agentdesk-prod/${f}.age`)).startsWith('AGE-MOCK-HEADER')).toBe(true);
    const mf = JSON.parse(read(path.join(dir, f.replace('.sql.gz', '.manifest.json'))));
    expect(mf).toMatchObject({ encryption: 'age', sha256: s.checksum });
    const log = read(path.join(root, 'fake.aws')) + read(path.join(root, 'fake.age'));
    expect(log).not.toContain(SECRET); expect(log).not.toContain('--no-verify-ssl');
    expect(log).toContain('--endpoint-url https://s3.example.invalid');
    [r.stdout, r.stderr, read(path.join(dir, 'status.json')), read(path.join(dir, f.replace('.sql.gz', '.manifest.json')))]
      .forEach((t) => { expect(t).not.toContain(SECRET); expect(t).not.toContain('pw-not-secret'); });
  });

  it('нет credentials: локальный бэкап есть, offsite=NOT_CONFIGURED, S3 не вызывался', () => {
    const r = run(offsite({ AWS_SECRET_ACCESS_KEY: '' }));
    expect(r.status).toBe(0); expect(status()).toMatchObject({ status: 'LOCAL_ONLY', offsite: 'NOT_CONFIGURED' });
    expect(fs.existsSync(path.join(root, 'fake.aws'))).toBe(false);
  });

  it('отказ S3: локальный бэкап сохранён, OFFSITE_FAILED, прошлый lastOffsiteSuccessAt не затёрт, все повторы выполнены', () => {
    fs.writeFileSync(path.join(dir, 'status.json'), '{\n  "schemaVersion": 1,\n  "status": "OK",\n  "errorCode": null,\n  "offsite": "OK",\n'
      + '  "lastAttemptAt": null,\n  "lastLocalSuccessAt": null,\n  "lastOffsiteSuccessAt": "2020-01-01T00:00:00Z",\n'
      + '  "lastRestoreVerifiedAt": null,\n  "file": null,\n  "checksum": null,\n  "sizeBytes": null\n}\n');
    const r = run(offsite({ FAKE_AWS_FAIL: 'all' }));
    expect(r.status).toBe(3);
    expect(status()).toMatchObject({ status: 'OFFSITE_FAILED', offsite: 'FAILED', errorCode: 'UPLOAD_FAILED', lastOffsiteSuccessAt: '2020-01-01T00:00:00Z' });
    // отдельный факт локального успеха не теряется
    const [f] = dumps(); expect(status()).toMatchObject({ file: f }); expect(status().lastLocalSuccessAt).toBeTruthy(); expect(status().checksum).toMatch(/^[0-9a-f]{64}$/);
    expect(dumps()).toHaveLength(1);
    expect(read(path.join(root, 'fake.aws')).trim().split('\n')).toHaveLength(3);
    expect(fs.readdirSync(dir).filter((x) => x.includes('.age'))).toEqual([]);
  });

  it('временный сбой: повтор помогает', () => {
    expect(run(offsite({ FAKE_AWS_FAIL_FIRST: '2' })).status).toBe(0);
    expect(status()).toMatchObject({ status: 'OK', offsite: 'OK' });
  });

  it('тайм-аут aws (код 124) -> UPLOAD_FAILED', () => {
    expect(run(offsite({ FAKE_TIMEOUT: '1' })).status).toBe(3);
    expect(status()).toMatchObject({ offsite: 'FAILED', errorCode: 'UPLOAD_FAILED' });
  });

  it('метаданные объекта не совпали -> VERIFY_FAILED, offsite не OK', () => {
    expect(run(offsite({ FAKE_AWS_CORRUPT: '1' })).status).toBe(3);
    expect(status()).toMatchObject({ offsite: 'FAILED', errorCode: 'VERIFY_FAILED', lastOffsiteSuccessAt: null });
  });

  it('ошибка шифрования -> ENCRYPT_FAILED, ничего не загружено', () => {
    expect(run(offsite({ FAKE_AGE_FAIL: '1' })).status).toBe(3);
    expect(status().errorCode).toBe('ENCRYPT_FAILED'); expect(s3Files()).toEqual([]);
  });

  it('нет ключа шифрования -> KEY_MISSING, незашифрованная загрузка запрещена', () => {
    expect(run(offsite({ BACKUP_AGE_RECIPIENT: '' })).status).toBe(3);
    expect(status()).toMatchObject({ offsite: 'FAILED', errorCode: 'KEY_MISSING' }); expect(s3Files()).toEqual([]);
  });

  it('приватный ключ вместо recipient отвергается', () => {
    expect(run(offsite({ BACKUP_AGE_RECIPIENT: 'AGE-SECRET-KEY-1' + 'Q'.repeat(50) })).status).toBe(3);
    expect(status().errorCode).toBe('KEY_MISSING'); expect(s3Files()).toEqual([]);
  });

  it.each([
    ['пустой prefix', { BACKUP_S3_PREFIX: '' }], ['корневой prefix', { BACKUP_S3_PREFIX: '/' }], ['prefix с ..', { BACKUP_S3_PREFIX: 'a/../b' }],
    ['prefix с пробелом', { BACKUP_S3_PREFIX: 'a b' }], ['http endpoint', { BACKUP_S3_ENDPOINT: 'http://s3.example.invalid' }],
    ['endpoint с логином', { BACKUP_S3_ENDPOINT: 'https://user:pw@s3.example.invalid' }], ['нет bucket', { BACKUP_S3_BUCKET: '' }],
    ['нет region', { BACKUP_S3_REGION: '' }],
  ])('%s -> CONFIG_INVALID, в S3 ничего не пишется', (_n, extra) => {
    expect(run(offsite(extra)).status).toBe(3);
    expect(status()).toMatchObject({ offsite: 'FAILED', errorCode: 'CONFIG_INVALID' });
    expect(s3Files()).toEqual([]); expect(dumps()).toHaveLength(1);
  });

  it('СЦЕНАРИЙ КУРАТОРА: отказ загрузки при 3 старых локальных дампах и KEEP=2 -> код 3 и НИ ОДИН старый файл не удалён', () => {
    for (let i = 1; i <= 3; i++) seedDump(`agentdesk-agentdesk-${stamp(i)}.sql.gz`);
    const r = run(offsite({ FAKE_AWS_FAIL: 'all', BACKUP_LOCAL_KEEP: '2' }));
    expect(r.status).toBe(3); expect(dumps()).toHaveLength(4);
    expect(status()).toMatchObject({ status: 'OFFSITE_FAILED', errorCode: 'UPLOAD_FAILED' });
  });

  it.each([
    ['загрузка дампа', { FAKE_AWS_FAIL: 'upload' }, 'UPLOAD_FAILED'], ['загрузка manifest', { FAKE_AWS_FAIL: 'manifest' }, 'UPLOAD_FAILED'],
    ['HEAD-проверка', { FAKE_AWS_FAIL: 'head' }, 'VERIFY_FAILED'], ['метаданные', { FAKE_AWS_CORRUPT: '1' }, 'VERIFY_FAILED'],
  ])('%s: код 3, ни локальной, ни удалённой ротации', (_n, extra, code) => {
    for (let i = 1; i <= 4; i++) seedDump(`agentdesk-agentdesk-${stamp(i)}.sql.gz`);
    const p = path.join(s3, 'test-bucket/agentdesk-prod'); fs.mkdirSync(p, { recursive: true });
    for (let i = 1; i <= 5; i++) fs.writeFileSync(path.join(p, `agentdesk-agentdesk-${stamp(i)}.sql.gz.age`), 'x');
    expect(run(offsite({ ...extra, BACKUP_LOCAL_KEEP: '2' })).status).toBe(3);
    expect(status()).toMatchObject({ status: 'OFFSITE_FAILED', errorCode: code });
    expect(dumps()).toHaveLength(5);
    expect(fs.readdirSync(p).filter((x) => x.endsWith(`${stamp(1)}.sql.gz.age`))).toHaveLength(1);
    expect(fs.readdirSync(p).filter((x) => /2020010[1-5]T.*\.age$/.test(x))).toHaveLength(5);
  });

  it('ошибка удаления в S3 при ротации -> ROTATE_FAILED, код 4, загруженный комплект подтверждён', () => {
    const p = path.join(s3, 'test-bucket/agentdesk-prod'); fs.mkdirSync(p, { recursive: true });
    for (let i = 1; i <= 5; i++) fs.writeFileSync(path.join(p, `agentdesk-agentdesk-${stamp(i)}.sql.gz.age`), 'x');
    expect(run(offsite({ FAKE_AWS_FAIL: 'delete' })).status).toBe(4);
    expect(status()).toMatchObject({ status: 'ROTATE_FAILED', errorCode: 'ROTATE_FAILED', offsite: 'OK' });
    expect(status().lastOffsiteSuccessAt).toBeTruthy(); expect(s3Files().filter((f) => f.endsWith('.sql.gz.age')).length).toBeGreaterThan(3);
  });

  it('ротация удалённых: только наши объекты внутри prefix, после подтверждённой загрузки', () => {
    const put = (k: string) => { const p = path.join(s3, 'test-bucket', k); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, 'x'); };
    for (let i = 1; i <= 5; i++) { put(`agentdesk-prod/agentdesk-agentdesk-${stamp(i)}.sql.gz.age`); put(`agentdesk-prod/agentdesk-agentdesk-${stamp(i)}.manifest.json`); }
    put('other-project/agentdesk-agentdesk-20200101T000000Z.sql.gz.age'); put('agentdesk-prod/readme.txt'); put('agentdesk-prod/sub/agentdesk-agentdesk-20200101T000000Z.sql.gz.age');
    run(offsite());
    const files = s3Files().filter((f) => f.endsWith('.age'));
    expect(files.filter((f) => f.startsWith('test-bucket/agentdesk-prod/agentdesk-agentdesk-'))).toHaveLength(3);
    expect(files.some((f) => f.includes(stamp(1)) && f.startsWith('test-bucket/agentdesk-prod/agentdesk'))).toBe(false);
    expect(files).toContain('test-bucket/other-project/agentdesk-agentdesk-20200101T000000Z.sql.gz.age');
    expect(files).toContain('test-bucket/agentdesk-prod/sub/agentdesk-agentdesk-20200101T000000Z.sql.gz.age');
    expect(s3Files()).toContain('test-bucket/agentdesk-prod/readme.txt');
    expect(status().status).toBe('OK');
  });

  it('при неудачной загрузке старые удалённые копии не удаляются', () => {
    const p = path.join(s3, 'test-bucket/agentdesk-prod'); fs.mkdirSync(p, { recursive: true });
    for (let i = 1; i <= 5; i++) fs.writeFileSync(path.join(p, `agentdesk-agentdesk-${stamp(i)}.sql.gz.age`), 'x');
    run(offsite({ FAKE_AWS_CORRUPT: '1' }));
    expect(s3Files().filter((f) => f.endsWith(`${stamp(1)}.sql.gz.age`))).toHaveLength(1);
  });
});

describe('восстановление', () => {
  const restoreEnv = (extra: Record<string, string> = {}) =>
    baseEnv({ RESTORE_PGHOST: 'restore-host.test.invalid', RESTORE_PGUSER: 'u', ...extra });
  const restore = (env: NodeJS.ProcessEnv, ...args: string[]) => run(env, 'agentdesk-restore.sh', args);
  let archive: string;
  const removeLocalDumps = () => fs.readdirSync(dir).filter((f) => f.startsWith('agentdesk-')).forEach((f) => fs.rmSync(path.join(dir, f)));
  beforeEach(() => { run(baseEnv()); archive = path.join(dir, dumps()[0]); fs.rmSync(path.join(root, 'fake.psql'), { force: true }); });

  it('по умолчанию dry-run: проверяет параметры и ничего не создаёт', () => {
    const r = restore(restoreEnv(), '--source', `local:${archive}`, '--target-db', 'restore_check');
    expect(r.status).toBe(0); expect(r.stderr).toContain('DRY-RUN OK');
    expect(fs.existsSync(path.join(root, 'fake.psql'))).toBe(false);
  });

  it.each([
    ['боевое имя БД', ['--target-db', 'agentdesk']], ['БД без префикса restore_', ['--target-db', 'test']],
    ['имя с инъекцией', ['--target-db', 'restore_x";drop']],
  ])('защита: %s запрещена', (_n, args) => {
    const r = restore(restoreEnv(), '--source', `local:${archive}`, ...args, '--execute');
    expect(r.status).toBe(2); expect(fs.existsSync(path.join(root, 'fake.psql'))).toBe(false);
  });

  it('защита: нет RESTORE_PGHOST, известный боевой host и POSTGRES_HOST запрещены без отдельного разрешения', () => {
    const args = ['--source', `local:${archive}`, '--target-db', 'restore_check', '--execute'];
    expect(restore(baseEnv(), ...args).status).toBe(2);
    expect(restore(restoreEnv({ RESTORE_PGHOST: 'postgres' }), ...args).status).toBe(2);
    expect(restore(restoreEnv({ RESTORE_PGHOST: 'db.test.invalid' }), ...args).status).toBe(2);
    expect(fs.existsSync(path.join(root, 'fake.psql'))).toBe(false);
  });

  it('успех: sha256 и число таблиц сверены, lastRestoreVerifiedAt обновлён, БД создана с restore_', () => {
    const r = restore(restoreEnv(), '--source', `local:${archive}`, '--target-db', 'restore_check', '--execute');
    expect(r.status).toBe(0); expect(r.stderr).toContain('RESTORE VERIFIED');
    expect(status().lastRestoreVerifiedAt).toBeTruthy();
    expect(read(path.join(root, 'fake.psql'))).toContain('CREATE DATABASE "restore_check"');
  });

  it('повреждённый архив -> CHECKSUM_MISMATCH, БД не создаётся, lastRestoreVerifiedAt не ставится', () => {
    fs.appendFileSync(archive, 'junk');
    const r = restore(restoreEnv(), '--source', `local:${archive}`, '--target-db', 'restore_check', '--execute');
    expect(r.status).toBe(1); expect(r.stderr).toContain('CHECKSUM_MISMATCH');
    expect(status().lastRestoreVerifiedAt).toBeNull(); expect(read(path.join(root, 'fake.psql'))).not.toContain('CREATE DATABASE');
  });

  it('число таблиц не совпало -> VERIFY_FAILED, отметка проверки не ставится', () => {
    const r = restore(restoreEnv({ FAKE_TABLES: '9' }), '--source', `local:${archive}`, '--target-db', 'restore_check', '--execute');
    expect(r.status).toBe(1); expect(r.stderr).toContain('VERIFY_FAILED'); expect(status().lastRestoreVerifiedAt).toBeNull();
    expect(read(path.join(root, 'fake.psql'))).toContain('DROP DATABASE IF EXISTS "restore_check"');
  });

  it('уже существующая целевая БД не перезаписывается', () => {
    const r = restore(restoreEnv({ FAKE_DB_EXISTS: '1' }), '--source', `local:${archive}`, '--target-db', 'restore_check', '--execute');
    expect(r.status).toBe(2); expect(read(path.join(root, 'fake.psql'))).not.toContain('CREATE DATABASE');
  });

  it('s3:latest: скачивание, расшифровка, сверка, восстановление', () => {
    removeLocalDumps(); // имя дампа содержит секунду: два запуска в одну секунду столкнулись бы по имени (это поведение скрипта)
    expect(run(offsite()).status).toBe(0);
    const id = path.join(root, 'identity.txt'); fs.writeFileSync(id, 'mock-identity');
    const r = restore(offsite({ RESTORE_PGHOST: 'restore-host.test.invalid', RESTORE_PGUSER: 'u' }),
      '--source', 's3:latest', '--source-db', 'agentdesk', '--age-identity', id, '--target-db', 'restore_s3', '--execute');
    expect(r.status).toBe(0); expect(r.stderr).toContain('RESTORE VERIFIED');
  });

  it('s3 без --source-db отвергается', () => {
    const r = restore(offsite({ RESTORE_PGHOST: 'restore-host.test.invalid', RESTORE_PGUSER: 'u' }), '--source', 's3:latest', '--age-identity', path.join(root, 'x'), '--target-db', 'restore_s3', '--execute');
    expect(r.status).toBe(2); expect(r.stderr).toContain('--source-db');
  });

  it('latest выбирает только объекты выбранной БД прямо в prefix: чужая БД, вложенный путь, похожие имена игнорируются', () => {
    removeLocalDumps();
    expect(run(offsite()).status).toBe(0);
    const base = path.join(s3, 'test-bucket');
    const put = (k: string) => { const p = path.join(base, k); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, 'decoy'); };
    // «новее» нашего, но не подходят:
    put('agentdesk-prod/agentdesk-otherdb-20990101T000000Z.sql.gz.age');           // чужая БД
    put('agentdesk-prod/sub/agentdesk-agentdesk-20990101T000000Z.sql.gz.age');     // вложенный путь
    put('agentdesk-prod/agentdesk-agentdesk-20990101T000000Z.sql.gz.age.bak');     // похожее имя
    put('agentdesk-prod/xagentdesk-agentdesk-20990101T000000Z.sql.gz.age');        // похожее имя
    put('agentdesk-prod-evil/agentdesk-agentdesk-20990101T000000Z.sql.gz.age');    // соседний prefix
    put('agentdesk-prod/agentdesk-agentdesk_x-20990101T000000Z.sql.gz.age');       // БД с похожим префиксом
    const id = path.join(root, 'identity.txt'); fs.writeFileSync(id, 'mock-identity');
    const r = restore(offsite({ RESTORE_PGHOST: 'restore-host.test.invalid', RESTORE_PGUSER: 'u' }),
      '--source', 's3:latest', '--source-db', 'agentdesk', '--age-identity', id, '--target-db', 'restore_s3', '--execute');
    expect(r.stderr).toContain('RESTORE VERIFIED'); expect(r.status).toBe(0); expect(r.stderr).not.toContain('20990101');
    // если подходящих нет — отказ, а не «ближайший похожий»
    const r2 = restore(offsite({ RESTORE_PGHOST: 'restore-host.test.invalid', RESTORE_PGUSER: 'u' }),
      '--source', 's3:latest', '--source-db', 'nosuchdb', '--age-identity', id, '--target-db', 'restore_s4', '--execute');
    expect(r2.status).toBe(1); expect(r2.stderr).toContain('DOWNLOAD_FAILED');
  });

  it('s3 без --age-identity -> KEY_MISSING', () => {
    const r = restore(offsite({ RESTORE_PGHOST: 'restore-host.test.invalid', RESTORE_PGUSER: 'u' }), '--source', 's3:latest', '--source-db', 'agentdesk', '--target-db', 'restore_s3', '--execute');
    expect(r.status).toBe(2); expect(r.stderr).toContain('KEY_MISSING');
  });
});

describe('статические требования', () => {
  const files = ['lib.sh', 'agentdesk-backup.sh', 'agentdesk-restore.sh'].map((f) => read(path.join(OPS, f)));
  it('нет set -x, --no-verify-ssl и встроенных ключей', () => {
    files.forEach((t) => {
      expect(t).not.toMatch(/set\s+-[a-z]*x/); expect(t).not.toContain('--no-verify-ssl');
      expect(t).not.toMatch(/AKIA[0-9A-Z]{12}/); expect(t).not.toMatch(/AGE-SECRET-KEY-1[0-9A-Z]{20}/);
    });
  });
  it('pipefail включён в обоих скриптах', () => {
    expect(files[1]).toContain('set -u -o pipefail'); expect(files[2]).toContain('set -u -o pipefail');
  });
});
