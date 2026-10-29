import { plainToInstance } from 'class-transformer';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MinLength,
  validateSync,
} from 'class-validator';
import { Logger } from '@nestjs/common';

const logger = new Logger('EnvValidation');

export class EnvironmentVariables {
  @IsString({ message: 'DATABASE_URL должна быть строкой' })
  @IsNotEmpty({ message: 'DATABASE_URL обязательна для заполнения' })
  DATABASE_URL!: string;

  @IsString({ message: 'REDIS_HOST должен быть строкой' })
  @IsNotEmpty({ message: 'REDIS_HOST обязателен для заполнения' })
  REDIS_HOST!: string;

  @IsString({ message: 'JWT_SECRET должен быть строкой' })
  @MinLength(32, { message: 'JWT_SECRET должен содержать не менее 32 символов' })
  JWT_SECRET!: string;

  @IsString({ message: 'APP_ENCRYPTION_KEY_HEX должен быть строкой' })
  @Matches(/^[0-9a-fA-F]{64}$/, {
    message: 'APP_ENCRYPTION_KEY_HEX должен состоять ровно из 64 hex-символов (32 байта)',
  })
  APP_ENCRYPTION_KEY_HEX!: string;

  @IsString({ message: 'FRONTEND_URL должен быть строкой' })
  @IsNotEmpty({ message: 'FRONTEND_URL обязателен для заполнения' })
  FRONTEND_URL!: string;

  @IsOptional()
  @IsString()
  NODE_ENV?: string;

  @IsOptional()
  @IsString()
  LLM_PROVIDER?: string;

  @IsOptional()
  @IsString()
  WHATSAPP_PROVIDER?: string;

  @IsOptional()
  @IsString()
  REDIS_PASSWORD?: string;
}

export const FORBIDDEN_PROD_VALUES = {
  dbPasswords: ['nextbot_secret_password_2026', 'your_postgres_password_here'],
  redisPasswords: ['nextbot_redis_pass_2026', 'your_redis_password_here'],
  jwtSecrets: ['your_jwt_secret_min_32_chars_here'],
  encryptionKeys: ['0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'],
};

/**
 * Validates environment configuration and returns a list of error messages.
 */
export function getEnvValidationErrors(config: Record<string, unknown>): string[] {
  const validatedConfig = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });

  const errors = validateSync(validatedConfig, { skipMissingProperties: false });
  const messages: string[] = [];

  if (errors.length > 0) {
    for (const error of errors) {
      if (error.constraints) {
        messages.push(...Object.values(error.constraints));
      }
    }
  }

  const isProd = config.NODE_ENV === 'production';

  if (isProd) {
    const dbUrl = String(config.DATABASE_URL || '');
    for (const forbidden of FORBIDDEN_PROD_VALUES.dbPasswords) {
      if (dbUrl.includes(forbidden)) {
        messages.push(
          `В продакшене запрещено использовать дефолтный пароль БД ('${forbidden}') в DATABASE_URL`,
        );
      }
    }

    const redisPassword = String(config.REDIS_PASSWORD || '');
    for (const forbidden of FORBIDDEN_PROD_VALUES.redisPasswords) {
      if (redisPassword === forbidden) {
        messages.push(
          `В продакшене запрещено использовать дефолтный пароль Redis ('${forbidden}')`,
        );
      }
    }

    const jwtSecret = String(config.JWT_SECRET || '');
    for (const forbidden of FORBIDDEN_PROD_VALUES.jwtSecrets) {
      if (jwtSecret.includes(forbidden)) {
        messages.push(
          `В продакшене запрещено использовать дефолтный JWT_SECRET ('${forbidden}')`,
        );
      }
    }

    const encKey = String(config.APP_ENCRYPTION_KEY_HEX || '');
    for (const forbidden of FORBIDDEN_PROD_VALUES.encryptionKeys) {
      if (encKey.toLowerCase() === forbidden.toLowerCase()) {
        messages.push(
          `В продакшене запрещено использовать дефолтный APP_ENCRYPTION_KEY_HEX ('${forbidden}')`,
        );
      }
    }
  }

  return messages;
}

/**
 * Validates environment variables during NestJS startup.
 */
export function validateEnv(config: Record<string, unknown>): Record<string, unknown> {
  const errors = getEnvValidationErrors(config);

  if (errors.length > 0) {
    const formattedErrors = errors.map((e) => `  - ${e}`).join('\n');
    const fullMessage = `❌ Ошибки конфигурации окружения (Environment validation failed):\n${formattedErrors}`;
    logger.error(fullMessage);
    if (process.env.NODE_ENV !== 'test') {
      console.error(`\n${fullMessage}\n`);
      process.exit(1);
    }
    throw new Error(fullMessage);
  }

  if (config.NODE_ENV === 'production') {
    if (config.LLM_PROVIDER === 'mock') {
      logger.warn('⚠️ ВНИМАНИЕ: Запуск в продакшене с LLM_PROVIDER=mock (мок-модель ответов)');
    }
    if (config.WHATSAPP_PROVIDER === 'mock') {
      logger.warn('⚠️ ВНИМАНИЕ: Запуск в продакшене с WHATSAPP_PROVIDER=mock (мок-провайдер WhatsApp)');
    }
  }

  return config;
}
