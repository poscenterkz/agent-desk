import { NestFactory } from '@nestjs/core';
import { ValidationPipe, Logger } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import * as cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { ProductionJsonLogger } from './common/logger/json-logger.service';

const initialPort = process.env.PORT;

async function bootstrap() {
  const isProd = process.env.NODE_ENV === 'production';
  const customLogger = isProd ? new ProductionJsonLogger() : undefined;

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: customLogger,
  });

  const logger = new Logger('Bootstrap');

  app.enableShutdownHooks();

  app.use(helmet());
  app.set('trust proxy', 1);

  app.useBodyParser('json', { limit: '2mb' });
  app.useBodyParser('urlencoded', { limit: '2mb', extended: true });

  app.use(cookieParser());

  const frontendUrl = process.env.FRONTEND_URL;
  let corsOrigin: any = true;
  if (isProd && frontendUrl) {
    corsOrigin = frontendUrl.includes(',')
      ? frontendUrl.split(',').map((u) => u.trim())
      : frontendUrl;
  }

  app.enableCors({
    origin: corsOrigin,
    credentials: true,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: false,
    }),
  );

  // Application bootstrap
  const port = initialPort || process.env.PORT || 4000;
  await app.listen(port);
  logger.log(`NextBot MVP Backend running on http://localhost:${port}`);
}

bootstrap();
