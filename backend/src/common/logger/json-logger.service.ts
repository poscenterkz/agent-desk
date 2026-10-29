import { ConsoleLogger, Injectable, LogLevel } from '@nestjs/common';

@Injectable()
export class ProductionJsonLogger extends ConsoleLogger {
  protected printMessages(
    messages: unknown[],
    context = '',
    logLevel: LogLevel = 'log',
    writeStreamType?: 'stdout' | 'stderr',
  ) {
    const stream = writeStreamType === 'stderr' ? process.stderr : process.stdout;
    const timestamp = new Date().toISOString();

    for (const message of messages) {
      let cleanMessage = typeof message === 'object' ? JSON.stringify(message) : String(message);

      // Mask potential phone numbers in log messages
      cleanMessage = cleanMessage.replace(
        /(?:\+?(\d{1,3}))?[-.\s]?\(?(\d{3})\)?[-.\s]?(\d{3})[-.\s]?(\d{2})[-.\s]?(\d{2})/g,
        '+[REDACTED_PHONE]',
      );

      const logRecord: Record<string, unknown> = {
        timestamp,
        level: logLevel,
        context: context || this.context || 'App',
        message: cleanMessage,
      };

      stream.write(JSON.stringify(logRecord) + '\n');
    }
  }

  log(message: unknown, ...optionalParams: unknown[]) {
    const { context, messages } = this.extractContext(optionalParams, message);
    this.printMessages(messages, context, 'log', 'stdout');
  }

  error(message: unknown, ...optionalParams: unknown[]) {
    const { context, messages } = this.extractContext(optionalParams, message);
    this.printMessages(messages, context, 'error', 'stderr');
  }

  warn(message: unknown, ...optionalParams: unknown[]) {
    const { context, messages } = this.extractContext(optionalParams, message);
    this.printMessages(messages, context, 'warn', 'stdout');
  }

  debug(message: unknown, ...optionalParams: unknown[]) {
    const { context, messages } = this.extractContext(optionalParams, message);
    this.printMessages(messages, context, 'debug', 'stdout');
  }

  verbose(message: unknown, ...optionalParams: unknown[]) {
    const { context, messages } = this.extractContext(optionalParams, message);
    this.printMessages(messages, context, 'verbose', 'stdout');
  }

  private extractContext(params: unknown[], initialMsg: unknown): { context: string; messages: unknown[] } {
    let context = this.context || '';
    const messages = [initialMsg];

    if (params.length > 0) {
      const lastParam = params[params.length - 1];
      if (typeof lastParam === 'string' && params.length > 1) {
        context = lastParam;
        messages.push(...params.slice(0, -1));
      } else if (typeof lastParam === 'string') {
        context = lastParam;
      } else {
        messages.push(...params);
      }
    }

    return { context, messages };
  }
}
