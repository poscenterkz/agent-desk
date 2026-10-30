import { ChildProcess, spawn } from 'child_process';
import { readFileSync } from 'fs';
import { join } from 'path';
import { gzipSync } from 'zlib';

// Smoke/robustness-проверка после обновления body-parser до 1.20.9 (адресует GHSA-27r3-jxmh-p828 по upstream
// advisory). Это НЕ доказанное воспроизведение уязвимости: на нашем наборе запросов старая версия 1.20.4
// тоже не падала (см. раздел «Падение старой версии» в отчёте этапа 24.1) — обновление сделано по advisory
// и смене версии, а не по подтверждённому локальному PoC. Тест проверяет настоящий HTTP-парсер в отдельном
// процессе на динамическом порту, без :4000, общих Redis/БД, LLM и WhatsApp.
describe('body-parser smoke/robustness (не воспроизведённая регрессия GHSA-27r3-jxmh-p828)', () => {
  jest.setTimeout(60000);

  let child: ChildProcess;
  let base: string;
  let exited: { code: number | null; signal: string | null } | null = null;
  let stderr = '';

  beforeAll(async () => {
    child = spawn(
      process.execPath,
      ['-r', 'ts-node/register/transpile-only', join(__dirname, 'fixtures', 'body-parser-server.ts')],
      { cwd: join(__dirname, '..'), env: { PATH: process.env.PATH, NODE_ENV: 'test' }, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    child.stderr!.on('data', (chunk) => (stderr += chunk.toString()));
    child.on('exit', (code, signal) => (exited = { code, signal }));
    const port = await new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`child did not start: ${stderr}`)), 45000);
      let buf = '';
      child.stdout!.on('data', (chunk) => {
        buf += chunk.toString();
        const m = /PORT=(\d+)/.exec(buf);
        if (m) {
          clearTimeout(timer);
          resolve(Number(m[1]));
        }
      });
      child.on('exit', () => {
        clearTimeout(timer);
        reject(new Error(`child exited early: ${stderr}`));
      });
    });
    base = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    if (child && exited === null) {
      child.kill('SIGKILL');
      await new Promise((resolve) => child.once('exit', resolve));
    }
  });

  const health = () => fetch(`${base}/api/health`, { signal: AbortSignal.timeout(5000) });
  const postRaw = (body: Buffer | string, headers: Record<string, string>) =>
    fetch(`${base}/echo`, {
      method: 'POST',
      body: typeof body === 'string' ? body : new Uint8Array(body),
      headers,
      signal: AbortSignal.timeout(10000),
    });
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  it('сервер отвечает до атаки', async () => {
    expect((await health()).status).toBe(200);
  });

  it('smoke: gzip-фрейм с хвостовыми байтами не завершает процесс; health отвечает позже', async () => {
    const payload = Buffer.concat([gzipSync(Buffer.from('{"a":1}')), Buffer.from([0, 1, 2, 3, 4, 5, 6, 7])]);
    for (let i = 0; i < 2; i++) {
      // Статус первого ответа не фиксируем: допустима и успешная обработка, и 4xx; важно, что процесс жив.
      await postRaw(payload, { 'content-type': 'application/json', 'content-encoding': 'gzip' }).catch(() => undefined);
      await sleep(500);
      expect(exited).toBeNull();
      expect((await health()).status).toBe(200);
    }
    expect(stderr).not.toMatch(/Unhandled|uncaught|Error:/i);
  });

  it('обычный JSON работает', async () => {
    const res = await postRaw('{"a":{"b":[1,2]}}', { 'content-type': 'application/json' });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ body: { a: { b: [1, 2] } } });
  });

  it('корректный gzip JSON работает', async () => {
    const res = await postRaw(gzipSync(Buffer.from('{"x":"привет"}')), {
      'content-type': 'application/json',
      'content-encoding': 'gzip',
    });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ body: { x: 'привет' } });
  });

  it('вложенный urlencoded (extended) работает', async () => {
    const res = await postRaw('user[name]=Ann&user[tags][]=a&user[tags][]=b', {
      'content-type': 'application/x-www-form-urlencoded',
    });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ body: { user: { name: 'Ann', tags: ['a', 'b'] } } });
  });

  it('JSON больше 2 МБ даёт 413', async () => {
    const big = JSON.stringify({ text: 'x'.repeat(2 * 1024 * 1024 + 1024) });
    const res = await postRaw(big, { 'content-type': 'application/json' });
    expect(res.status).toBe(413);
    expect((await health()).status).toBe(200);
  });

  it('src/main.ts использует те же опции парсеров, что и дочерний сервер', () => {
    const main = readFileSync(join(__dirname, '..', 'src', 'main.ts'), 'utf8');
    expect(main).toContain("app.useBodyParser('json', { limit: '2mb' });");
    expect(main).toContain("app.useBodyParser('urlencoded', { limit: '2mb', extended: true });");
    expect(main).not.toContain('inflate');
  });
});
