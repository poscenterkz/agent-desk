import {
  Controller,
  Post,
  Body,
  HttpCode,
  HttpStatus,
  UseGuards,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { OrchestratorService } from '../orchestrator/orchestrator.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TenancyGuard } from '../../common/guards/tenancy.guard';
import { CurrentOrgId } from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';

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

    const externalMessageId = body.messageId || `mock_${Date.now()}_${Math.random().toString(36).substring(7)}`;

    return this.orchestrator.handleInboundMessage({
      agentId: body.agentId,
      senderPhone: body.senderPhone,
      senderName: body.senderName,
      text: body.text,
      externalMessageId,
    });
  }
}
