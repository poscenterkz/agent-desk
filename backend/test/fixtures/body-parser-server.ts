// Дочерний процесс для test/body-parser.spec.ts: настоящий Nest + express + body-parser с теми же опциями
// JSON/urlencoded, что в src/main.ts. Без БД, Redis, LLM и WhatsApp; порт выбирается системой.
import 'reflect-metadata';
import { Body, Controller, Get, Module, Post } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';

@Controller()
class EchoController {
  @Get('api/health')
  health() {
    return { status: 'ok' };
  }

  @Post('echo')
  echo(@Body() body: unknown) {
    return { body };
  }
}

@Module({ controllers: [EchoController] })
class EchoModule {}

async function main() {
  const app = await NestFactory.create<NestExpressApplication>(EchoModule, { logger: false });
  app.set('trust proxy', 1);
  app.useBodyParser('json', { limit: '2mb' });
  app.useBodyParser('urlencoded', { limit: '2mb', extended: true });
  await app.listen(0, '127.0.0.1');
  const address = app.getHttpServer().address() as { port: number };
  process.stdout.write(`PORT=${address.port}\n`);
}

main().catch((err) => {
  process.stderr.write(`child failed: ${err && err.message}\n`);
  process.exit(1);
});
