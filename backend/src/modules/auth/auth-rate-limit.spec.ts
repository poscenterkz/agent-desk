import { INestApplication } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import { AddressInfo } from 'net';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AuthRateLimitGuard } from './auth-rate-limit.guard';
import { AuthRateLimitService, normalizeIp } from './auth-rate-limit.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { REDIS_CLIENT } from '../redis/redis.module';

// Эмулирует семантику Lua-скрипта: INCR, затем PEXPIRE только если у ключа нет TTL.
class FakeRedis {
  now = 1_000_000;
  keys = new Map<string, { count: number; expiresAt: number | null }>();
  evalCalls: any[][] = [];
  failWith: Error | null = null;
  hang = false;

  async eval(_script: string, _n: number, key: string, windowMs: string): Promise<[number, number]> {
    this.evalCalls.push([key, windowMs]);
    if (this.failWith) throw this.failWith;
    if (this.hang) return new Promise(() => undefined);
    let entry = this.keys.get(key);
    if (entry && entry.expiresAt !== null && entry.expiresAt <= this.now) entry = undefined;
    if (!entry) entry = { count: 0, expiresAt: null };
    entry.count += 1;
    if (entry.expiresAt === null) entry.expiresAt = this.now + Number(windowMs);
    this.keys.set(key, entry);
    return [entry.count, entry.expiresAt - this.now];
  }
}

describe('Auth rate limit', () => {
  let app: NestExpressApplication;
  let redis: FakeRedis;
  let auth: { register: jest.Mock; login: jest.Mock; refresh: jest.Mock; logout: jest.Mock };
  let base: string;

  beforeEach(async () => {
    redis = new FakeRedis();
    auth = {
      register: jest.fn().mockResolvedValue({ ok: 'register' }),
      login: jest.fn().mockResolvedValue({ ok: 'login' }),
      refresh: jest.fn().mockResolvedValue({ ok: 'refresh' }),
      logout: jest.fn().mockResolvedValue(undefined),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        AuthRateLimitService,
        AuthRateLimitGuard,
        { provide: REDIS_CLIENT, useValue: redis },
        { provide: AuthService, useValue: auth },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    app.set('trust proxy', 1);
    app.use(cookieParser());
    await app.listen(0);
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    await (app as INestApplication).close();
  });

  const post = (path: string, headers: Record<string, string> = {}) =>
    fetch(`${base}/api/auth/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ email: 'a@b.kz', password: 'secret123' }),
    });

  it('login: 20 запросов проходят, 21-й получает 429', async () => {
    for (let i = 0; i < 20; i++) expect((await post('login')).status).toBe(201);
    const res = await post('login');
    expect(res.status).toBe(429);
    expect(auth.login).toHaveBeenCalledTimes(20);
  });

  it('register: 5 проходят, 6-й получает 429', async () => {
    for (let i = 0; i < 5; i++) expect((await post('register')).status).toBe(201);
    expect((await post('register')).status).toBe(429);
    expect(auth.register).toHaveBeenCalledTimes(5);
  });

  it('429: Retry-After положителен и равен retryAfterSeconds в JSON, тело по контракту', async () => {
    for (let i = 0; i < 5; i++) await post('register');
    redis.now += 1_000_500; // осталось 2599.5 c
    const res = await post('register');
    expect(res.status).toBe(429);
    const body = await res.json();
    expect(body).toEqual({
      statusCode: 429,
      message: 'Слишком много попыток. Попробуйте позже.',
      retryAfterSeconds: 2600,
    });
    expect(res.headers.get('retry-after')).toBe('2600');
  });

  it('заблокированный запрос не вызывает AuthService', async () => {
    for (let i = 0; i < 6; i++) await post('register');
    expect(auth.register).toHaveBeenCalledTimes(5);
    expect(auth.login).not.toHaveBeenCalled();
  });

  it('маршруты независимы', async () => {
    for (let i = 0; i < 6; i++) await post('register');
    expect((await post('login')).status).toBe(201);
  });

  it('IP независимы (через req.ip с trust proxy 1)', async () => {
    for (let i = 0; i < 6; i++) await post('register', { 'x-forwarded-for': '10.0.0.1' });
    expect((await post('register', { 'x-forwarded-for': '10.0.0.1' })).status).toBe(429);
    expect((await post('register', { 'x-forwarded-for': '10.0.0.2' })).status).toBe(201);
  });

  it('подставленный X-Forwarded-For слева не обходит лимит (используется req.ip)', async () => {
    // trust proxy 1: берётся последний адрес цепочки, добавленный доверенным прокси
    for (let i = 0; i < 6; i++) await post('register', { 'x-forwarded-for': `1.1.1.${i}, 9.9.9.9` });
    expect((await post('register', { 'x-forwarded-for': '2.2.2.2, 9.9.9.9' })).status).toBe(429);
    const keys = redis.evalCalls.map((c) => c[0]);
    expect(new Set(keys)).toEqual(new Set(['auth-rate-limit:register:9.9.9.9']));
  });

  it('после окна счётчик сбрасывается; повторные запросы TTL не продлевают', async () => {
    for (let i = 0; i < 20; i++) await post('login');
    redis.now += 600_000;
    const blocked = await post('login');
    expect(blocked.status).toBe(429);
    expect((await blocked.json()).retryAfterSeconds).toBe(300); // 900 − 600, а не 900
    redis.now += 300_000;
    expect((await post('login')).status).toBe(201);
  });

  it('Redis упал → 503, AuthService не вызывается', async () => {
    redis.failWith = new Error('ECONNREFUSED');
    for (const route of ['login', 'register']) {
      const res = await post(route);
      expect(res.status).toBe(503);
      expect((await res.json()).message).toBe('Вход временно недоступен. Попробуйте позже.');
    }
    expect(auth.login).not.toHaveBeenCalled();
    expect(auth.register).not.toHaveBeenCalled();
  });

  it('Redis завис → 503 не позже ~2 с, запрос не пропускается', async () => {
    redis.hang = true;
    const started = Date.now();
    const res = await post('login');
    const elapsed = Date.now() - started;
    expect(res.status).toBe(503);
    expect(elapsed).toBeGreaterThanOrEqual(1900);
    expect(elapsed).toBeLessThan(3500);
    expect(auth.login).not.toHaveBeenCalled();
  });

  it('refresh и logout не ограничиваются и не трогают Redis', async () => {
    for (let i = 0; i < 30; i++) {
      expect((await post('refresh')).status).toBe(200);
      expect((await post('logout')).status).toBe(204);
    }
    expect(redis.evalCalls).toHaveLength(0);
    expect(auth.refresh).toHaveBeenCalledTimes(30);
    expect(auth.logout).toHaveBeenCalledTimes(30);
  });
});

describe('normalizeIp / ключ Redis', () => {
  it('IPv4-mapped IPv6 и обычный IPv4 дают один ключ', async () => {
    const redis = new FakeRedis();
    const svc = new AuthRateLimitService(redis as any);
    await svc.consume('login', '::ffff:203.0.113.7');
    await svc.consume('login', '203.0.113.7');
    expect(redis.evalCalls.map((c) => c[0])).toEqual([
      'auth-rate-limit:login:203.0.113.7',
      'auth-rate-limit:login:203.0.113.7',
    ]);
    expect(redis.keys.get('auth-rate-limit:login:203.0.113.7')!.count).toBe(2);
  });

  it('отсутствующий IP → общий резервный ключ, а не обход лимита', async () => {
    const redis = new FakeRedis();
    const svc = new AuthRateLimitService(redis as any);
    for (let i = 0; i < 5; i++) expect((await svc.consume('register', undefined)).allowed).toBe(true);
    expect((await svc.consume('register', '')).allowed).toBe(false);
    expect(normalizeIp(undefined)).toBe('unknown');
  });

  it('IPv6 приводится к нижнему регистру', () => {
    expect(normalizeIp('2A00:5DA0::1')).toBe('2a00:5da0::1');
  });

  it('позднее отклонение зависшего Redis не создаёт unhandled rejection', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
    try {
      let rejectLate!: (e: Error) => void;
      const redis = { eval: () => new Promise((_, rej) => (rejectLate = rej)) };
      const svc = new AuthRateLimitService(redis as any);
      const unhandled = jest.fn();
      process.on('unhandledRejection', unhandled);
      const p = svc.consume('login', '1.2.3.4');
      const assertion = expect(p).rejects.toMatchObject({ status: 503 });
      await jest.advanceTimersByTimeAsync(2000);
      await assertion;
      rejectLate(new Error('late'));
      await jest.advanceTimersByTimeAsync(10);
      await new Promise((r) => setImmediate(r));
      process.off('unhandledRejection', unhandled);
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });
});
