import {
  Controller,
  Post,
  Body,
  Param,
  HttpCode,
  HttpStatus,
  UseGuards,
  NotFoundException,
  ConflictException,
  BadRequestException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { OrchestratorService } from '../orchestrator/orchestrator.service';
import { LlmService } from '../llm/llm.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TenancyGuard } from '../../common/guards/tenancy.guard';
import { CurrentOrgId } from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { normalizePhone } from '../../common/utils/phone';

export class MockInboundDto {
  @IsString()
  @IsNotEmpty()
  agentId: string;

  @IsString()
  @IsNotEmpty()
  senderPhone: string;

  @IsString()
  @IsOptional()
  senderName?: string;

  @IsString()
  @IsNotEmpty()
  text: string;

  @IsString()
  @IsOptional()
  messageId?: string;
}

@UseGuards(JwtAuthGuard, TenancyGuard)
@Controller('api/mock')
export class MockController {
  constructor(
    private readonly orchestrator: OrchestratorService,
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    @Optional() private readonly llmService?: LlmService,
  ) {}

  @Post('inbound-message')
  @HttpCode(HttpStatus.OK)
  async simulateInboundMessage(
    @CurrentOrgId() orgId: string,
    @Body() body: MockInboundDto,
  ) {
    const provider = this.configService.get<string>('WHATSAPP_PROVIDER', 'mock').toLowerCase();
    if (provider !== 'mock') {
      throw new NotFoundException('Mock WhatsApp provider is not enabled');
    }

    const agent = await this.prisma.agent.findFirst({
      where: {
        id: body.agentId,
        organizationId: orgId,
      },
    });

    if (!agent) {
      throw new NotFoundException(`Agent with ID ${body.agentId} not found in this organization`);
    }

    if (this.llmService?.getMode() === 'live' && !agent.llmCredentialId) {
      throw new BadRequestException('Не подключён ключ ИИ: добавьте его в разделе «Провайдеры ИИ»');
    }

    const externalMessageId = body.messageId || `mock_${Date.now()}_${Math.random().toString(36).substring(7)}`;

    const senderPhone = normalizePhone(body.senderPhone) || body.senderPhone;

    return this.orchestrator.handleInboundMessage({
      agentId: body.agentId,
      senderPhone,
      senderName: body.senderName,
      text: body.text,
      externalMessageId,
    });
  }

  @Post('dialogs/:id/run-followup')
  @HttpCode(HttpStatus.OK)
  async runFollowup(
    @CurrentOrgId() orgId: string,
    @Param('id') dialogId: string,
  ) {
    const provider = this.configService.get<string>('WHATSAPP_PROVIDER', 'mock').toLowerCase();
    if (provider !== 'mock') {
      throw new NotFoundException('Mock WhatsApp provider is not enabled');
    }

    const dialog = await this.prisma.dialog.findFirst({
      where: { id: dialogId, organizationId: orgId },
    });
    if (!dialog) {
      throw new NotFoundException(`Диалог ${dialogId} не найден`);
    }
    if (!dialog.followUpAt) {
      throw new ConflictException('Дожим не запланирован');
    }

    await this.orchestrator.executeFollowUpStep(dialogId);
    return { status: 'OK', dialogId };
  }
}
