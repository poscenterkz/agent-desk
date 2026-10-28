import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

export interface PreSendValidationResult {
  canSend: boolean;
  reason?: 'DIALOG_PAUSED' | 'OPERATOR_INTERVENED' | 'DIALOG_CLOSED' | 'VALID';
}

@Injectable()
export class PreSendValidatorService {
  private readonly logger = new Logger(PreSendValidatorService.name);

  constructor(private readonly prisma: PrismaService) {}

  async validateBeforeSend(dialogId: string, jobCreatedAt: Date): Promise<PreSendValidationResult> {
    const dialog = await this.prisma.dialog.findUnique({
      where: { id: dialogId },
      include: {
        agent: true,
        messages: {
          where: {
            senderType: 'OPERATOR',
            createdAt: { gt: jobCreatedAt },
          },
          take: 1,
        },
      },
    });

    if (!dialog) {
      return { canSend: false, reason: 'DIALOG_CLOSED' };
    }

    // Check auto-resume if dialog is paused
    if (dialog.isPaused && dialog.pausedAt) {
      const pauseConfig = dialog.agent?.pauseConfig as any;
      const autoResumeHours = Number(pauseConfig?.autoResumeHours ?? pauseConfig?.interval_hours ?? 0);
      if (autoResumeHours > 0) {
        const elapsedMs = Date.now() - new Date(dialog.pausedAt).getTime();
        const thresholdMs = autoResumeHours * 60 * 60 * 1000;
        if (elapsedMs >= thresholdMs) {
          await this.prisma.dialog.update({
            where: { id: dialogId },
            data: {
              isPaused: false,
              pausedAt: null,
              pauseReason: null,
            },
          });
          dialog.isPaused = false;
        }
      }
    }

    if (dialog.isPaused) {
      this.logger.warn(`Dispatch aborted: Dialog ${dialogId} was paused by operator`);
      return { canSend: false, reason: 'DIALOG_PAUSED' };
    }

    if (dialog.messages.length > 0) {
      this.logger.warn(`Dispatch aborted: Operator intervened in dialog ${dialogId} after generation started`);
      return { canSend: false, reason: 'OPERATOR_INTERVENED' };
    }

    return { canSend: true, reason: 'VALID' };
  }
}
