import { Injectable, NotFoundException, BadGatewayException, ConflictException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { WhatsAppService } from '../whatsapp/whatsapp.service';
import { OrchestratorQueueService } from '../orchestrator/orchestrator-queue.service';

@Injectable()
export class DialogsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly whatsappService: WhatsAppService,
    private readonly queueService: OrchestratorQueueService,
  ) {}

  async listDialogs(organizationId: string, agentId?: string) {
    return this.prisma.dialog.findMany({
      where: {
        organizationId,
        ...(agentId ? { agentId } : {}),
      },
      include: {
        agent: {
          select: { id: true, name: true },
        },
        messages: {
          take: 1,
          orderBy: { createdAt: 'desc' },
        },
      },
      orderBy: { lastMessageAt: 'desc' },
    });
  }

  async getDialogMessages(dialogId: string, organizationId: string) {
    const dialog = await this.prisma.dialog.findFirst({
      where: { id: dialogId, organizationId },
    });

    if (!dialog) {
      throw new NotFoundException(`Dialog not found: ${dialogId}`);
    }

    return this.prisma.message.findMany({
      where: { dialogId },
      orderBy: { createdAt: 'asc' },
    });
  }

  async sendOperatorMessage(
    dialogId: string,
    organizationId: string,
    text: string,
    pauseAi?: boolean,
  ) {
    const dialog = await this.prisma.dialog.findFirst({
      where: { id: dialogId, organizationId },
      include: { agent: true },
    });

    if (!dialog) {
      throw new NotFoundException(`Dialog not found: ${dialogId}`);
    }

    if (dialog.isBanned) {
      throw new ConflictException('Клиент заблокирован');
    }

    // Determine pause behavior from agent.pauseConfig, keywordConfig, and optional parameter
    const pauseConfig = dialog.agent?.pauseConfig as any;
    const keywordConfig = dialog.agent?.keywordConfig as any;

    // Check if operator message contains any resumePhrases
    const resumePhrases = (keywordConfig?.resumePhrases as string[]) || [];
    const hasResumePhrase = resumePhrases.some(
      (phrase) => phrase && text.toLowerCase().includes(phrase.toLowerCase().trim()),
    );

    let shouldPause = false;
    let shouldUnpause = false;

    if (hasResumePhrase) {
      // Resume phrase in operator message removes pause and prevents pause by userIntervention
      shouldUnpause = true;
    } else if (pauseAi === true) {
      // Explicit pauseAi: true always pauses without regard to ignoreFirstMessage or exemptionPhrases
      shouldPause = true;
    } else if (pauseAi === false) {
      // Explicit pauseAi: false never pauses, even if userIntervention is true
      shouldPause = false;
    } else {
      // pauseAi is undefined: auto-logic based on pauseConfig
      const userIntervention = Boolean(pauseConfig?.userIntervention || pauseConfig?.user_intervention);
      let basePause = userIntervention;

      if (basePause) {
        // Check ignoreFirstMessage: first operator message in dialog does not trigger pause
        if (pauseConfig?.ignoreFirstMessage) {
          const priorOperatorMsg = dialog.lastOperatorMessageAt
            ? true
            : await this.prisma.message.findFirst({
                where: { dialogId, senderType: 'OPERATOR' },
              });
          if (!priorOperatorMsg) {
            basePause = false;
          }
        }

        // Check exemptionPhrases: case-insensitive substring containment
        const exemptionPhrases = (pauseConfig?.exemptionPhrases as string[]) || [];
        if (
          basePause &&
          exemptionPhrases.some(
            (phrase) => phrase && text.toLowerCase().includes(phrase.toLowerCase().trim()),
          )
        ) {
          basePause = false;
        }
      }

      shouldPause = basePause;
    }

    // 1. Create message from operator with status PENDING
    const message = await this.prisma.message.create({
      data: {
        dialogId,
        direction: 'OUTBOUND',
        senderType: 'OPERATOR',
        content: text,
        status: 'PENDING',
      },
    });

    // 2. Update dialog state & cancel pending outbound jobs if pausing / unpausing
    const now = new Date();
    let nextIsPaused = dialog.isPaused;
    let nextPausedAt = dialog.pausedAt;
    let nextPauseReason = dialog.pauseReason;

    if (shouldUnpause) {
      nextIsPaused = false;
      nextPausedAt = null;
      nextPauseReason = null;
      await this.queueService.cancelResumeJob(dialogId);
    } else if (shouldPause) {
      nextIsPaused = true;
      nextPausedAt = now;
      nextPauseReason = 'OPERATOR_INTERVENTION';
    }

    await this.prisma.dialog.update({
      where: { id: dialogId },
      data: {
        lastMessageAt: now,
        lastOperatorMessageAt: now,
        isPaused: nextIsPaused,
        pausedAt: nextPausedAt,
        pauseReason: nextPauseReason,
      },
    });

    if (shouldPause) {
      await this.prisma.outboundJob.updateMany({
        where: { dialogId, status: 'PENDING' },
        data: { status: 'CANCELLED' },
      });

      // Schedule auto-resume job if configured
      const autoResumeHours = Number(pauseConfig?.autoResumeHours ?? pauseConfig?.interval_hours ?? 0);
      if (autoResumeHours > 0) {
        const delayMs = Math.round(autoResumeHours * 3600000);
        await this.queueService.scheduleResumeJob(dialogId, now, delayMs);
      }
    }

    // 3. Dispatch to WhatsApp recipient with transaction semantics
    try {
      await this.whatsappService.sendMessage(dialog.agentId, dialog.clientPhone, text);
      return await this.prisma.message.update({
        where: { id: message.id },
        data: { status: 'SENT' },
      });
    } catch (err: any) {
      await this.prisma.message.update({
        where: { id: message.id },
        data: { status: 'FAILED' },
      });
      throw new BadGatewayException(`Failed to deliver message via WhatsApp provider: ${err?.message || 'Provider error'}`);
    }
  }

  async setPauseStatus(dialogId: string, organizationId: string, isPaused: boolean) {
    const dialog = await this.prisma.dialog.findFirst({
      where: { id: dialogId, organizationId },
      include: { agent: true },
    });

    if (!dialog) {
      throw new NotFoundException(`Dialog not found: ${dialogId}`);
    }

    if (isPaused) {
      await this.prisma.outboundJob.updateMany({
        where: { dialogId, status: 'PENDING' },
        data: { status: 'CANCELLED' },
      });

      const now = new Date();
      const updated = await this.prisma.dialog.update({
        where: { id: dialogId },
        data: {
          isPaused: true,
          pausedAt: now,
          pauseReason: 'MANUAL_OPERATOR',
        },
      });

      // Schedule auto-resume if configured
      const pauseConfig = dialog.agent?.pauseConfig as any;
      const autoResumeHours = Number(pauseConfig?.autoResumeHours ?? pauseConfig?.interval_hours ?? 0);
      if (autoResumeHours > 0) {
        const delayMs = Math.round(autoResumeHours * 3600000);
        await this.queueService.scheduleResumeJob(dialogId, now, delayMs);
      }

      return updated;
    } else {
      // Manual unpause -> cancel scheduled resume job!
      await this.queueService.cancelResumeJob(dialogId);

      return this.prisma.dialog.update({
        where: { id: dialogId },
        data: {
          isPaused: false,
          pausedAt: null,
          pauseReason: null,
        },
      });
    }
  }

  async checkAndAutoResume(dialogId: string): Promise<boolean> {
    const dialog = await this.prisma.dialog.findUnique({
      where: { id: dialogId },
      include: { agent: true },
    });

    if (!dialog || !dialog.isPaused || !dialog.pausedAt) {
      return false;
    }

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
        return true;
      }
    }

    return false;
  }

  async setBanStatus(dialogId: string, organizationId: string, isBanned: boolean) {
    const dialog = await this.prisma.dialog.findFirst({
      where: { id: dialogId, organizationId },
    });

    if (!dialog) {
      throw new NotFoundException(`Dialog not found: ${dialogId}`);
    }

    if (isBanned) {
      await this.prisma.outboundJob.updateMany({
        where: { dialogId, status: 'PENDING' },
        data: { status: 'CANCELLED' },
      });
    }

    return this.prisma.dialog.update({
      where: { id: dialogId },
      data: { isBanned },
    });
  }

  async getFunctionCalls(dialogId: string, organizationId: string) {
    const dialog = await this.prisma.dialog.findFirst({
      where: { id: dialogId, organizationId },
    });
    if (!dialog) {
      throw new NotFoundException(`Dialog not found: ${dialogId}`);
    }

    return this.prisma.functionCall.findMany({
      where: { dialogId },
      orderBy: { createdAt: 'asc' },
    });
  }
}
