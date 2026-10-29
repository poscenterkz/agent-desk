import { Controller, Get, HttpException, HttpStatus, Inject } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { REDIS_CLIENT } from '../redis/redis.module';
import Redis from 'ioredis';

export interface HealthResponse {
  status: 'ok' | 'degraded';
  db: boolean;
  redis: boolean;
  version: string;
  uptimeSec: number;
}

@Controller('api/health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  @Get()
  async check(): Promise<HealthResponse> {
    const dbPromise = this.checkDb();
    const redisPromise = this.checkRedis();

    const [db, redis] = await Promise.all([dbPromise, redisPromise]);

    const status: 'ok' | 'degraded' = db && redis ? 'ok' : 'degraded';
    const payload: HealthResponse = {
      status,
      db,
      redis,
      version: '1.0.0',
      uptimeSec: Math.floor(process.uptime()),
    };

    if (status === 'degraded') {
      throw new HttpException(payload, HttpStatus.SERVICE_UNAVAILABLE);
    }

    return payload;
  }

  private async checkDb(): Promise<boolean> {
    let timeoutId: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.prisma.$queryRawUnsafe('SELECT 1'),
        new Promise((_, reject) => {
          timeoutId = setTimeout(() => reject(new Error('DB health check timeout')), 2000);
        }),
      ]);
      return true;
    } catch {
      return false;
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  }

  private async checkRedis(): Promise<boolean> {
    let timeoutId: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.redis.ping(),
        new Promise((_, reject) => {
          timeoutId = setTimeout(() => reject(new Error('Redis health check timeout')), 2000);
        }),
      ]);
      return true;
    } catch {
      return false;
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  }
}
