import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateAgentDto, UpdateAgentDto } from './dto/create-agent.dto';

@Injectable()
export class AgentsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(organizationId: string, dto: CreateAgentDto) {
    return this.prisma.agent.create({
      data: {
        organizationId,
        name: dto.name,
        systemPrompt: dto.systemPrompt,
        model: dto.model ?? 'gpt-4o-mini',
        temperature: dto.temperature ?? 0.5,
        bufferSeconds: dto.bufferSeconds ?? 0,
        isActive: dto.isActive ?? true,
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
          userIntervention: false,
          autoResumeHours: 0,
          ignoreFirstMessage: false,
          exemptionPhrases: [],
        }) as any,
        keywordConfig: (dto.keywordConfig ?? {
          stopPhrases: [],
          resumePhrases: [],
        }) as any,
        timezone: dto.timezone ?? 'Europe/Moscow',
        toolCallsLimit: dto.toolCallsLimit ?? 10,
      },
    });
  }

  async findAll(organizationId: string) {
    return this.prisma.agent.findMany({
      where: { organizationId },
      include: {
        connections: true,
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
        _count: { select: { dialogs: true } },
      },
    });
    if (!agent) {
      throw new NotFoundException(`Agent with ID ${id} not found in this organization`);
    }
    return agent;
  }

  async update(organizationId: string, id: string, dto: UpdateAgentDto) {
    await this.findOne(organizationId, id);
    return this.prisma.agent.update({
      where: { id },
      data: {
        name: dto.name,
        systemPrompt: dto.systemPrompt,
        model: dto.model,
        temperature: dto.temperature,
        bufferSeconds: dto.bufferSeconds,
        isActive: dto.isActive,
        contextConfig: dto.contextConfig ? (dto.contextConfig as any) : undefined,
        splittingConfig: dto.splittingConfig ? (dto.splittingConfig as any) : undefined,
        pauseConfig: dto.pauseConfig ? (dto.pauseConfig as any) : undefined,
        keywordConfig: dto.keywordConfig ? (dto.keywordConfig as any) : undefined,
        timezone: dto.timezone,
        toolCallsLimit: dto.toolCallsLimit,
      },
    });
  }

  async remove(organizationId: string, id: string) {
    await this.findOne(organizationId, id);
    return this.prisma.agent.delete({
      where: { id },
    });
  }
}
