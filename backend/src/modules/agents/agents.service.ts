import { Injectable, NotFoundException, ConflictException, BadRequestException, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateAgentDto,
  UpdateAgentDto,
  validateAgentPrompts,
  validateScheduleConfig,
  validateFollowUpConfig,
} from './dto/create-agent.dto';
import { localDayStart } from '../../common/utils/day-start';
import { resolveModel } from '../llm/models';
import { normalizePhone } from '../../common/utils/phone';
import { LlmCredentialsService } from '../llm/llm-credentials.service';
import { getProviderCatalogEntry } from '../llm/provider-catalog';

@Injectable()
export class AgentsService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly llmCredentialsService?: LlmCredentialsService,
  ) {}

  private async resolveDefaultModel(organizationId: string, credentialId: string): Promise<string | null> {
    if (this.llmCredentialsService) {
      const modelsResult = await this.llmCredentialsService.getModels(organizationId, credentialId);
      return modelsResult.defaultModel;
    }
    const cred = await this.prisma.llmCredential.findFirst({
      where: { id: credentialId, organizationId },
    });
    if (!cred) return null;
    const entry = getProviderCatalogEntry(cred.provider);
    return entry?.recommended.fast[0]?.id || entry?.recommended.smart[0]?.id || null;
  }

  async create(organizationId: string, dto: CreateAgentDto) {
    validateAgentPrompts(dto.prompts);

    if (dto.knowledgeConfig?.sourceIds && dto.knowledgeConfig.sourceIds.length > 0) {
      const sourceIds = dto.knowledgeConfig.sourceIds;
      const count = await this.prisma.knowledgeSource.count({
        where: { id: { in: sourceIds }, organizationId },
      });
      if (count !== sourceIds.length) {
        throw new BadRequestException('Источник знаний не найден');
      }
    }

    validateScheduleConfig(dto.scheduleConfig);
    validateFollowUpConfig(dto.followUpConfig);

    let targetModel: string;
    if (dto.llmCredentialId) {
      const cred = await this.prisma.llmCredential.findFirst({
        where: { id: dto.llmCredentialId, organizationId },
      });
      if (!cred) {
        throw new BadRequestException('Ключ ИИ не найден');
      }

      if (!dto.model || dto.model.trim() === '') {
        const defaultModel = await this.resolveDefaultModel(organizationId, dto.llmCredentialId);
        if (!defaultModel) {
          throw new BadRequestException('Выберите модель');
        }
        targetModel = defaultModel;
      } else {
        targetModel = dto.model.trim();
      }
    } else {
      targetModel = dto.model && dto.model.trim() !== '' ? dto.model.trim() : 'openai/gpt-4o-mini';
    }

    return this.prisma.agent.create({
      data: {
        organizationId,
        name: dto.name,
        systemPrompt: dto.systemPrompt,
        model: targetModel,
        llmCredentialId: dto.llmCredentialId ?? null,
        temperature: dto.temperature ?? 0.5,
        bufferSeconds: dto.bufferSeconds ?? 0,
        isActive: dto.isActive ?? true,
        replyMode: dto.replyMode ?? 'auto',
        contextConfig: (dto.contextConfig ?? {
          maxMessages: 30,
          maxAgeHours: 0,
        }) as any,
        splittingConfig: (dto.splittingConfig ?? {
          enabled: false,
          delimiter: 'double_newline',
          delayMode: 'fixed',
          fixedDelaySeconds: 2,
          randomMinSeconds: 2,
          randomMaxSeconds: 5,
        }) as any,
        pauseConfig: (dto.pauseConfig ?? {
          userIntervention: true,
          autoResumeHours: 0,
          ignoreFirstMessage: false,
          exemptionPhrases: [],
        }) as any,
        keywordConfig: (dto.keywordConfig ?? {
          stopPhrases: [],
          resumePhrases: [],
        }) as any,
        replyFilter: (dto.replyFilter ? this.processReplyFilter(dto.replyFilter) : {
          skipExistingChats: true,
          stopList: [],
        }) as any,
        limitsConfig: (dto.limitsConfig ?? {
          dailyTokens: 0,
          clientDailyTokens: 0,
          limitMessage: '',
        }) as any,
        prompts: (dto.prompts ?? []) as any,
        knowledgeConfig: (dto.knowledgeConfig ?? {
          enabled: false,
          sourceIds: [],
          topK: 4,
          maxChars: 3000,
        }) as any,
        scheduleConfig: (dto.scheduleConfig ?? {
          enabled: false,
          days: {},
          offHoursMode: 'silent',
          offHoursMessage: '',
        }) as any,
        followUpConfig: (dto.followUpConfig ?? {
          enabled: false,
          steps: [],
        }) as any,
        timezone: dto.timezone ?? 'Asia/Almaty',
        toolCallsLimit: dto.toolCallsLimit ?? 10,
      },
      include: {
        connections: true,
        llmCredential: { select: { id: true, label: true, provider: true, status: true } },
        _count: { select: { dialogs: true } },
      },
    });
  }

  async findAll(organizationId: string) {
    return this.prisma.agent.findMany({
      where: { organizationId },
      include: {
        connections: true,
        llmCredential: { select: { id: true, label: true, provider: true, status: true } },
        _count: {
          select: { dialogs: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(organizationId: string, id: string) {
    const agent = await this.prisma.agent.findFirst({
      where: { id, organizationId },
      include: {
        connections: true,
        llmCredential: { select: { id: true, label: true, provider: true, status: true } },
        _count: { select: { dialogs: true } },
      },
    });
    if (!agent) {
      throw new NotFoundException(`Agent with ID ${id} not found in this organization`);
    }
    return agent;
  }

  async update(organizationId: string, id: string, dto: UpdateAgentDto) {
    const existing = await this.findOne(organizationId, id);

    if (dto.prompts !== undefined) {
      validateAgentPrompts(dto.prompts);

      const newPromptIds = new Set((dto.prompts ?? []).map((p) => p.id));
      const functionsReferencing = await this.prisma.agentFunction.findMany({
        where: {
          agentId: id,
          targetPromptId: { not: null },
        },
        select: { name: true, targetPromptId: true },
      });

      const missingUsages = functionsReferencing.filter(
        (f) => f.targetPromptId !== 'main' && !newPromptIds.has(f.targetPromptId!),
      );

      if (missingUsages.length > 0) {
        const names = missingUsages.map((f) => f.name).join(', ');
        throw new ConflictException(`Промпт используется функциями: ${names}`);
      }
    }

    if (dto.knowledgeConfig?.sourceIds && dto.knowledgeConfig.sourceIds.length > 0) {
      const sourceIds = dto.knowledgeConfig.sourceIds;
      const count = await this.prisma.knowledgeSource.count({
        where: { id: { in: sourceIds }, organizationId },
      });
      if (count !== sourceIds.length) {
        throw new BadRequestException('Источник знаний не найден');
      }
    }

    validateScheduleConfig(dto.scheduleConfig);
    validateFollowUpConfig(dto.followUpConfig);

    if (dto.llmCredentialId !== undefined) {
      if (dto.llmCredentialId !== null) {
        const cred = await this.prisma.llmCredential.findFirst({
          where: { id: dto.llmCredentialId, organizationId },
        });
        if (!cred) {
          throw new BadRequestException('Ключ ИИ не найден');
        }
      }
    }

    let resolvedModel: string | undefined = undefined;
    const isNewCredential =
      dto.llmCredentialId !== undefined &&
      dto.llmCredentialId !== null &&
      dto.llmCredentialId !== existing.llmCredentialId;

    if (isNewCredential && (dto.model === undefined || dto.model.trim() === '')) {
      const defaultModel = await this.resolveDefaultModel(organizationId, dto.llmCredentialId!);
      if (!defaultModel) {
        throw new BadRequestException('Выберите модель');
      }
      resolvedModel = defaultModel;
    } else if (dto.model !== undefined) {
      if (dto.model.trim() === '') {
        const currentCredId = dto.llmCredentialId !== undefined ? dto.llmCredentialId : existing.llmCredentialId;
        if (currentCredId) {
          const defaultModel = await this.resolveDefaultModel(organizationId, currentCredId);
          if (!defaultModel) {
            throw new BadRequestException('Выберите модель');
          }
          resolvedModel = defaultModel;
        } else {
          throw new BadRequestException('Выберите модель');
        }
      } else {
        resolvedModel = dto.model.trim();
      }
    }

    return this.prisma.agent.update({
      where: { id },
      data: {
        name: dto.name,
        systemPrompt: dto.systemPrompt,
        model: resolvedModel,
        llmCredentialId: dto.llmCredentialId,
        temperature: dto.temperature,
        bufferSeconds: dto.bufferSeconds,
        isActive: dto.isActive,
        replyMode: dto.replyMode,
        contextConfig: dto.contextConfig ? (dto.contextConfig as any) : undefined,
        splittingConfig: dto.splittingConfig ? (dto.splittingConfig as any) : undefined,
        pauseConfig: dto.pauseConfig ? (dto.pauseConfig as any) : undefined,
        keywordConfig: dto.keywordConfig ? (dto.keywordConfig as any) : undefined,
        replyFilter: dto.replyFilter !== undefined ? (this.processReplyFilter(dto.replyFilter) as any) : undefined,
        limitsConfig: dto.limitsConfig ? (dto.limitsConfig as any) : undefined,
        prompts: dto.prompts !== undefined ? (dto.prompts as any) : undefined,
        knowledgeConfig: dto.knowledgeConfig !== undefined ? (dto.knowledgeConfig as any) : undefined,
        scheduleConfig: dto.scheduleConfig !== undefined ? (dto.scheduleConfig as any) : undefined,
        followUpConfig: dto.followUpConfig !== undefined ? (dto.followUpConfig as any) : undefined,
        timezone: dto.timezone,
        toolCallsLimit: dto.toolCallsLimit,
      },
      include: {
        connections: true,
        llmCredential: { select: { id: true, label: true, provider: true, status: true } },
        _count: { select: { dialogs: true } },
      },
    });
  }

  async remove(organizationId: string, id: string) {
    await this.findOne(organizationId, id);
    return this.prisma.agent.delete({
      where: { id },
    });
  }

  async getUsage(organizationId: string, id: string) {
    const agent = await this.findOne(organizationId, id);
    const tz = agent.timezone || 'Europe/Moscow';
    const now = new Date();
    const dayStart = localDayStart(tz, now);

    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const parts = formatter.formatToParts(now);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    const dateStr = `${y}-${m}-${d}`;

    const limitsConfig = (agent.limitsConfig as any) || {};
    const dailyTokens = Number(limitsConfig.dailyTokens ?? 0);
    const clientDailyTokens = Number(limitsConfig.clientDailyTokens ?? 0);

    const result = await this.prisma.$queryRaw<any[]>`
      WITH client_usage AS (
        SELECT
          m."dialogId",
          COALESCE(SUM(m."tokensUsed"), 0)::bigint AS tokens
        FROM messages m
        JOIN dialogs d ON m."dialogId" = d.id
        WHERE d."agentId" = ${id}::uuid
          AND m."createdAt" >= ${dayStart}
        GROUP BY m."dialogId"
      )
      SELECT
        COALESCE(SUM(tokens), 0)::bigint AS "tokensToday",
        COALESCE(
          COUNT(CASE WHEN ${clientDailyTokens} > 0 AND tokens >= ${clientDailyTokens} THEN 1 END),
          0
        )::bigint AS "clientsAtLimit"
      FROM client_usage;
    `;

    const tokensToday = result[0]?.tokensToday ? Number(result[0].tokensToday) : 0;
    const clientsAtLimit = result[0]?.clientsAtLimit ? Number(result[0].clientsAtLimit) : 0;

    return {
      date: dateStr,
      timezone: tz,
      tokensToday,
      dailyTokens,
      clientDailyTokens,
      clientsAtLimit,
    };
  }

  private processReplyFilter(replyFilter?: any) {
    if (!replyFilter) {
      return {
        skipExistingChats: true,
        stopList: [],
      };
    }
    const skipExistingChats = replyFilter.skipExistingChats ?? true;
    const rawList = Array.isArray(replyFilter.stopList) ? replyFilter.stopList : [];
    const normalizedSet = new Set<string>();
    for (const item of rawList) {
      const trimmed = typeof item === 'string' ? item.trim() : '';
      const normalized = normalizePhone(trimmed);
      if (!normalized) {
        throw new BadRequestException(`Неверный номер в стоп-листе: ${item}`);
      }
      normalizedSet.add(normalized);
    }
    return {
      skipExistingChats,
      stopList: Array.from(normalizedSet),
    };
  }
}
