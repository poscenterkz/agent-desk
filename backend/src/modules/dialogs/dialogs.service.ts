import {
  Injectable,
  NotFoundException,
  BadGatewayException,
  ConflictException,
  BadRequestException,
  Optional,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { WhatsAppService } from '../whatsapp/whatsapp.service';
import { OrchestratorQueueService } from '../orchestrator/orchestrator-queue.service';
import { OrchestratorService } from '../orchestrator/orchestrator.service';
import { llmErrorMessage } from '../llm/llm-error';
import { ListDialogsQueryDto } from './dto/dialog-query.dto';

export function createSnippet(content: string, q: string, maxLen: number = 200): string {
  if (!content) return '';
  const lowerContent = content.toLowerCase();
  const lowerQ = q.toLowerCase();
  const idx = lowerContent.indexOf(lowerQ);
  if (idx === -1) {
    return content.length <= maxLen ? content : content.slice(0, maxLen);
  }

  const half = Math.floor((maxLen - q.length) / 2);
  let start = Math.max(0, idx - half);
  let end = Math.min(content.length, start + maxLen);
  if (end - start < maxLen && start > 0) {
    start = Math.max(0, end - maxLen);
  }

  let snippet = content.slice(start, end);
  if (start > 0) snippet = '...' + snippet.slice(3);
  if (end < content.length) snippet = snippet.slice(0, -3) + '...';
  return snippet;
}

@Injectable()
export class DialogsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly whatsappService: WhatsAppService,
    private readonly queueService: OrchestratorQueueService,
    @Optional() @Inject(forwardRef(() => OrchestratorService)) private readonly orchestratorService?: OrchestratorService,
  ) {}

  async listDialogs(organizationId: string, query?: ListDialogsQueryDto, currentUserId?: string) {
    const where: any = { organizationId };

    if (query?.agentId) {
      where.agentId = query.agentId;
    }

    if (query?.status) {
      if (query.status === 'active') {
        where.isPaused = false;
        where.isBanned = false;
      } else if (query.status === 'paused') {
        where.isPaused = true;
      } else if (query.status === 'banned') {
        where.isBanned = true;
      } else if (query.status === 'error') {
        where.lastError = { not: null };
      } else if (query.status === 'draft') {
        where.aiDraft = { not: null };
      }
    }

    if (query?.assignee) {
      if (query.assignee === 'me') {
        where.assigneeId = currentUserId || '00000000-0000-0000-0000-000000000000';
      } else if (query.assignee === 'none' || query.assignee === 'unassigned') {
        where.assigneeId = null;
      } else {
        where.assigneeId = query.assignee;
      }
    }

    if (query?.before) {
      where.lastMessageAt = { lt: new Date(query.before) };
    }

    const q = query?.q ? query.q.trim() : '';
    if (q) {
      where.OR = [
        { clientName: { contains: q, mode: 'insensitive' } },
        { clientPhone: { contains: q, mode: 'insensitive' } },
        { messages: { some: { content: { contains: q, mode: 'insensitive' } } } },
      ];
    }

    const limit = query?.limit ? Number(query.limit) : 100;

    const dialogs = await this.prisma.dialog.findMany({
      where,
      include: {
        agent: {
          select: { id: true, name: true },
        },
        assignee: {
          select: { id: true, email: true },
        },
        messages: {
          take: 1,
          orderBy: { createdAt: 'desc' },
        },
      },
      orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });

    if (!q || dialogs.length === 0) {
      return dialogs.map((d) => ({
        ...d,
        matchedMessage: null,
      }));
    }

    const matchedMessages = await this.prisma.message.findMany({
      where: {
        dialogId: { in: dialogs.map((d) => d.id) },
        content: { contains: q, mode: 'insensitive' },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, dialogId: true, content: true, createdAt: true },
    });

    const firstMatchedByDialog = new Map<string, { id: string; content: string; createdAt: Date }>();
    for (const msg of matchedMessages) {
      if (!firstMatchedByDialog.has(msg.dialogId)) {
        firstMatchedByDialog.set(msg.dialogId, {
          id: msg.id,
          content: createSnippet(msg.content, q, 200),
          createdAt: msg.createdAt,
        });
      }
    }

    return dialogs.map((d) => ({
      ...d,
      matchedMessage: firstMatchedByDialog.get(d.id) ?? null,
    }));
  }

  async getCounts(organizationId: string, agentId?: string, currentUserId?: string) {
    const safeAgentId = agentId || null;
    const safeCurrentUserId = currentUserId || null;
    const res = await this.prisma.$queryRaw<any[]>`
      SELECT
        COUNT(*)::bigint AS "all",
        COUNT(CASE WHEN "isPaused" = false AND "isBanned" = false THEN 1 END)::bigint AS "active",
        COUNT(CASE WHEN "isPaused" = true THEN 1 END)::bigint AS "paused",
        COUNT(CASE WHEN "isBanned" = true THEN 1 END)::bigint AS "banned",
        COUNT(CASE WHEN "lastError" IS NOT NULL THEN 1 END)::bigint AS "error",
        COUNT(CASE WHEN "aiDraft" IS NOT NULL THEN 1 END)::bigint AS "draft",
        COUNT(CASE WHEN ${safeCurrentUserId}::uuid IS NOT NULL AND "assigneeId" = ${safeCurrentUserId}::uuid THEN 1 END)::bigint AS "mine"
      FROM dialogs
      WHERE "organizationId" = ${organizationId}::uuid
        AND (${safeAgentId}::uuid IS NULL OR "agentId" = ${safeAgentId}::uuid);
    `;

    return {
      all: res[0]?.all ? Number(res[0].all) : 0,
      active: res[0]?.active ? Number(res[0].active) : 0,
      paused: res[0]?.paused ? Number(res[0].paused) : 0,
      banned: res[0]?.banned ? Number(res[0].banned) : 0,
      error: res[0]?.error ? Number(res[0].error) : 0,
      draft: res[0]?.draft ? Number(res[0].draft) : 0,
      mine: res[0]?.mine ? Number(res[0].mine) : 0,
    };
  }

  async bulkAction(organizationId: string, ids: string[], action: string, assigneeId?: string | null) {
    const uniqueIds = Array.from(new Set(ids));
    const existing = await this.prisma.dialog.findMany({
      where: { id: { in: uniqueIds }, organizationId },
      select: { id: true },
    });

    const existingIds = existing.map((d) => d.id);
    const skipped = uniqueIds.length - existingIds.length;
    let updated = 0;

    if (action === 'assign') {
      if (assigneeId) {
        const member = await this.prisma.organizationMember.findUnique({
          where: {
            organizationId_userId: {
              organizationId,
              userId: assigneeId,
            },
          },
        });
        if (!member) {
          throw new BadRequestException('Пользователь не в команде');
        }
      }
      if (existingIds.length > 0) {
        await this.prisma.dialog.updateMany({
          where: { id: { in: existingIds } },
          data: { assigneeId: assigneeId ?? null },
        });
      }
      return { updated: existingIds.length, skipped };
    }

    for (const id of existingIds) {
      if (action === 'pause') {
        await this.setPauseStatus(id, organizationId, true);
      } else if (action === 'resume') {
        await this.setPauseStatus(id, organizationId, false);
      } else if (action === 'ban') {
        await this.setBanStatus(id, organizationId, true);
      } else if (action === 'unban') {
        await this.setBanStatus(id, organizationId, false);
      } else if (action === 'clear_error') {
        await this.prisma.dialog.update({
          where: { id },
          data: { lastError: null, lastErrorAt: null },
        });
      }
      updated++;
    }

    return { updated, skipped };
  }

  async setAssignee(dialogId: string, organizationId: string, userId: string | null) {
    const dialog = await this.prisma.dialog.findFirst({
      where: { id: dialogId, organizationId },
    });
    if (!dialog) {
      throw new NotFoundException(`Dialog not found: ${dialogId}`);
    }

    if (userId) {
      const member = await this.prisma.organizationMember.findUnique({
        where: {
          organizationId_userId: {
            organizationId,
            userId,
          },
        },
      });
      if (!member) {
        throw new BadRequestException('Пользователь не в команде');
      }
    }

    return this.prisma.dialog.update({
      where: { id: dialogId },
      data: { assigneeId: userId },
      include: {
        agent: { select: { id: true, name: true } },
        assignee: { select: { id: true, email: true } },
      },
    });
  }

  async deleteDraft(dialogId: string, organizationId: string) {
    const dialog = await this.prisma.dialog.findFirst({
      where: { id: dialogId, organizationId },
    });
    if (!dialog) {
      throw new NotFoundException(`Dialog not found: ${dialogId}`);
    }

    await this.prisma.dialog.update({
      where: { id: dialogId },
      data: {
        aiDraft: null,
        aiDraftAt: null,
        aiDraftTokens: 0,
        aiDraftKnowledgeRefs: null,
      },
    });
  }

  async regenerateDraft(dialogId: string, organizationId: string) {
    const dialog = await this.prisma.dialog.findFirst({
      where: { id: dialogId, organizationId },
      include: { agent: true },
    });
    if (!dialog) {
      throw new NotFoundException(`Dialog not found: ${dialogId}`);
    }
    if (dialog.agent.replyMode !== 'copilot') {
      throw new BadRequestException('Агент не в режиме копилота');
    }

    try {
      if (this.orchestratorService) {
        await this.orchestratorService.generateDraft(dialogId, dialog.agentId);
      }
    } catch (err: any) {
      throw new BadGatewayException(llmErrorMessage(err));
    }

    const updated = await this.prisma.dialog.findUnique({
      where: { id: dialogId },
      select: { aiDraft: true, aiDraftAt: true },
    });

    return {
      aiDraft: updated?.aiDraft ?? null,
      aiDraftAt: updated?.aiDraftAt ?? null,
    };
  }

  async getDialog(dialogId: string, organizationId: string) {
    const dialog = await this.prisma.dialog.findFirst({
      where: { id: dialogId, organizationId },
      include: {
        agent: { select: { id: true, name: true, replyMode: true } },
        assignee: { select: { id: true, email: true } },
      },
    });
    if (!dialog) {
      throw new NotFoundException(`Dialog not found: ${dialogId}`);
    }
    return dialog;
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
    currentUserId?: string,
    fromDraft?: boolean,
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

    // In copilot mode, operator messages do NOT pause the AI
    const isCopilot = dialog.agent?.replyMode === 'copilot';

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

    if (isCopilot) {
      shouldPause = false;
      if (hasResumePhrase) {
        shouldUnpause = true;
      }
    } else if (hasResumePhrase) {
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
    const tokensUsed = fromDraft ? (dialog.aiDraftTokens || 0) : 0;
    const message = await this.prisma.message.create({
      data: {
        dialogId,
        direction: 'OUTBOUND',
        senderType: 'OPERATOR',
        content: text,
        tokensUsed,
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

    // Auto-assign: if dialog is unassigned, assign to current operator
    const nextAssigneeId = dialog.assigneeId ?? (currentUserId || null);

    const dialogUpdateData: any = {
      lastMessageAt: now,
      lastOperatorMessageAt: now,
      isPaused: nextIsPaused,
      pausedAt: nextPausedAt,
      pauseReason: nextPauseReason,
      assigneeId: nextAssigneeId,
      followUpStep: 0,
      followUpAt: null,
      ...(shouldUnpause ? { filterOverridden: true } : {}),
    };

    if (fromDraft) {
      dialogUpdateData.aiDraft = null;
      dialogUpdateData.aiDraftAt = null;
      dialogUpdateData.aiDraftTokens = 0;
      dialogUpdateData.aiDraftKnowledgeRefs = null;
    }

    await this.prisma.dialog.update({
      where: { id: dialogId },
      data: dialogUpdateData,
    });

    if (this.queueService && typeof (this.queueService as any).cancelFollowUpJob === 'function') {
      await this.queueService.cancelFollowUpJob(dialogId).catch(() => {});
    }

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
      const sendRes = await this.whatsappService.sendMessage(dialog.agentId, dialog.clientPhone, text);
      return await this.prisma.message.update({
        where: { id: message.id },
        data: { status: 'SENT', externalId: (sendRes as any)?.messageId || null },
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
      if (this.queueService && typeof (this.queueService as any).cancelFollowUpJob === 'function') {
        await this.queueService.cancelFollowUpJob(dialogId).catch(() => {});
      }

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
          followUpStep: 0,
          followUpAt: null,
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
          filterOverridden: true,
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
      if (this.queueService && typeof (this.queueService as any).cancelFollowUpJob === 'function') {
        await this.queueService.cancelFollowUpJob(dialogId).catch(() => {});
      }

      await this.prisma.outboundJob.updateMany({
        where: { dialogId, status: 'PENDING' },
        data: { status: 'CANCELLED' },
      });
    }

    return this.prisma.dialog.update({
      where: { id: dialogId },
      data: {
        isBanned,
        ...(isBanned ? { followUpStep: 0, followUpAt: null } : {}),
      },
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

  async setActivePrompt(dialogId: string, orgId: string, promptId: string | null) {
    const dialog = await this.prisma.dialog.findFirst({
      where: { id: dialogId, organizationId: orgId },
      include: { agent: true },
    });

    if (!dialog) {
      throw new NotFoundException(`Dialog not found: ${dialogId}`);
    }

    if (promptId === 'main' || promptId === null) {
      return this.prisma.dialog.update({
        where: { id: dialogId },
        data: { activePromptId: null },
      });
    }

    const agentPrompts = (dialog.agent?.prompts as any[]) || [];
    const exists = agentPrompts.some((p: any) => p.id === promptId);
    if (!exists) {
      throw new BadRequestException('Промпт не найден');
    }

    return this.prisma.dialog.update({
      where: { id: dialogId },
      data: { activePromptId: promptId },
    });
  }
}
