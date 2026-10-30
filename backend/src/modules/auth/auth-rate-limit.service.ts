import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import Redis from 'ioredis';
import { REDIS_CLIENT } from '../redis/redis.module';

export type AuthRateLimitRoute = 'login' | 'register';

export const AUTH_RATE_LIMITS: Record<AuthRateLimitRoute, { max: number; windowSeconds: number }> = {
  login: { max: 20, windowSeconds: 900 },
  register: { max: 5, windowSeconds: 3600 },
};

export const AUTH_RATE_LIMIT_REDIS_TIMEOUT_MS = 2000;
export const AUTH_UNAVAILABLE_MESSAGE = 'Вход временно недоступен. Попробуйте позже.';

// Атомарно: INCR + установка TTL, если у ключа его нет (первый запрос окна или ключ без TTL после сбоя).
// Существующий TTL не продлевается. Возвращает {счётчик, оставшиеся мс}.
const CONSUME_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return {count, ttl}
`;

export interface AuthRateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

export function normalizeIp(ip: string | undefined | null): string {
  if (!ip) return 'unknown';
  let value = ip.trim().toLowerCase();
  if (!value) return 'unknown';
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(value);
  if (mapped) value = mapped[1];
  return value;
}

@Injectable()
export class AuthRateLimitService {
  private readonly logger = new Logger(AuthRateLimitService.name);

  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  async consume(route: AuthRateLimitRoute, ip: string | undefined | null): Promise<AuthRateLimitResult> {
    const { max, windowSeconds } = AUTH_RATE_LIMITS[route];
    const key = `auth-rate-limit:${route}:${normalizeIp(ip)}`;

    let count: number;
    let ttlMs: number;
    try {
      const raw = await this.withTimeout(
        this.redis.eval(CONSUME_SCRIPT, 1, key, String(windowSeconds * 1000)) as Promise<[number, number]>,
      );
      count = Number(raw[0]);
      ttlMs = Number(raw[1]);
      if (!Number.isFinite(count) || !Number.isFinite(ttlMs)) throw new Error('unexpected Redis reply');
    } catch (err) {
      this.logger.error(`Auth rate limit unavailable: ${(err as Error).message}`);
      throw new ServiceUnavailableException(AUTH_UNAVAILABLE_MESSAGE);
    }

    if (count <= max) return { allowed: true, retryAfterSeconds: 0 };
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(ttlMs / 1000)) };
  }

  private withTimeout<T>(promise: Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`Redis timeout after ${AUTH_RATE_LIMIT_REDIS_TIMEOUT_MS} ms`)),
        AUTH_RATE_LIMIT_REDIS_TIMEOUT_MS,
      );
      // Оба исхода обрабатываются здесь, поэтому поздний отказ Redis не станет unhandled rejection.
      promise.then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (err) => {
          clearTimeout(timer);
          reject(err);
        },
      );
    });
  }
}
