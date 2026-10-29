import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UnrecoverableError } from 'bullmq';
import * as dns from 'dns';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { BufferService, BufferedFragment } from './buffer.service';
import { PreSendValidatorService } from './pre-send-validator.service';
import { SplittingService } from './splitting.service';
import { LimitsService } from './limits.service';
import { KnowledgeService } from '../knowledge/knowledge.service';
import { localDayStart } from '../../common/utils/day-start';
import { isWithinSchedule, nextWorkStart } from '../../common/utils/schedule';
import { LlmService, LlmConcurrencyLimitException } from '../llm/llm.service';
import { LlmError, llmErrorMessage } from '../llm/llm-error';
import { WhatsAppService } from '../whatsapp/whatsapp.service';
import { InboundMessageBus } from '../whatsapp/inbound-message.bus';
import { normalizePhone } from '../../common/utils/phone';
import {
  OrchestratorQueueService,
  BufferJobPayload,
  OutboundJobPayload,
  ResumeJobPayload,
  FollowUpJobPayload,
} from './orchestrator-queue.service';
import { LlmMessage } from '../llm/interfaces/llm-provider.interface';

export interface InboundPayload {
  agentId: string;
  senderPhone: string;
  senderName?: string;
  text: string;
  externalMessageId: string;
}

@Injectable()
export class OrchestratorService implements OnModuleInit {
  private readonly logger = new Logger(OrchestratorService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly bufferService: BufferService,
    private readonly preSendValidator: PreSendValidatorService,
    private readonly splittingService: SplittingService,
    private readonly llmService: LlmService,
    private readonly whatsappService: WhatsAppService,
    private readonly queueService: OrchestratorQueueService,
    @Optional() private readonly configService?: ConfigService,
    @Optional() private readonly limitsService?: LimitsService,
    @Optional() private readonly knowledgeService?: KnowledgeService,
    @Optional() private readonly inboundBus?: InboundMessageBus,
  ) {}

  onModuleInit() {
    this.queueService.registerBufferHandler(this.handleBufferJob.bind(this));
    this.queueService.registerOutboundHandler(this.handleOutboundJob.bind(this));
    this.queueService.registerResumeHandler(this.handleResumeJob.bind(this));
    this.queueService.registerFollowUpHandler(this.handleFollowUpJob.bind(this));

    if (this.inboundBus) {
      this.inboundBus.stream$.subscribe((msg) => {
        this.handleInboundMessage(msg).catch((err) => {
          this.logger.error(`Error handling inbound message from bus: ${err?.message}`);
        });
      });
    }
  }

  /**
   * Main entry point for inbound messages from any provider (Mock, Baileys, WABA)
   */
  async handleInboundMessage(payload: InboundPayload): Promise<{ status: string; dialogId?: string; reply?: string }> {
    const { agentId, senderName, text, externalMessageId } = payload;
    const senderPhone = normalizePhone(payload.senderPhone) || payload.senderPhone;

    // 1. Fetch Agent
    const agent = await this.prisma.agent.findUnique({
      where: { id: agentId },
      include: {
        connections: true,
      },
    });

    if (!agent) {
      this.logger.error(`Agent not found: ${agentId}`);
      return { status: 'AGENT_NOT_FOUND' };
    }

    if (!agent.isActive) {
      this.logger.log(`Agent ${agentId} is disabled; ignoring message`);
      return { status: 'AGENT_INACTIVE' };
    }

    // 2. Durable PostgreSQL Idempotency & Stalled Recovery Check (Item 3)
    const existingDedup = await this.prisma.inboundDeduplication.findUnique({
      where: {
        organizationId_channelType_externalMessageId: {
          organizationId: agent.organizationId,
          channelType: 'whatsapp',
          externalMessageId,
        },
      },
    });

    if (existingDedup) {
      const isProcessed = existingDedup.status === 'PROCESSED';
      const ageMs = Date.now() - existingDedup.receivedAt.getTime();
      const isStalled = existingDedup.status === 'RECEIVED' && ageMs > 60000;

      if (!isStalled) {
        this.logger.warn(
          `Deduplicated inbound message: ${externalMessageId} (status: ${existingDedup.status}, age: ${Math.round(ageMs / 1000)}s)`,
        );
        return { status: 'DUPLICATE_IGNORED' };
      }

      this.logger.warn(
        `Reprocessing stalled inbound message: ${externalMessageId} (age: ${Math.round(ageMs / 1000)}s > 60s)`,
      );
      await this.prisma.inboundDeduplication.update({
        where: { id: existingDedup.id },
        data: { receivedAt: new Date() },
      });
    } else {
      try {
        await this.prisma.inboundDeduplication.create({
          data: {
            organizationId: agent.organizationId,
            channelType: 'whatsapp',
            externalMessageId,
            status: 'RECEIVED',
          },
        });
      } catch (err: any) {
        if (err.code === 'P2002') {
          this.logger.warn(`Deduplicated inbound message race condition: ${externalMessageId}`);
          return { status: 'DUPLICATE_IGNORED' };
        }
        throw err;
      }
    }

    // Check if an existing dialog for this agent and phone is banned BEFORE upsert
    // (so that banned messages do not touch lastMessageAt or clientName)
    const existingDialog = await this.prisma.dialog.findUnique({
      where: {
        agentId_clientPhone: {
          agentId,
          clientPhone: senderPhone,
        },
      },
    });

    if (existingDialog?.isBanned) {
      this.logger.warn(`Inbound message rejected: Dialog ${existingDialog.id} is banned`);
      await this.prisma.inboundDeduplication.update({
        where: {
          organizationId_channelType_externalMessageId: {
            organizationId: agent.organizationId,
            channelType: 'whatsapp',
            externalMessageId,
          },
        },
        data: { status: 'PROCESSED' },
      });
      return { status: 'DIALOG_BANNED', dialogId: existingDialog.id };
    }

    // Reply Filter check (Stage 19 Item 19.2)
    let isFiltered = false;
    const isOverridden = existingDialog?.filterOverridden ?? false;

    if (!isOverridden) {
      const replyFilter = (agent.replyFilter as any) || { skipExistingChats: true, stopList: [] };
      const stopList = Array.isArray(replyFilter.stopList) ? replyFilter.stopList : [];
      const skipExistingChats = replyFilter.skipExistingChats ?? true;

      const normalizedSender = normalizePhone(senderPhone);
      if (stopList.some((p: string) => normalizePhone(p) === normalizedSender)) {
        isFiltered = true;
      }

      if (!isFiltered && skipExistingChats && this.prisma.whatsAppConnection && this.prisma.whatsAppKnownChat) {
        const connection = await this.prisma.whatsAppConnection.findFirst({
          where: { agentId },
        });
        if (connection) {
          const knownChat = await this.prisma.whatsAppKnownChat.findUnique({
            where: {
              connectionId_phone: {
                connectionId: connection.id,
                phone: senderPhone,
              },
            },
          });
          if (knownChat) {
            isFiltered = true;
          }
        }
      }
    }

    const trimmedSenderName = senderName && senderName.trim().length > 0 ? senderName.trim() : undefined;

    // 3. Find or create Dialog using atomic upsert (Item 7)
    const dialog = await this.prisma.dialog.upsert({
      where: {
        agentId_clientPhone: {
          agentId,
          clientPhone: senderPhone,
        },
      },
      update: {
        lastMessageAt: new Date(),
        ...(trimmedSenderName ? { clientName: trimmedSenderName } : {}),
        ...(isFiltered && !existingDialog?.isPaused
          ? { isPaused: true, pauseReason: 'FILTERED', pausedAt: new Date() }
          : {}),
      },
      create: {
        organizationId: agent.organizationId,
        agentId,
        channel: 'WHATSAPP',
        externalChatId: senderPhone,
        clientPhone: senderPhone,
        clientName: trimmedSenderName || 'WhatsApp User',
        isPaused: isFiltered,
        isBanned: false,
        pauseReason: isFiltered ? 'FILTERED' : null,
        pausedAt: isFiltered ? new Date() : null,
        filterOverridden: false,
        lastMessageAt: new Date(),
      },
    });

    // Check if recipient of a recent campaign (within 72 hours) -> mark REPLIED
    if (this.prisma.campaignRecipient) {
      const seventyTwoHoursAgo = new Date(Date.now() - 72 * 3600000);
      const cleanDigits = senderPhone.replace(/\D/g, '');
      await this.prisma.campaignRecipient.updateMany({
        where: {
          OR: [
            { dialogId: dialog.id },
            { phone: senderPhone },
            { phone: cleanDigits },
            { phone: '+' + cleanDigits },
          ],
          campaign: { agentId },
          status: 'SENT',
          sentAt: { gte: seventyTwoHoursAgo },
        },
        data: {
          status: 'REPLIED',
          repliedAt: new Date(),
          dialogId: dialog.id,
        },
      }).catch(() => {});
    }

    // Inbound client message cancels any scheduled follow-up
    await this.cancelFollowUp(dialog.id);

    // Interruption check: cancel all PENDING OutboundJobs for this dialog before buffering (Stage 5 Item 2)
    await this.prisma.outboundJob.updateMany({
      where: {
        dialogId: dialog.id,
        status: 'PENDING',
      },
      data: {
        status: 'CANCELLED',
      },
    });

    // 4. Save incoming User message to database
    await this.prisma.message.create({
      data: {
        dialogId: dialog.id,
        direction: 'INBOUND',
        senderType: 'CLIENT',
        content: text,
        status: 'SENT',
      },
    });

    // Mark inbound deduplication as PROCESSED after saving client message (Item 3)
    await this.prisma.inboundDeduplication.update({
      where: {
        organizationId_channelType_externalMessageId: {
          organizationId: agent.organizationId,
          channelType: 'whatsapp',
          externalMessageId,
        },
      },
      data: { status: 'PROCESSED' },
    });

    await this.prisma.dialog.update({
      where: { id: dialog.id },
      data: {
        lastMessageAt: new Date(),
      },
    });

    if (isFiltered) {
      this.logger.log(`Dialog ${dialog.id} is filtered by replyFilter rules. Inbound saved, AI reply skipped.`);
      return { status: 'DIALOG_PAUSED', dialogId: dialog.id };
    }

    // Keyword check for stopPhrases in client message (Stage 5 Item 5)
    const keywordConfig = agent.keywordConfig as any;
    const stopPhrases = (keywordConfig?.stopPhrases as string[]) || [];
    const hasStopPhrase = stopPhrases.some(
      (phrase: string) => phrase && text.toLowerCase().includes(phrase.toLowerCase().trim()),
    );

    if (hasStopPhrase) {
      this.logger.log(`Stop phrase detected for dialog ${dialog.id}. Pausing dialog with STOP_PHRASE.`);
      await this.prisma.dialog.update({
        where: { id: dialog.id },
        data: {
          isPaused: true,
          pausedAt: new Date(),
          pauseReason: 'STOP_PHRASE',
        },
      });

      await this.prisma.outboundJob.updateMany({
        where: { dialogId: dialog.id, status: 'PENDING' },
        data: { status: 'CANCELLED' },
      });

      return { status: 'DIALOG_PAUSED', dialogId: dialog.id };
    }

    // 5. Auto-resume check if dialog was paused (Item 5)
    if (dialog.isPaused && dialog.pausedAt) {
      const pauseConfig = agent.pauseConfig as any;
      const autoResumeHours = Number(pauseConfig?.autoResumeHours ?? pauseConfig?.interval_hours ?? 0);
      if (autoResumeHours > 0) {
        const elapsedMs = Date.now() - new Date(dialog.pausedAt).getTime();
        const thresholdMs = autoResumeHours * 60 * 60 * 1000;
        if (elapsedMs >= thresholdMs) {
          await this.prisma.dialog.update({
            where: { id: dialog.id },
            data: {
              isPaused: false,
              pausedAt: null,
              pauseReason: null,
            },
          });
          dialog.isPaused = false;
          this.logger.log(`Dialog ${dialog.id} automatically resumed from pause after ${autoResumeHours}h`);
        }
      }
    }

    if (dialog.isPaused) {
      this.logger.log(`Dialog ${dialog.id} is paused; skipping AI response`);
      return { status: 'DIALOG_PAUSED', dialogId: dialog.id };
    }

    // 6. Sliding window buffering via BullMQ (Item 2 & Item 3)
    const bufferSeconds = agent.bufferSeconds ?? 0;
    if (bufferSeconds > 0) {
      const fragment: BufferedFragment = {
        messageId: externalMessageId,
        senderPhone,
        senderName,
        text,
        timestamp: Date.now(),
      };

      await this.bufferService.appendFragment(
        dialog.id,
        fragment,
        bufferSeconds,
      );

      // Reschedule BullMQ delayed job to fire at now + bufferSeconds
      await this.queueService.scheduleBufferJob(dialog.id, agent.id, bufferSeconds);
      this.logger.log(`Buffering message for dialog ${dialog.id}; sliding trigger set to ${bufferSeconds}s`);

      return { status: 'BUFFERED', dialogId: dialog.id };
    }

    // Immediate processing with dialog lock (Item 3)
    const lockToken = await this.bufferService.acquireDialogLock(dialog.id);
    if (!lockToken) {
      // Dialog is currently locked by in-flight task: buffer message and retry when lock frees
      const fragment: BufferedFragment = {
        messageId: externalMessageId,
        senderPhone,
        senderName,
        text,
        timestamp: Date.now(),
      };
      await this.bufferService.appendFragment(dialog.id, fragment, 5);
      await this.queueService.rescheduleBufferJob(dialog.id, agent.id, 0, 1000);
      return { status: 'BUFFERED', dialogId: dialog.id };
    }

    try {
      const reply = await this.generateAndDispatchReply(dialog.id, agent.id, text);
      return { status: 'PROCESSED', dialogId: dialog.id, reply };
    } catch (err: any) {
      this.logger.error(
        `Immediate processing failed for dialog ${dialog.id}: ${err.message}. Enqueuing to buffer queue for retry.`,
      );
      const fragment: BufferedFragment = {
        messageId: externalMessageId,
        senderPhone,
        senderName,
        text,
        timestamp: Date.now(),
      };
      await this.bufferService.appendFragment(dialog.id, fragment, 5);
      await this.queueService.rescheduleBufferJob(dialog.id, agent.id, 0, 2000);
      return { status: 'BUFFERED', dialogId: dialog.id };
    } finally {
      await this.bufferService.releaseDialogLock(dialog.id, lockToken);
    }
  }

  /**
   * BullMQ worker handler for processing accumulated buffered fragments
   */
  async handleBufferJob(data: BufferJobPayload, job?: any): Promise<void> {
    const { dialogId, agentId, bufferSeconds } = data;

    // Check sliding window: has a new fragment arrived recently?
    if (bufferSeconds > 0) {
      const lastAt = await this.bufferService.getLastFragmentTimestamp(dialogId);
      if (lastAt) {
        const elapsed = Date.now() - lastAt;
        const targetDelay = bufferSeconds * 1000;
        if (elapsed < targetDelay - 200) {
          const remaining = targetDelay - elapsed;
          this.logger.debug(`Sliding buffer window extended for dialog ${dialogId}; waiting ${remaining}ms`);
          await this.queueService.rescheduleBufferJob(dialogId, agentId, bufferSeconds, remaining);
          return;
        }
      }
    }

    // Acquire distributed lock for dialog
    const lockToken = await this.bufferService.acquireDialogLock(dialogId);
    if (!lockToken) {
      this.logger.warn(`Dialog ${dialogId} is locked; rescheduling buffer execution in 1s`);
      await this.queueService.rescheduleBufferJob(dialogId, agentId, bufferSeconds, 1000);
      return;
    }

    let succeeded = false;

    try {
      const fragments = await this.bufferService.takeBufferForProcessing(dialogId);
      if (fragments.length === 0) return;

      const combinedText = fragments.map((f) => f.text).join('\n');
      this.logger.log(`Processing ${fragments.length} merged fragments for dialog ${dialogId}: "${combinedText}"`);

      await this.generateAndDispatchReply(dialogId, agentId, combinedText);

      await this.bufferService.commitProcessingBuffer(dialogId);
      await this.prisma.dialog.update({
        where: { id: dialogId },
        data: {
          lastError: null,
          lastErrorAt: null,
          lastMessageAt: new Date(),
        },
      });

      succeeded = true;
    } catch (err: any) {
      const isConcurrencyLimit =
        err instanceof LlmConcurrencyLimitException ||
        err?.code === 'CONCURRENCY_LIMIT' ||
        err?.message?.includes('concurrency limit');

      if (isConcurrencyLimit) {
        this.logger.warn(
          `Org LLM concurrency limit reached for dialog ${dialogId}; rescheduling in 3s without burning attempt`,
        );
        await this.bufferService.rollbackProcessingBuffer(dialogId);
        await this.queueService.rescheduleBufferJob(dialogId, agentId, bufferSeconds, 3000);
        return;
      }

      const isUnrecoverable = (err instanceof LlmError && !err.retryable) || (err instanceof UnrecoverableError);
      const maxAttempts = job?.opts?.attempts ?? 3;
      const currentAttempt = (job?.attemptsMade ?? 0) + 1;
      const isFinalAttempt = currentAttempt >= maxAttempts || isUnrecoverable;

      if (isFinalAttempt) {
        const errorText = llmErrorMessage(err);
        this.logger.error(
          `Dialog ${dialogId} failed permanently (attempt ${currentAttempt}/${maxAttempts}, unrecoverable: ${isUnrecoverable}): ${errorText}. Discarding processing buffer and marking failure in Dialog.`,
        );
        await this.prisma.dialog.update({
          where: { id: dialogId },
          data: {
            lastError: errorText,
            lastErrorAt: new Date(),
          },
        });
        await this.bufferService.discardProcessingBuffer(dialogId);

        // Check if new fragments arrived in buffer during retry window (Stage 4 Item 1)
        const remainingCount = await this.bufferService.getBufferLength(dialogId);
        if (remainingCount > 0) {
          const lastAt = await this.bufferService.getLastFragmentTimestamp(dialogId);
          const elapsed = lastAt ? Date.now() - lastAt : bufferSeconds * 1000;
          const remainingDelay = Math.max(0, bufferSeconds * 1000 - elapsed);
          this.logger.log(
            `New fragments detected in buffer after final failure for dialog ${dialogId} (${remainingCount} items); scheduling fresh buffer job in ${remainingDelay}ms`,
          );
          await this.queueService.scheduleBufferJob(
            dialogId,
            agentId,
            Math.max(1, Math.ceil(remainingDelay / 1000)),
          );
        }

        if (isUnrecoverable) {
          throw new UnrecoverableError(errorText);
        }
        throw err;
      } else {
        this.logger.warn(
          `Attempt ${currentAttempt}/${maxAttempts} failed for dialog ${dialogId}: ${err.message}. Rolling back fragments and retrying via BullMQ backoff.`,
        );
        await this.bufferService.rollbackProcessingBuffer(dialogId);
        throw err;
      }
    } finally {
      await this.bufferService.releaseDialogLock(dialogId, lockToken);

      // (a) Check if new fragments arrived during active LLM processing (Item 1)
      if (succeeded) {
        const remainingCount = await this.bufferService.getBufferLength(dialogId);
        if (remainingCount > 0) {
          const lastAt = await this.bufferService.getLastFragmentTimestamp(dialogId);
          const elapsed = lastAt ? Date.now() - lastAt : bufferSeconds * 1000;
          const remainingDelay = Math.max(0, bufferSeconds * 1000 - elapsed);
          this.logger.log(`New fragments detected during execution for dialog ${dialogId}; scheduling follow-up in ${remainingDelay}ms`);
          await this.queueService.scheduleBufferJob(dialogId, agentId, Math.max(1, Math.ceil(remainingDelay / 1000)));
        }
      }
    }
  }

  /**
   * BullMQ worker handler for delayed outbound parts (Item 4)
   */
  async handleOutboundJob(data: OutboundJobPayload): Promise<void> {
    const { outboundJobId, dialogId, agentId, clientPhone, content, jobCreatedAt } = data;

    // 1. Check if outboundJob was already cancelled in DB (e.g. operator paused dialog)
    const jobRecord = await this.prisma.outboundJob.findUnique({
      where: { id: outboundJobId },
    });

    if (!jobRecord || jobRecord.status === 'CANCELLED') {
      this.logger.log(`Outbound job ${outboundJobId} was cancelled; skipping send`);
      return;
    }

    // 2. Pre-Send Validation check immediately before dispatch
    const validation = await this.preSendValidator.validateBeforeSend(dialogId, new Date(jobCreatedAt));
    if (!validation.canSend) {
      this.logger.warn(`Outbound job ${outboundJobId} cancelled by pre-send check: ${validation.reason}`);
      await this.prisma.outboundJob.update({
        where: { id: outboundJobId },
        data: { status: 'CANCELLED' },
      });
      return;
    }

    // Demo LLM Protection (Stage 19 Item 19.1)
    const connection = this.prisma.whatsAppConnection
      ? await this.prisma.whatsAppConnection.findFirst({
          where: { agentId },
        })
      : null;
    const isMockLlm = typeof this.llmService?.getMode === 'function' ? this.llmService.getMode() === 'mock' : false;
    if (isMockLlm && connection?.providerType === 'BAILEYS') {
      this.logger.warn(`Outbound job ${outboundJobId} cancelled: AI demo mode blocked for BAILEYS`);
      await this.prisma.outboundJob.update({
        where: { id: outboundJobId },
        data: { status: 'CANCELLED' },
      });
      return;
    }

    // 3. Dispatch to WhatsApp
    try {
      await this.whatsappService.sendMessage(agentId, clientPhone, content);
      await this.prisma.outboundJob.update({
        where: { id: outboundJobId },
        data: { status: 'SENT' },
      });
      this.logger.debug(`Outbound job ${outboundJobId} sent successfully`);
    } catch (err: any) {
      this.logger.error(`Outbound job ${outboundJobId} failed to send: ${err.message}`);
      await this.prisma.outboundJob.update({
        where: { id: outboundJobId },
        data: { status: 'FAILED' },
      });
      throw err;
    }
  }

  /**
   * BullMQ worker handler for automatic unpausing (Stage 4 Item 4)
   * Unpauses dialog only if its pausedAt timestamp matches the payload timestamp.
   */
  async handleResumeJob(data: ResumeJobPayload): Promise<void> {
    const { dialogId, pausedAt } = data;
    const dialog = await this.prisma.dialog.findUnique({
      where: { id: dialogId },
    });

    if (!dialog || !dialog.isPaused || !dialog.pausedAt) {
      this.logger.debug(`Dialog ${dialogId} is not paused; skipping auto-resume`);
      return;
    }

    const currentPausedAtTime = new Date(dialog.pausedAt).getTime();
    const jobPausedAtTime = new Date(pausedAt).getTime();

    if (currentPausedAtTime === jobPausedAtTime) {
      await this.prisma.dialog.update({
        where: { id: dialogId },
        data: {
          isPaused: false,
          pausedAt: null,
          pauseReason: null,
        },
      });
      this.logger.log(`Dialog ${dialogId} automatically unpaused by scheduled BullMQ resume job`);
    } else {
      this.logger.warn(
        `Dialog ${dialogId} pausedAt changed (DB: ${dialog.pausedAt.toISOString()}, job: ${pausedAt}); skipping auto-resume`,
      );
    }
  }

  /**
   * Render prompt variables: {{client_name}}, {{client_phone}}, {{current_date}}, {{current_time}}
   * Unrecognized {{...}} variables remain untouched.
   */
  renderPromptVariables(
    template: string,
    clientName?: string | null,
    clientPhone?: string | null,
    timezone: string = 'Europe/Moscow',
  ): string {
    if (!template) return '';

    let tz = timezone || 'Europe/Moscow';
    try {
      Intl.DateTimeFormat(undefined, { timeZone: tz });
    } catch {
      tz = 'Europe/Moscow';
    }

    const now = new Date();

    // DD.MM.YYYY
    const dateParts = new Intl.DateTimeFormat('ru-RU', {
      timeZone: tz,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).formatToParts(now);

    const day = dateParts.find((p) => p.type === 'day')?.value || '01';
    const month = dateParts.find((p) => p.type === 'month')?.value || '01';
    const year = dateParts.find((p) => p.type === 'year')?.value || '2026';
    const currentDate = `${day}.${month}.${year}`;

    // HH:MM (24-hour format)
    const timeParts = new Intl.DateTimeFormat('ru-RU', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);

    const hour = (timeParts.find((p) => p.type === 'hour')?.value || '00').padStart(2, '0');
    const minute = (timeParts.find((p) => p.type === 'minute')?.value || '00').padStart(2, '0');
    const currentTime = `${hour}:${minute}`;

    const replacements: Record<string, string> = {
      '{{client_name}}': clientName || '',
      '{{client_phone}}': clientPhone || '',
      '{{current_date}}': currentDate,
      '{{current_time}}': currentTime,
    };

    return template.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (match) => {
      const lower = match.toLowerCase();
      if (lower in replacements) {
        return replacements[lower];
      }
      return match;
    });
  }

  /**
   * Generate reply using LLM and dispatch through WhatsApp with pre-send checks & splitting
   */
  private async generateAndDispatchReply(dialogId: string, agentId: string, triggerText: string): Promise<string> {
    const jobCreatedAt = new Date();

    const agent = await this.prisma.agent.findUnique({
      where: { id: agentId },
    });

    if (!agent) {
      throw new Error(`Agent not found: ${agentId}`);
    }

    const dialog = await this.prisma.dialog.findUnique({
      where: { id: dialogId },
    });

    if (!dialog) {
      throw new Error(`Dialog not found: ${dialogId}`);
    }

    // Limits check (Stage 8)
    if (this.limitsService) {
      const limitCheck = await this.limitsService.checkBeforeReply(agent, dialogId);
      if (limitCheck.allowed === false) {
        if (limitCheck.scope === 'agent') {
          const now = new Date();
          await this.prisma.dialog.update({
            where: { id: dialogId },
            data: {
              lastError: 'Достигнут суточный лимит токенов агента',
              lastErrorAt: now,
            },
          });
          return '';
        }

        if (limitCheck.scope === 'client') {
          const limitsConfig = (agent.limitsConfig as any) || {};
          const limitMessage = limitsConfig.limitMessage ? String(limitsConfig.limitMessage).trim() : '';
          if (limitMessage) {
            const dayStart = localDayStart(agent.timezone || 'Europe/Moscow');
            const alreadySent = await this.prisma.message.findFirst({
              where: {
                dialogId,
                senderType: 'AGENT',
                content: limitMessage,
                createdAt: { gte: dayStart },
              },
            });

            if (!alreadySent) {
              const preCheck = await this.preSendValidator.validateBeforeSend(dialogId, jobCreatedAt);
              if (preCheck.canSend) {
                const assistantMessage = await this.prisma.message.create({
                  data: {
                    dialogId,
                    direction: 'OUTBOUND',
                    senderType: 'AGENT',
                    content: limitMessage,
                    tokensUsed: 0,
                    status: 'PENDING',
                    kind: 'limit',
                  },
                });
                await this.prisma.dialog.update({
                  where: { id: dialogId },
                  data: { lastMessageAt: new Date() },
                });

                try {
                  const sendRes = await this.whatsappService.sendMessage(agentId, dialog.clientPhone, limitMessage);
                  await this.prisma.message.update({
                    where: { id: assistantMessage.id },
                    data: {
                      status: 'SENT',
                      externalId: (sendRes as any)?.messageId || null,
                    },
                  });
                } catch (err: any) {
                  this.logger.error(`Failed to send limit message: ${err.message}`);
                  await this.prisma.message.update({
                    where: { id: assistantMessage.id },
                    data: { status: 'FAILED' },
                  });
                  throw err;
                }
              }
            }
          }
          return '';
        }
      }
    }

    // Schedule check (Stage 13.1)
    const scheduleConfig = (agent.scheduleConfig as any) || {};
    if (scheduleConfig.enabled) {
      const isWorkTime = isWithinSchedule(scheduleConfig, agent.timezone || 'Europe/Moscow', jobCreatedAt);
      if (!isWorkTime) {
        const offHoursMode = scheduleConfig.offHoursMode || 'silent';
        if (offHoursMode === 'silent') {
          return '';
        }
        if (offHoursMode === 'message') {
          const offHoursMessage = scheduleConfig.offHoursMessage ? String(scheduleConfig.offHoursMessage).trim() : '';
          if (offHoursMessage) {
            const twelveHoursAgo = new Date(Date.now() - 12 * 3600000);
            const alreadySent = await this.prisma.message.findFirst({
              where: {
                dialogId,
                kind: 'offhours',
                createdAt: { gte: twelveHoursAgo },
              },
            });

            if (!alreadySent) {
              const preCheck = await this.preSendValidator.validateBeforeSend(dialogId, jobCreatedAt);
              if (preCheck.canSend) {
                const offMessage = await this.prisma.message.create({
                  data: {
                    dialogId,
                    direction: 'OUTBOUND',
                    senderType: 'AGENT',
                    content: offHoursMessage,
                    tokensUsed: 0,
                    status: 'PENDING',
                    kind: 'offhours',
                  },
                });
                await this.prisma.dialog.update({
                  where: { id: dialogId },
                  data: { lastMessageAt: new Date() },
                });

                try {
                  const sendRes = await this.whatsappService.sendMessage(agentId, dialog.clientPhone, offHoursMessage);
                  await this.prisma.message.update({
                    where: { id: offMessage.id },
                    data: {
                      status: 'SENT',
                      externalId: (sendRes as any)?.messageId || null,
                    },
                  });
                } catch (err: any) {
                  this.logger.error(`Failed to send offhours message: ${err.message}`);
                  await this.prisma.message.update({
                    where: { id: offMessage.id },
                    data: { status: 'FAILED' },
                  });
                  throw err;
                }
              }
            }
          }
          return '';
        }
        // If offHoursMode === 'reply', continue to LLM as normal
      }
    }

    // Context history fetch (Stage 5 Item 1):
    // Latest contextConfig.maxMessages (order desc + reverse), only status SENT, filter by maxAgeHours
    const contextConfig = (agent.contextConfig as any) || {};
    const maxMessages = Math.min(Math.max(Number(contextConfig.maxMessages ?? 30), 1), 100);
    const maxAgeHours = Number(contextConfig.maxAgeHours ?? 0);

    const whereClause: any = {
      dialogId,
      status: 'SENT',
    };

    if (maxAgeHours > 0) {
      const minCreatedAt = new Date(Date.now() - maxAgeHours * 3600000);
      whereClause.createdAt = { gte: minCreatedAt };
    }

    const recentMessagesDesc = await this.prisma.message.findMany({
      where: whereClause,
      orderBy: { createdAt: 'desc' },
      take: maxMessages,
    });

    const recentMessages = recentMessagesDesc.reverse();

    const agentPrompts = (agent.prompts as any[]) || [];
    let activePromptContent = agent.systemPrompt;
    if (dialog.activePromptId) {
      const foundPrompt = agentPrompts.find((p: any) => p.id === dialog.activePromptId);
      if (foundPrompt && foundPrompt.content) {
        activePromptContent = foundPrompt.content;
      }
    }

    // Substitute prompt variables (Stage 5 Item 3)
    const renderedSystemPrompt = this.renderPromptVariables(
      activePromptContent,
      dialog.clientName,
      dialog.clientPhone,
      agent.timezone || 'Europe/Moscow',
    );

    // Knowledge base RAG lookup (Stage 10)
    let knowledgeRefs: Array<{ sourceId: string; sourceName: string; chunkId: string; position: number }> = [];
    let knowledgePromptBlock = '';

    if (this.knowledgeService) {
      const kConfig = (agent.knowledgeConfig as any) || {};
      if (kConfig.enabled && Array.isArray(kConfig.sourceIds) && kConfig.sourceIds.length > 0) {
        const existingSources = await this.prisma.knowledgeSource.findMany({
          where: { id: { in: kConfig.sourceIds }, organizationId: dialog.organizationId },
          select: { id: true },
        });
        const validSourceIds = existingSources.map((s) => s.id);
        if (validSourceIds.length > 0) {
          const topK = Number(kConfig.topK ?? 4);
          const maxChars = Number(kConfig.maxChars ?? 3000);

          const foundChunks = await this.knowledgeService.search(
            dialog.organizationId,
            triggerText,
            validSourceIds,
            topK,
          );

          if (foundChunks.length > 0) {
            let totalChars = 0;
            const selectedChunks: typeof foundChunks = [];

            for (const ch of foundChunks) {
              if (totalChars + ch.content.length <= maxChars || selectedChunks.length === 0) {
                selectedChunks.push(ch);
                totalChars += ch.content.length;
                if (totalChars >= maxChars) break;
              } else {
                break;
              }
            }

            if (selectedChunks.length > 0) {
              knowledgeRefs = selectedChunks.map((c) => ({
                sourceId: c.sourceId,
                sourceName: c.sourceName,
                chunkId: c.chunkId,
                position: c.position,
              }));

              const itemsText = selectedChunks
                .map((c, idx) => `[${idx + 1}] «${c.sourceName}»\n${c.content}`)
                .join('\n\n');

              knowledgePromptBlock = `\n\n## Сведения из базы знаний\nОтвечай, опираясь на эти сведения, если они относятся к вопросу. Если нужного ответа в них нет — не выдумывай.\n\n${itemsText}`;
            }
          }
        }
      }
    }

    const llmMessages: LlmMessage[] = [
      { role: 'system', content: renderedSystemPrompt + knowledgePromptBlock },
    ];

    for (const msg of recentMessages) {
      llmMessages.push({
        role: msg.senderType === 'CLIENT' ? 'user' : 'assistant',
        content: msg.content,
      });
    }

    // Fetch active functions for agent (Stage 6)
    const activeFunctions = await this.prisma.agentFunction.findMany({
      where: { agentId, isActive: true },
    });

    const tools = activeFunctions.map((fn) => {
      const params = (fn.parameters as any[]) || [];
      const properties: Record<string, any> = {};
      const required: string[] = [];

      for (const p of params) {
        properties[p.name] = {
          type: p.type,
          description: p.description || '',
        };
        if (p.required) {
          required.push(p.name);
        }
      }

      return {
        name: fn.name,
        description: fn.description,
        parameters: {
          type: 'object',
          properties,
          required,
        },
      };
    });

    const toolCallsLimit = Math.min(Math.max(Number(agent.toolCallsLimit ?? 10), 1), 30);
    let iteration = 0;
    let totalTokensUsed = 0;
    let finalReplyContent: string | null = null;
    let shouldPauseAfter = false;
    let completedNormally = false;

    let lastInboundClientMessageId: string | null = null;
    let callIndexInTurn = 0;

    // Tool execution loop up to toolCallsLimit (Stage 6 Item 4)
    while (iteration < toolCallsLimit) {
      iteration++;

      // Call LLM Service (respects tenant concurrency limit)
      const llmResult = await this.llmService.generateReply(agent.organizationId, llmMessages, {
        model: agent.model,
        temperature: agent.temperature,
        tools: tools.length > 0 ? tools : undefined,
      });

      const replyContent = llmResult.content;
      const toolCalls = llmResult.toolCalls || [];
      const usage = llmResult.usage;

      if (usage) {
        totalTokensUsed += (usage.promptTokens || 0) + (usage.completionTokens || 0);
      }

      // If no tool calls requested by model, this is the final answer
      if (toolCalls.length === 0) {
        finalReplyContent = replyContent;
        completedNormally = true;
        break;
      }

      // Add assistant message with toolCalls to memory history
      llmMessages.push({
        role: 'assistant',
        content: replyContent || null,
        toolCalls,
      });

      let hasTemplateInIteration = false;
      let templateTextInIteration: string | null = null;
      let allSilentInIteration = true;

      // Execute each tool call in order
      for (const tc of toolCalls) {
        callIndexInTurn++;
        const startTime = Date.now();

        const targetFn = activeFunctions.find((f) => f.name === tc.name);

        if (!targetFn || !targetFn.isActive) {
          const durationMs = Date.now() - startTime;
          const result = 'Функция недоступна';
          await this.prisma.functionCall.create({
            data: {
              dialogId,
              functionId: targetFn ? targetFn.id : null,
              name: tc.name,
              arguments: {},
              result,
              status: 'ERROR',
              durationMs,
            },
          });
          llmMessages.push({
            role: 'tool',
            toolCallId: tc.id,
            content: result,
          });
          allSilentInIteration = false;
          continue;
        }

        // a. Parse & validate arguments
        let parsedArgs: any = {};
        let parseError: string | null = null;
        try {
          parsedArgs =
            typeof tc.arguments === 'string'
              ? JSON.parse(tc.arguments || '{}')
              : tc.arguments || {};
        } catch (e: any) {
          parseError = `Некорректный JSON аргументов: ${e.message}`;
        }

        if (!parseError) {
          const params = (targetFn.parameters as any[]) || [];
          for (const p of params) {
            let val = parsedArgs[p.name];
            if (p.required && (val === undefined || val === null || val === '')) {
              parseError = `Отсутствует обязательный параметр "${p.name}"`;
              break;
            }
            if (val !== undefined && val !== null) {
              if (p.type === 'number') {
                if (typeof val === 'string' && val.trim() !== '' && !isNaN(Number(val))) {
                  parsedArgs[p.name] = Number(val);
                } else if (typeof val !== 'number' || isNaN(val)) {
                  parseError = `Параметр "${p.name}" должен быть числом`;
                  break;
                }
              } else if (p.type === 'boolean') {
                if (typeof val === 'string' && (val === 'true' || val === 'false')) {
                  parsedArgs[p.name] = val === 'true';
                } else if (typeof val !== 'boolean') {
                  parseError = `Параметр "${p.name}" должен быть boolean`;
                  break;
                }
              } else if (p.type === 'string') {
                if (typeof val !== 'string') {
                  parsedArgs[p.name] = String(val);
                }
              }
            }
          }
        }

        if (parseError) {
          const durationMs = Date.now() - startTime;
          const result = `Ошибка аргументов: ${parseError}`;
          await this.prisma.functionCall.create({
            data: {
              dialogId,
              functionId: targetFn.id,
              name: targetFn.name,
              arguments: parsedArgs || {},
              result,
              status: 'INVALID_ARGS',
              durationMs,
            },
          });
          llmMessages.push({
            role: 'tool',
            toolCallId: tc.id,
            content: result,
          });
          allSilentInIteration = false;
          continue;
        }

        // c. saveToVariables -> merge in Dialog.variables
        if (targetFn.saveToVariables) {
          const currentVars = (dialog.variables as Record<string, any>) || {};
          const updatedVars = { ...currentVars, ...parsedArgs };
          dialog.variables = updatedVars;
          await this.prisma.dialog.update({
            where: { id: dialogId },
            data: { variables: updatedVars },
          });
        }

        // d. Webhook execution with SSRF check
        let callStatus = 'OK';
        let callResult = '';

        const webhookConfig = targetFn.webhook as any;
        if (webhookConfig && webhookConfig.url) {
          try {
            await this.checkSsrf(webhookConfig.url);

            if (!lastInboundClientMessageId) {
              const lastClientMsg = await this.prisma.message.findFirst({
                where: { dialogId, direction: 'INBOUND', senderType: 'CLIENT' },
                orderBy: { createdAt: 'desc' },
              });
              lastInboundClientMessageId = lastClientMsg?.id || 'no-client-msg';
            }

            const idempotencyKey = crypto
              .createHash('sha256')
              .update(`${dialogId}${lastInboundClientMessageId}${targetFn.name}${callIndexInTurn}`)
              .digest('hex');

            const headers: Record<string, string> = {
              'Content-Type': 'application/json',
              'Idempotency-Key': idempotencyKey,
              ...(webhookConfig.headers || {}),
            };

            const webhookPayload = {
              function: targetFn.name,
              arguments: parsedArgs,
              dialog: {
                id: dialog.id,
                clientPhone: dialog.clientPhone,
                clientName: dialog.clientName,
                variables: dialog.variables,
              },
              agentId: agent.id,
            };

            const webhookRes = await fetch(webhookConfig.url, {
              method: 'POST',
              headers,
              body: JSON.stringify(webhookPayload),
              signal: AbortSignal.timeout(10000),
              redirect: 'manual',
            });

            if (webhookRes.status >= 300 && webhookRes.status < 400) {
              callStatus = 'ERROR';
              callResult = 'Вебхук вернул редирект — запрещено';
            } else if (!webhookRes.ok) {
              const resText = await this.readResponseBodyMaxChars(webhookRes, 4000);
              callStatus = 'ERROR';
              callResult = `Ошибка вебхука HTTP ${webhookRes.status}: ${resText}`;
            } else {
              const resText = await this.readResponseBodyMaxChars(webhookRes, 4000);
              callStatus = 'OK';
              callResult = resText;
            }
          } catch (err: any) {
            callStatus = 'ERROR';
            callResult = `Ошибка вебхука: ${err.message || 'Network error'}`.slice(0, 4000);
          }
        } else {
          // e. Without webhook
          callStatus = 'OK';
          callResult = JSON.stringify({ ok: true, saved: parsedArgs });
        }

        const durationMs = Date.now() - startTime;
        await this.prisma.functionCall.create({
          data: {
            dialogId,
            functionId: targetFn.id,
            name: targetFn.name,
            arguments: parsedArgs,
            result: callResult,
            status: callStatus,
            durationMs,
          },
        });

        llmMessages.push({
          role: 'tool',
          toolCallId: tc.id,
          content: callResult,
        });

        // Check afterAction pause
        if (callStatus === 'OK' && targetFn.afterAction === 'pause') {
          shouldPauseAfter = true;
        }

        // Check afterAction switch_prompt (Stage 9)
        if (callStatus === 'OK' && targetFn.afterAction === 'switch_prompt') {
          const newActivePromptId =
            targetFn.targetPromptId === 'main' ? null : (targetFn.targetPromptId || null);
          dialog.activePromptId = newActivePromptId;
          await this.prisma.dialog.update({
            where: { id: dialogId },
            data: { activePromptId: newActivePromptId },
          });

          let nextRawPrompt = agent.systemPrompt;
          if (newActivePromptId) {
            const customPrompt = agentPrompts.find((p: any) => p.id === newActivePromptId);
            if (customPrompt && customPrompt.content) {
              nextRawPrompt = customPrompt.content;
            }
          }

          const newRenderedPrompt = this.renderPromptVariables(
            nextRawPrompt,
            dialog.clientName,
            dialog.clientPhone,
            agent.timezone || 'Europe/Moscow',
          );

          llmMessages[0].content = newRenderedPrompt + knowledgePromptBlock;
        }

        // Check responseMode
        if (targetFn.responseMode === 'template') {
          hasTemplateInIteration = true;
          const rendered = (targetFn.templateText || '').replace(
            /\{\{([a-zA-Z0-9_]+)\}\}/g,
            (match, pName) => {
              if (pName in parsedArgs && parsedArgs[pName] !== undefined && parsedArgs[pName] !== null) {
                return String(parsedArgs[pName]);
              }
              return match;
            },
          );
          templateTextInIteration = rendered;
        }

        if (targetFn.responseMode !== 'silent') {
          allSilentInIteration = false;
        }
      }

      // Response mode checks after this iteration
      if (hasTemplateInIteration && templateTextInIteration !== null) {
        finalReplyContent = templateTextInIteration;
        completedNormally = true;
        break;
      }

      if (allSilentInIteration) {
        finalReplyContent = null;
        completedNormally = true;
        break;
      }
    }

    if (!completedNormally) {
      this.logger.warn(`Превышен лимит вызовов функций для диалога ${dialogId} (limit: ${toolCallsLimit})`);
      await this.prisma.dialog.update({
        where: { id: dialogId },
        data: {
          lastError: 'Превышен лимит вызовов функций',
          lastErrorAt: new Date(),
        },
      });
    }

    // Dispatch reply to client if finalReplyContent is available
    if (finalReplyContent) {
      if (agent.replyMode === 'copilot') {
        const now = new Date();
        await this.prisma.dialog.update({
          where: { id: dialogId },
          data: {
            aiDraft: finalReplyContent,
            aiDraftAt: now,
            aiDraftTokens: totalTokensUsed,
            aiDraftKnowledgeRefs: knowledgeRefs.length > 0 ? (knowledgeRefs as any) : undefined,
          },
        });
        if (shouldPauseAfter) {
          await this.applyFunctionPause(dialogId, agent);
        }
        return finalReplyContent;
      }

      const preCheck = await this.preSendValidator.validateBeforeSend(dialogId, jobCreatedAt);
      if (!preCheck.canSend) {
        this.logger.warn(`Aborted AI delivery for dialog ${dialogId}: Reason: ${preCheck.reason}`);
        if (shouldPauseAfter) {
          await this.applyFunctionPause(dialogId, agent);
        }
        return finalReplyContent;
      }

      // Check Demo LLM Protection (Stage 19 Item 19.1)
      const connection = this.prisma.whatsAppConnection
        ? await this.prisma.whatsAppConnection.findFirst({
            where: { agentId },
          })
        : null;
      const isMockLlm = typeof this.llmService?.getMode === 'function' ? this.llmService.getMode() === 'mock' : false;
      const isAiDemoBlocked = isMockLlm && connection?.providerType === 'BAILEYS';

      if (isAiDemoBlocked) {
        await this.prisma.message.create({
          data: {
            dialogId,
            direction: 'OUTBOUND',
            senderType: 'AGENT',
            content: finalReplyContent,
            tokensUsed: totalTokensUsed,
            status: 'FAILED',
            kind: 'normal',
            knowledgeRefs: knowledgeRefs.length > 0 ? (knowledgeRefs as any) : undefined,
          },
        });

        await this.prisma.dialog.update({
          where: { id: dialogId },
          data: {
            lastMessageAt: new Date(),
            lastError: 'ИИ в демо-режиме: ответ клиенту не отправлен',
            lastErrorAt: new Date(),
          },
        });

        this.logger.warn(`AI demo mode reply blocked for dialog ${dialogId}: mock LLM with BAILEYS provider`);

        if (shouldPauseAfter) {
          await this.applyFunctionPause(dialogId, agent);
        }
        return finalReplyContent;
      }

      const assistantMessage = await this.prisma.message.create({
        data: {
          dialogId,
          direction: 'OUTBOUND',
          senderType: 'AGENT',
          content: finalReplyContent,
          tokensUsed: totalTokensUsed,
          status: 'PENDING',
          kind: 'normal',
          knowledgeRefs: knowledgeRefs.length > 0 ? (knowledgeRefs as any) : undefined,
        },
      });

      await this.prisma.dialog.update({
        where: { id: dialogId },
        data: {
          lastMessageAt: new Date(),
        },
      });

      const splittingConfig = (agent.splittingConfig as any) || {};
      const isSplittingEnabled = splittingConfig?.enabled ?? false;

      const parts = this.splittingService.splitResponse(finalReplyContent, {
        enabled: isSplittingEnabled,
        delimiter: splittingConfig?.delimiter ?? 'double_newline',
        customDelimiter: splittingConfig?.customDelimiter,
        delayMode: splittingConfig?.delayMode ?? 'fixed',
        fixedDelaySeconds: splittingConfig?.fixedDelaySeconds ?? 2,
        randomMinSeconds: splittingConfig?.randomMinSeconds ?? 2,
        randomMaxSeconds: splittingConfig?.randomMaxSeconds ?? 5,
      });

      let part0MessageId: string | null = null;
      if (parts.length > 0) {
        try {
          const sendRes = await this.whatsappService.sendMessage(agentId, dialog.clientPhone, parts[0].content);
          part0MessageId = (sendRes as any)?.messageId || null;
        } catch (err: any) {
          this.logger.error(`Failed to send initial AI reply part 0: ${err.message}`);
          try {
            await this.prisma.message.update({
              where: { id: assistantMessage.id },
              data: { status: 'FAILED' },
            });
          } catch (updateErr: any) {
            this.logger.error(`Failed to mark assistant message FAILED: ${updateErr.message}`);
          }
          throw err;
        }
      }

      // --- CRITICAL BOUNDARY: Part 0 delivered ---
      try {
        if (parts.length > 0) {
          await this.prisma.message.update({
            where: { id: assistantMessage.id },
            data: {
              status: 'SENT',
              externalId: part0MessageId,
            },
          });
        }

        if (parts.length > 1) {
          for (let i = 1; i < parts.length; i++) {
            const part = parts[i];
            const outboundJob = await this.prisma.outboundJob.create({
              data: {
                dialogId,
                jobId: `outbound__${dialogId}__${Date.now()}__${part.partIndex}`,
                status: 'PENDING',
                content: part.content,
                scheduledFor: new Date(Date.now() + part.delayMs),
              },
            });

            await this.queueService.scheduleOutboundPartJob(
              {
                outboundJobId: outboundJob.id,
                dialogId,
                agentId,
                clientPhone: dialog.clientPhone,
                content: part.content,
                jobCreatedAt: jobCreatedAt.toISOString(),
              },
              part.delayMs,
              outboundJob.jobId,
            );
          }
        }
        if (agent.replyMode !== 'copilot') {
          await this.scheduleNextFollowUp(dialogId, 0);
        }
      } catch (postDeliveryErr: any) {
        this.logger.error(
          `Post-delivery failure after Part 0 was sent for dialog ${dialogId}: ${postDeliveryErr.message}. Suppressing error to avoid duplicate messages to client.`,
        );
      }
    }

    if (shouldPauseAfter) {
      await this.applyFunctionPause(dialogId, agent);
    }

    return finalReplyContent ?? '';
  }

  private async applyFunctionPause(dialogId: string, agent: any): Promise<void> {
    const currentDialog = await this.prisma.dialog.findUnique({
      where: { id: dialogId },
      select: { isPaused: true, pauseReason: true, pausedAt: true },
    });

    if (currentDialog?.isPaused) {
      this.logger.debug(
        `Dialog ${dialogId} is already paused (reason: ${currentDialog.pauseReason}); skipping function pause overwrite`,
      );
      return;
    }

    const now = new Date();
    await this.cancelFollowUp(dialogId);
    await this.prisma.dialog.update({
      where: { id: dialogId },
      data: {
        isPaused: true,
        pausedAt: now,
        pauseReason: 'FUNCTION',
      },
    });

    const pauseConfig = agent.pauseConfig as any;
    const autoResumeHours = Number(pauseConfig?.autoResumeHours ?? pauseConfig?.interval_hours ?? 0);
    if (autoResumeHours > 0) {
      const delayMs = Math.round(autoResumeHours * 3600000);
      await this.queueService.scheduleResumeJob(dialogId, now, delayMs);
    }
  }

  private async readResponseBodyMaxChars(response: any, maxChars: number = 4000): Promise<string> {
    if (response?.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let result = '';
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          result += decoder.decode(value, { stream: true });
          if (result.length >= maxChars) {
            result = result.slice(0, maxChars);
            try {
              await reader.cancel();
            } catch {}
            break;
          }
        }
      } catch {
        // Suppress reader stream interruption errors
      } finally {
        try {
          reader.releaseLock();
        } catch {}
      }
      return result;
    }
    if (typeof response?.text === 'function') {
      const text = await response.text();
      return text.slice(0, maxChars);
    }
    return '';
  }

  private async checkSsrf(urlString: string): Promise<void> {
    const parsedUrl = new URL(urlString);
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new Error(`Запрещенный протокол вебхука: ${parsedUrl.protocol}`);
    }

    const allowPrivate =
      process.env.ALLOW_PRIVATE_WEBHOOKS === 'true' ||
      this.configService?.get<string>('ALLOW_PRIVATE_WEBHOOKS') === 'true';

    if (allowPrivate) {
      return;
    }

    const lookups = await dns.promises.lookup(parsedUrl.hostname, { all: true });

    for (const entry of lookups) {
      const ip = entry.address;
      if (this.isPrivateOrLoopbackIp(ip)) {
        throw new Error(`SSRF blocked: ${parsedUrl.hostname} resolves to private/loopback IP ${ip}`);
      }
    }
  }

  private isPrivateOrLoopbackIp(ip: string): boolean {
    let normalized = ip.toLowerCase().trim();

    // IPv4-mapped IPv6 normalization (::ffff:a.b.c.d or ::ffff:hex1:hex2)
    if (normalized.startsWith('::ffff:')) {
      const rest = normalized.slice(7);
      if (rest.includes('.')) {
        normalized = rest;
      } else {
        const hexParts = rest.split(':');
        if (hexParts.length === 2) {
          const g1 = parseInt(hexParts[0], 16);
          const g2 = parseInt(hexParts[1], 16);
          if (!isNaN(g1) && !isNaN(g2)) {
            normalized = [
              (g1 >> 8) & 0xff,
              g1 & 0xff,
              (g2 >> 8) & 0xff,
              g2 & 0xff,
            ].join('.');
          }
        }
      }
    }

    if (normalized.includes('.')) {
      const parts = normalized.split('.').map(Number);
      if (parts.length === 4 && parts.every((n) => !isNaN(n) && n >= 0 && n <= 255)) {
        const [a, b] = parts;
        if (a === 127) return true; // 127.0.0.0/8 (loopback)
        if (a === 10) return true;  // 10.0.0.0/8 (private)
        if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (private)
        if (a === 192 && b === 168) return true; // 192.168.0.0/16 (private)
        if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local)
        if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (Carrier-grade NAT)
        if (a === 0) return true;   // 0.0.0.0/8
      }
    }

    if (normalized === '::1' || normalized === '::') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // fc00::/7 (unique local)
    if (normalized.startsWith('fe80')) return true; // fe80::/10 (link-local)

    return false;
  }

  async generateDraft(dialogId: string, agentId: string): Promise<string> {
    const lockToken = await this.bufferService.acquireDialogLock(dialogId);
    if (!lockToken) {
      throw new Error(`Диалог ${dialogId} заблокирован другой операцией`);
    }
    try {
      return await this.generateAndDispatchReply(dialogId, agentId, '');
    } finally {
      await this.bufferService.releaseDialogLock(dialogId, lockToken);
    }
  }

  async cancelFollowUp(dialogId: string): Promise<void> {
    if (this.queueService && typeof (this.queueService as any).cancelFollowUpJob === 'function') {
      await this.queueService.cancelFollowUpJob(dialogId).catch(() => {});
    }
    await this.prisma.dialog.update({
      where: { id: dialogId },
      data: {
        followUpAt: null,
        followUpStep: 0,
      },
    }).catch(() => {});
  }

  async scheduleNextFollowUp(dialogId: string, stepIndex: number): Promise<void> {
    const dialog = await this.prisma.dialog.findUnique({
      where: { id: dialogId },
      include: { agent: true },
    });
    if (!dialog || dialog.isPaused || dialog.isBanned) {
      return;
    }
    const agent = dialog.agent;
    if (!agent || !agent.isActive || agent.replyMode === 'copilot') {
      return;
    }
    const followUpConfig = (agent.followUpConfig as any) || {};
    if (!followUpConfig.enabled || !Array.isArray(followUpConfig.steps) || followUpConfig.steps.length === 0) {
      return;
    }
    if (stepIndex >= followUpConfig.steps.length) {
      await this.prisma.dialog.update({
        where: { id: dialogId },
        data: { followUpAt: null },
      });
      return;
    }

    const step = followUpConfig.steps[stepIndex];
    const delayMinutes = Number(step.delayMinutes ?? 1);
    const now = new Date();
    let targetTime = new Date(now.getTime() + delayMinutes * 60000);

    const scheduleConfig = (agent.scheduleConfig as any) || {};
    if (scheduleConfig.enabled) {
      const isWorkTime = isWithinSchedule(scheduleConfig, agent.timezone || 'Europe/Moscow', targetTime);
      if (!isWorkTime) {
        const nextStart = nextWorkStart(scheduleConfig, agent.timezone || 'Europe/Moscow', targetTime);
        if (nextStart) {
          targetTime = nextStart;
        }
      }
    }

    const delayMs = Math.max(0, targetTime.getTime() - Date.now());

    await this.prisma.dialog.update({
      where: { id: dialogId },
      data: {
        followUpStep: stepIndex,
        followUpAt: targetTime,
      },
    });

    if (this.queueService && typeof (this.queueService as any).scheduleFollowUpJob === 'function') {
      await this.queueService.scheduleFollowUpJob(dialogId, stepIndex, delayMs);
    }
  }

  async executeFollowUpStep(dialogId: string, stepIndex?: number): Promise<void> {
    const lockToken = await this.bufferService.acquireDialogLock(dialogId);
    if (!lockToken) {
      this.logger.warn(`Could not acquire lock for follow-up in dialog ${dialogId}`);
      return;
    }

    try {
      const dialog = await this.prisma.dialog.findUnique({
        where: { id: dialogId },
        include: { agent: true },
      });

      if (!dialog || dialog.isPaused || dialog.isBanned) {
        await this.cancelFollowUp(dialogId);
        return;
      }

      const agent = dialog.agent;
      if (!agent || !agent.isActive || agent.replyMode === 'copilot') {
        await this.cancelFollowUp(dialogId);
        return;
      }

      const followUpConfig = (agent.followUpConfig as any) || {};
      if (!followUpConfig.enabled || !Array.isArray(followUpConfig.steps) || followUpConfig.steps.length === 0) {
        await this.cancelFollowUp(dialogId);
        return;
      }

      const currentStepIdx = stepIndex !== undefined ? stepIndex : dialog.followUpStep;
      if (currentStepIdx >= followUpConfig.steps.length) {
        await this.prisma.dialog.update({
          where: { id: dialogId },
          data: { followUpAt: null },
        });
        return;
      }

      const step = followUpConfig.steps[currentStepIdx];

      // Schedule check: if outside working hours, postpone to nextWorkStart
      const scheduleConfig = (agent.scheduleConfig as any) || {};
      if (scheduleConfig.enabled) {
        const now = new Date();
        const isWork = isWithinSchedule(scheduleConfig, agent.timezone || 'Europe/Moscow', now);
        if (!isWork) {
          const nextStart = nextWorkStart(scheduleConfig, agent.timezone || 'Europe/Moscow', now);
          if (nextStart) {
            const delayMs = Math.max(0, nextStart.getTime() - Date.now());
            await this.prisma.dialog.update({
              where: { id: dialogId },
              data: { followUpAt: nextStart },
            });
            if (this.queueService && typeof (this.queueService as any).scheduleFollowUpJob === 'function') {
              await this.queueService.scheduleFollowUpJob(dialogId, currentStepIdx, delayMs);
            }
            return;
          }
        }
      }

      // Limits check (Stage 8)
      if (this.limitsService) {
        const limitCheck = await this.limitsService.checkBeforeReply(agent, dialogId);
        if (limitCheck.allowed === false) {
          this.logger.warn(`Follow-up skipped due to limits for dialog ${dialogId}`);
          return;
        }
      }

      let content = '';
      let tokensUsed = 0;

      if (step.mode === 'template') {
        const variables = (dialog.variables as Record<string, any>) || {};
        content = (step.text || '').replace(/\{\{([a-zA-Z0-9_.]+)\}\}/g, (match: string, key: string) => {
          const lower = key.toLowerCase();
          if (lower === 'client_name' || lower === 'name') return dialog.clientName || '';
          if (lower === 'client_phone' || lower === 'phone') return dialog.clientPhone;
          if (lower.startsWith('dialog.')) {
            const varName = lower.slice(7);
            return variables[varName] !== undefined && variables[varName] !== null ? String(variables[varName]) : match;
          }
          if (variables[key] !== undefined && variables[key] !== null) {
            return String(variables[key]);
          }
          return match;
        });
      } else if (step.mode === 'ai') {
        const promptInstruction = `\n\n## Дожим\nКлиент не отвечает. ${step.text}\nНапиши одно короткое ненавязчивое сообщение.`;
        const systemPrompt = (agent.systemPrompt || '') + promptInstruction;

        const recentMessagesDesc = await this.prisma.message.findMany({
          where: { dialogId, status: 'SENT' },
          orderBy: { createdAt: 'desc' },
          take: 10,
        });
        const history = recentMessagesDesc.reverse().map((m) => ({
          role: m.senderType === 'CLIENT' ? ('user' as const) : ('assistant' as const),
          content: m.content,
        }));

        let llmRes;
        try {
          llmRes = await this.llmService.generateReply(
            agent.organizationId,
            [
              { role: 'system', content: systemPrompt },
              ...history,
            ],
            {
              model: agent.model || 'openai/gpt-4o-mini',
              temperature: agent.temperature ?? 0.5,
            },
          );
        } catch (err: any) {
          const errMsg = llmErrorMessage(err);
          this.logger.warn(`AI follow-up step failed for dialog ${dialogId}: ${errMsg}`);
          await this.prisma.dialog.update({
            where: { id: dialogId },
            data: {
              lastError: errMsg,
              lastErrorAt: new Date(),
            },
          });
          return;
        }
        content = llmRes.content || '';
        tokensUsed = (llmRes.usage?.promptTokens || 0) + (llmRes.usage?.completionTokens || 0);
      }

      if (content.trim().length > 0) {
        const msg = await this.prisma.message.create({
          data: {
            dialogId,
            direction: 'OUTBOUND',
            senderType: 'AGENT',
            content,
            tokensUsed,
            status: 'PENDING',
            kind: 'followup',
          },
        });

        const now = new Date();
        await this.prisma.dialog.update({
          where: { id: dialogId },
          data: {
            lastMessageAt: now,
            followUpStep: currentStepIdx + 1,
          },
        });

        try {
          const sendRes = await this.whatsappService.sendMessage(agent.id, dialog.clientPhone, content);
          await this.prisma.message.update({
            where: { id: msg.id },
            data: {
              status: 'SENT',
              externalId: (sendRes as any)?.messageId || null,
            },
          });
        } catch (err: any) {
          this.logger.error(`Failed to send follow-up message: ${err.message}`);
          await this.prisma.message.update({
            where: { id: msg.id },
            data: { status: 'FAILED' },
          });
          throw err;
        }

        // Plan next step if available
        if (currentStepIdx + 1 < followUpConfig.steps.length) {
          await this.scheduleNextFollowUp(dialogId, currentStepIdx + 1);
        } else {
          await this.prisma.dialog.update({
            where: { id: dialogId },
            data: { followUpAt: null },
          });
        }
      }
    } finally {
      await this.bufferService.releaseDialogLock(dialogId, lockToken);
    }
  }

  private async handleFollowUpJob(data: FollowUpJobPayload): Promise<void> {
    await this.executeFollowUpStep(data.dialogId, data.stepIndex);
  }
}
