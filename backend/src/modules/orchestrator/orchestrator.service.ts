import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { BufferService, BufferedFragment } from './buffer.service';
import { PreSendValidatorService } from './pre-send-validator.service';
import { SplittingService } from './splitting.service';
import { LlmService, LlmConcurrencyLimitException } from '../llm/llm.service';
import { WhatsAppService } from '../whatsapp/whatsapp.service';
import {
  OrchestratorQueueService,
  BufferJobPayload,
  OutboundJobPayload,
  ResumeJobPayload,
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
  ) {}

  onModuleInit() {
    this.queueService.registerBufferHandler(this.handleBufferJob.bind(this));
    this.queueService.registerOutboundHandler(this.handleOutboundJob.bind(this));
    this.queueService.registerResumeHandler(this.handleResumeJob.bind(this));
  }

  /**
   * Main entry point for inbound messages from any provider (Mock, Baileys, WABA)
   */
  async handleInboundMessage(payload: InboundPayload): Promise<{ status: string; dialogId?: string; reply?: string }> {
    const { agentId, senderPhone, senderName, text, externalMessageId } = payload;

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
    const existingDedup = this.prisma.inboundDeduplication?.findUnique
      ? await this.prisma.inboundDeduplication.findUnique({
          where: {
            organizationId_channelType_externalMessageId: {
              organizationId: agent.organizationId,
              channelType: 'whatsapp',
              externalMessageId,
            },
          },
        })
      : null;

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
      if (this.prisma.inboundDeduplication?.update) {
        await this.prisma.inboundDeduplication.update({
          where: { id: existingDedup.id },
          data: { receivedAt: new Date() },
        });
      }
    } else if (this.prisma.inboundDeduplication?.create) {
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
      },
      create: {
        organizationId: agent.organizationId,
        agentId,
        channel: 'WHATSAPP',
        externalChatId: senderPhone,
        clientPhone: senderPhone,
        clientName: trimmedSenderName || 'WhatsApp User',
        isPaused: false,
        isBanned: false,
        lastMessageAt: new Date(),
      },
    });

    // Ban check: incoming message to a banned dialog is NOT saved and returns DIALOG_BANNED (Stage 5 Item 6)
    if (dialog.isBanned) {
      this.logger.warn(`Inbound message rejected: Dialog ${dialog.id} is banned`);
      if (this.prisma.inboundDeduplication?.update) {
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
      }
      return { status: 'DIALOG_BANNED', dialogId: dialog.id };
    }

    // Interruption check: cancel all PENDING OutboundJobs for this dialog before buffering (Stage 5 Item 2)
    if (this.prisma.outboundJob?.updateMany) {
      await this.prisma.outboundJob.updateMany({
        where: {
          dialogId: dialog.id,
          status: 'PENDING',
        },
        data: {
          status: 'CANCELLED',
        },
      });
    }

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
    if (this.prisma.inboundDeduplication?.update) {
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
    }

    await this.prisma.dialog.update({
      where: { id: dialog.id },
      data: {
        lastMessageAt: new Date(),
      },
    });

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

      if (this.prisma.outboundJob?.updateMany) {
        await this.prisma.outboundJob.updateMany({
          where: { dialogId: dialog.id, status: 'PENDING' },
          data: { status: 'CANCELLED' },
        });
      }

      return { status: 'STOP_PHRASE', dialogId: dialog.id };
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

      const maxAttempts = job?.opts?.attempts ?? 3;
      const currentAttempt = (job?.attemptsMade ?? 0) + 1;
      const isFinalAttempt = currentAttempt >= maxAttempts;

      if (isFinalAttempt) {
        this.logger.error(
          `All ${maxAttempts} attempts exhausted for dialog ${dialogId}: ${err.message}. Discarding processing buffer and marking failure in Dialog.`,
        );
        await this.prisma.dialog.update({
          where: { id: dialogId },
          data: {
            lastError: err.message || 'LLM generation failed after 3 attempts',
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

    // Substitute prompt variables (Stage 5 Item 3)
    const renderedSystemPrompt = this.renderPromptVariables(
      agent.systemPrompt,
      dialog.clientName,
      dialog.clientPhone,
      agent.timezone || 'Europe/Moscow',
    );

    const llmMessages: LlmMessage[] = [
      { role: 'system', content: renderedSystemPrompt },
    ];

    for (const msg of recentMessages) {
      llmMessages.push({
        role: msg.senderType === 'CLIENT' ? 'user' : 'assistant',
        content: msg.content,
      });
    }

    // Call LLM Service (respects tenant concurrency limit)
    const rawReply = await this.llmService.generateReply(agent.organizationId, llmMessages, {
      model: agent.model,
      temperature: agent.temperature,
    });

    // Pre-send validation immediately prior to initial dispatch
    const preCheck = await this.preSendValidator.validateBeforeSend(dialogId, jobCreatedAt);
    if (!preCheck.canSend) {
      this.logger.warn(`Aborted AI delivery for dialog ${dialogId}: Reason: ${preCheck.reason}`);
      return rawReply;
    }

    // Save full assistant message to DB with PENDING status (Item 5)
    const assistantMessage = await this.prisma.message.create({
      data: {
        dialogId,
        direction: 'OUTBOUND',
        senderType: 'AGENT',
        content: rawReply,
        status: 'PENDING',
      },
    });

    await this.prisma.dialog.update({
      where: { id: dialogId },
      data: {
        lastMessageAt: new Date(),
      },
    });

    // Check message splitting settings (Stage 5 Item 7)
    const splittingConfig = (agent.splittingConfig as any) || {};
    const isSplittingEnabled = splittingConfig?.enabled ?? false;

    const parts = this.splittingService.splitResponse(rawReply, {
      enabled: isSplittingEnabled,
      delimiter: splittingConfig?.delimiter ?? 'double_newline',
      customDelimiter: splittingConfig?.customDelimiter,
      delayMode: splittingConfig?.delayMode ?? 'fixed',
      fixedDelaySeconds: splittingConfig?.fixedDelaySeconds ?? 2,
      randomMinSeconds: splittingConfig?.randomMinSeconds ?? 2,
      randomMaxSeconds: splittingConfig?.randomMaxSeconds ?? 5,
    });

    // Part 0 (first part) is sent immediately
    if (parts.length > 0) {
      try {
        await this.whatsappService.sendMessage(agentId, dialog.clientPhone, parts[0].content);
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
        // Error BEFORE/DURING part 0 delivery: must throw to trigger BullMQ retry!
        throw err;
      }
    }

    // --- CRITICAL BOUNDARY: Part 0 has been delivered to client (Stage 4 Item 2) ---
    // Any error AFTER this point MUST NOT throw, because client already received part 0.
    // Errors must be logged, and task is considered successful (commitProcessingBuffer, no BullMQ duplicate retry).
    try {
      if (parts.length > 0) {
        await this.prisma.message.update({
          where: { id: assistantMessage.id },
          data: { status: 'SENT' },
        });
      }

      // Parts 1..N are scheduled as BullMQ delayed jobs with OutboundJob tracking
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
    } catch (postDeliveryErr: any) {
      this.logger.error(
        `Post-delivery failure after Part 0 was sent for dialog ${dialogId}: ${postDeliveryErr.message}. Suppressing error to avoid duplicate messages to client.`,
      );
    }

    return rawReply;
  }
}
