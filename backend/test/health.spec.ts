import { HealthController, HealthResponse } from '../src/modules/health/health.controller';
import { HttpException, HttpStatus } from '@nestjs/common';
import { getEnvValidationErrors } from '../src/config/env.validation';

describe('HealthController and Environment Validation', () => {
  let controller: HealthController;
  let prismaMock: any;
  let redisMock: any;

  beforeEach(() => {
    prismaMock = {
      $queryRawUnsafe: jest.fn().mockResolvedValue([{ 1: 1 }]),
    };
    redisMock = {
      ping: jest.fn().mockResolvedValue('PONG'),
    };
    controller = new HealthController(prismaMock, redisMock);
  });

  describe('GET /api/health', () => {
    it('should return 200 and status ok when both db and redis are healthy', async () => {
      const res: HealthResponse = await controller.check();

      expect(res.status).toBe('ok');
      expect(res.db).toBe(true);
      expect(res.redis).toBe(true);
      expect(res.version).toBe('1.0.0');
      expect(typeof res.uptimeSec).toBe('number');
      expect(prismaMock.$queryRawUnsafe).toHaveBeenCalledWith('SELECT 1');
      expect(redisMock.ping).toHaveBeenCalled();
    });

    it('should throw 503 and status degraded when db check fails', async () => {
      prismaMock.$queryRawUnsafe.mockRejectedValue(new Error('DB Connection Refused'));

      try {
        await controller.check();
        fail('Should have thrown HttpException');
      } catch (err: any) {
        expect(err).toBeInstanceOf(HttpException);
        expect(err.getStatus()).toBe(HttpStatus.SERVICE_UNAVAILABLE);
        const response = err.getResponse();
        expect(response.status).toBe('degraded');
        expect(response.db).toBe(false);
        expect(response.redis).toBe(true);
      }
    });

    it('should throw 503 and status degraded when redis check fails', async () => {
      redisMock.ping.mockRejectedValue(new Error('Redis Timeout'));

      try {
        await controller.check();
        fail('Should have thrown HttpException');
      } catch (err: any) {
        expect(err).toBeInstanceOf(HttpException);
        expect(err.getStatus()).toBe(HttpStatus.SERVICE_UNAVAILABLE);
        const response = err.getResponse();
        expect(response.status).toBe('degraded');
        expect(response.db).toBe(true);
        expect(response.redis).toBe(false);
      }
    });

    it('should throw 503 and status degraded when both fail', async () => {
      prismaMock.$queryRawUnsafe.mockRejectedValue(new Error('DB Down'));
      redisMock.ping.mockRejectedValue(new Error('Redis Down'));

      try {
        await controller.check();
        fail('Should have thrown HttpException');
      } catch (err: any) {
        expect(err).toBeInstanceOf(HttpException);
        expect(err.getStatus()).toBe(HttpStatus.SERVICE_UNAVAILABLE);
        const response = err.getResponse();
        expect(response.status).toBe('degraded');
        expect(response.db).toBe(false);
        expect(response.redis).toBe(false);
      }
    });
  });

  describe('Environment Validation (env.validation.ts)', () => {
    const validConfig = {
      DATABASE_URL: 'postgresql://prod_user:strong_custom_pass@postgres:5432/app_db',
      REDIS_HOST: 'redis-prod',
      JWT_SECRET: 'super_secret_jwt_key_that_is_at_least_32_characters_long',
      APP_ENCRYPTION_KEY_HEX: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcde0',
      FRONTEND_URL: 'https://agentdesk.example.com',
      NODE_ENV: 'production',
    };

    it('should pass validation when all required env vars are present and valid', () => {
      const errors = getEnvValidationErrors(validConfig);
      expect(errors).toHaveLength(0);
    });

    it('should fail when required variables are missing', () => {
      const errors = getEnvValidationErrors({});
      expect(errors.length).toBeGreaterThanOrEqual(5);
      expect(errors.some((e) => e.includes('DATABASE_URL'))).toBe(true);
      expect(errors.some((e) => e.includes('REDIS_HOST'))).toBe(true);
      expect(errors.some((e) => e.includes('JWT_SECRET'))).toBe(true);
      expect(errors.some((e) => e.includes('APP_ENCRYPTION_KEY_HEX'))).toBe(true);
      expect(errors.some((e) => e.includes('FRONTEND_URL'))).toBe(true);
    });

    it('should fail when JWT_SECRET is less than 32 characters', () => {
      const errors = getEnvValidationErrors({
        ...validConfig,
        JWT_SECRET: 'too_short_secret',
      });
      expect(errors.some((e) => e.includes('32'))).toBe(true);
    });

    it('should fail when APP_ENCRYPTION_KEY_HEX is not 64 hex characters', () => {
      const errorsShort = getEnvValidationErrors({
        ...validConfig,
        APP_ENCRYPTION_KEY_HEX: 'not_64_hex',
      });
      expect(errorsShort.some((e) => e.includes('64 hex'))).toBe(true);

      const errorsNonHex = getEnvValidationErrors({
        ...validConfig,
        APP_ENCRYPTION_KEY_HEX: 'g'.repeat(64),
      });
      expect(errorsNonHex.some((e) => e.includes('64 hex'))).toBe(true);
    });

    it('should reject default database password in production', () => {
      const errors = getEnvValidationErrors({
        ...validConfig,
        DATABASE_URL: 'postgresql://nextbot_admin:nextbot_secret_password_2026@postgres:5432/db',
      });
      expect(errors.some((e) => e.includes('дефолтный пароль БД'))).toBe(true);
    });

    it('should reject default Redis password in production', () => {
      const errors = getEnvValidationErrors({
        ...validConfig,
        REDIS_PASSWORD: 'nextbot_redis_pass_2026',
      });
      expect(errors.some((e) => e.includes('дефолтный пароль Redis'))).toBe(true);
    });

    it('should reject default JWT_SECRET in production', () => {
      const errors = getEnvValidationErrors({
        ...validConfig,
        JWT_SECRET: 'your_jwt_secret_min_32_chars_here',
      });
      expect(errors.some((e) => e.includes('дефолтный JWT_SECRET'))).toBe(true);
    });

    it('should reject default APP_ENCRYPTION_KEY_HEX in production', () => {
      const errors = getEnvValidationErrors({
        ...validConfig,
        APP_ENCRYPTION_KEY_HEX: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      });
      expect(errors.some((e) => e.includes('дефолтный APP_ENCRYPTION_KEY_HEX'))).toBe(true);
    });
  });
});
