import { Module, Global, OnModuleDestroy, Inject, Logger } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

export const REDIS_CLIENT = 'REDIS_CLIENT';

@Global()
@Module({
  imports: [ConfigModule],
  providers: [
    {
      provide: REDIS_CLIENT,
      useFactory: (config: ConfigService) => {
        const logger = new Logger('RedisModule');
        const redisUrl = config.get<string>('REDIS_URL');
        let client: Redis;

        if (redisUrl) {
          client = new Redis(redisUrl, {
            lazyConnect: true,
            maxRetriesPerRequest: null,
          });
        } else {
          const host = config.get<string>('REDIS_HOST', 'localhost');
          const port = Number(config.get<number | string>('REDIS_PORT', 6379));
          const password = config.get<string>('REDIS_PASSWORD');

          client = new Redis({
            host,
            port,
            password: password || undefined,
            lazyConnect: true,
            maxRetriesPerRequest: null,
          });
        }

        client.connect().catch((err) => {
          logger.error(`Redis connection failed: ${err.message}`);
        });

        return client;
      },
      inject: [ConfigService],
    },
  ],
  exports: [REDIS_CLIENT],
})
export class RedisModule implements OnModuleDestroy {
  private readonly logger = new Logger(RedisModule.name);

  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  async onModuleDestroy() {
    if (this.redis && this.redis.status !== 'end') {
      try {
        await this.redis.quit();
      } catch (err: any) {
        this.logger.warn(`Error during redis.quit(): ${err.message}, disconnecting`);
        this.redis.disconnect();
      }
    }
  }
}
