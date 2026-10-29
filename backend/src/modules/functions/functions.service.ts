import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateFunctionDto,
  UpdateFunctionDto,
  FunctionParameterDto,
  FunctionWebhookDto,
} from './dto/function.dto';

@Injectable()
export class FunctionsService {
  constructor(private readonly prisma: PrismaService) {}

  private validateParameters(parameters: FunctionParameterDto[]) {
    const seen = new Set<string>();
    for (const p of parameters) {
      if (seen.has(p.name)) {
        throw new BadRequestException(`Имена параметров должны быть уникальными: "${p.name}" повторяется`);
      }
      seen.add(p.name);
    }
  }

  private validateWebhook(webhook?: FunctionWebhookDto | null) {
    if (webhook && webhook.url) {
      try {
        const u = new URL(webhook.url);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') {
          throw new BadRequestException('webhook.url должен иметь протокол http или https');
        }
      } catch (err: any) {
        if (err instanceof BadRequestException) throw err;
        throw new BadRequestException('webhook.url должен быть корректным URL (http/https)');
      }
    }
  }

  private validateTemplateText(responseMode?: string, templateText?: string | null) {
    if (responseMode === 'template') {
      if (!templateText || templateText.trim().length === 0) {
        throw new BadRequestException('templateText обязателен при responseMode="template"');
      }
    }
  }

  async list(organizationId: string, agentId: string) {
    const agent = await this.prisma.agent.findFirst({
      where: { id: agentId, organizationId },
    });
    if (!agent) {
      throw new NotFoundException(`Agent with ID ${agentId} not found`);
    }

    return this.prisma.agentFunction.findMany({
      where: { agentId },
      orderBy: { createdAt: 'asc' },
    });
  }

  async create(organizationId: string, agentId: string, dto: CreateFunctionDto) {
    const agent = await this.prisma.agent.findFirst({
      where: { id: agentId, organizationId },
    });
    if (!agent) {
      throw new NotFoundException(`Agent with ID ${agentId} not found`);
    }

    if (dto.parameters) {
      this.validateParameters(dto.parameters);
    }

    this.validateTemplateText(dto.responseMode, dto.templateText);
    this.validateWebhook(dto.webhook);

    const existing = await this.prisma.agentFunction.findUnique({
      where: {
        agentId_name: {
          agentId,
          name: dto.name,
        },
      },
    });

    if (existing) {
      throw new ConflictException(`Функция с именем "${dto.name}" уже существует для этого агента`);
    }

    const afterAction = dto.afterAction ?? 'continue';
    let targetPromptId: string | null = null;
    if (afterAction === 'switch_prompt') {
      const target = dto.targetPromptId;
      const agentPrompts = (agent.prompts as any[]) || [];
      if (!target || (target !== 'main' && !agentPrompts.some((p: any) => p.id === target))) {
        throw new BadRequestException('Промпт не найден');
      }
      targetPromptId = target;
    }

    return this.prisma.agentFunction.create({
      data: {
        agentId,
        name: dto.name,
        description: dto.description,
        isActive: dto.isActive ?? true,
        parameters: (dto.parameters ?? []) as any,
        responseMode: dto.responseMode ?? 'ai',
        templateText: dto.templateText ?? null,
        afterAction,
        targetPromptId,
        saveToVariables: dto.saveToVariables ?? true,
        webhook: dto.webhook ? (dto.webhook as any) : undefined,
      },
    });
  }

  async update(organizationId: string, agentId: string, id: string, dto: UpdateFunctionDto) {
    const agent = await this.prisma.agent.findFirst({
      where: { id: agentId, organizationId },
    });
    if (!agent) {
      throw new NotFoundException(`Agent with ID ${agentId} not found`);
    }

    const existing = await this.prisma.agentFunction.findFirst({
      where: { id, agentId },
    });
    if (!existing) {
      throw new NotFoundException(`Function with ID ${id} not found for this agent`);
    }

    if (dto.parameters) {
      this.validateParameters(dto.parameters);
    }

    if (dto.webhook !== undefined) {
      this.validateWebhook(dto.webhook);
    }

    const targetMode = dto.responseMode ?? existing.responseMode;
    const targetTemplate = dto.templateText !== undefined ? dto.templateText : existing.templateText;
    this.validateTemplateText(targetMode, targetTemplate);

    if (dto.name && dto.name !== existing.name) {
      const duplicate = await this.prisma.agentFunction.findUnique({
        where: {
          agentId_name: {
            agentId,
            name: dto.name,
          },
        },
      });
      if (duplicate) {
        throw new ConflictException(`Функция с именем "${dto.name}" уже существует для этого агента`);
      }
    }

    const targetAfterAction = dto.afterAction !== undefined ? dto.afterAction : existing.afterAction;
    let targetPromptId: string | null = existing.targetPromptId;
    if (targetAfterAction === 'switch_prompt') {
      const target = dto.targetPromptId !== undefined ? dto.targetPromptId : existing.targetPromptId;
      const agentPrompts = (agent.prompts as any[]) || [];
      if (!target || (target !== 'main' && !agentPrompts.some((p: any) => p.id === target))) {
        throw new BadRequestException('Промпт не найден');
      }
      targetPromptId = target;
    } else if (dto.afterAction !== undefined) {
      targetPromptId = null;
    }

    return this.prisma.agentFunction.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.parameters !== undefined ? { parameters: dto.parameters as any } : {}),
        ...(dto.responseMode !== undefined ? { responseMode: dto.responseMode } : {}),
        ...(dto.templateText !== undefined ? { templateText: dto.templateText } : {}),
        ...(dto.afterAction !== undefined ? { afterAction: dto.afterAction } : {}),
        ...(dto.afterAction !== undefined || dto.targetPromptId !== undefined ? { targetPromptId } : {}),
        ...(dto.saveToVariables !== undefined ? { saveToVariables: dto.saveToVariables } : {}),
        ...(dto.webhook !== undefined ? { webhook: dto.webhook ? (dto.webhook as any) : null } : {}),
      },
    });
  }

  async remove(organizationId: string, agentId: string, id: string) {
    const agent = await this.prisma.agent.findFirst({
      where: { id: agentId, organizationId },
    });
    if (!agent) {
      throw new NotFoundException(`Agent with ID ${agentId} not found`);
    }

    const existing = await this.prisma.agentFunction.findFirst({
      where: { id, agentId },
    });
    if (!existing) {
      throw new NotFoundException(`Function with ID ${id} not found for this agent`);
    }

    await this.prisma.agentFunction.delete({
      where: { id },
    });

    return { ok: true };
  }
}
