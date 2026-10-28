import { Controller, Post, Get, Param, UseGuards, NotFoundException } from '@nestjs/common';
import { WhatsAppService } from './whatsapp.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TenancyGuard } from '../../common/guards/tenancy.guard';
import { CurrentOrgId } from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';

@UseGuards(JwtAuthGuard, TenancyGuard)
@Controller('api/agents/:id/whatsapp')
export class WhatsAppController {
  constructor(
    private readonly whatsappService: WhatsAppService,
    private readonly prisma: PrismaService,
  ) {}

  private async ensureAgentOwnership(agentId: string, orgId: string) {
    const agent = await this.prisma.agent.findFirst({
      where: { id: agentId, organizationId: orgId },
    });
    if (!agent) {
      throw new NotFoundException(`Agent with ID ${agentId} not found in this organization`);
    }
    return agent;
  }

  @Post('connect')
  async connect(@CurrentOrgId() orgId: string, @Param('id') agentId: string) {
    await this.ensureAgentOwnership(agentId, orgId);
    return this.whatsappService.connect(orgId, agentId);
  }

  @Get('status')
  async getStatus(@CurrentOrgId() orgId: string, @Param('id') agentId: string) {
    await this.ensureAgentOwnership(agentId, orgId);
    return this.whatsappService.getStatus(orgId, agentId);
  }

  @Post('disconnect')
  async disconnect(@CurrentOrgId() orgId: string, @Param('id') agentId: string) {
    await this.ensureAgentOwnership(agentId, orgId);
    return this.whatsappService.disconnect(orgId, agentId);
  }

  @Post('mock-scan')
  async mockScan(@CurrentOrgId() orgId: string, @Param('id') agentId: string) {
    await this.ensureAgentOwnership(agentId, orgId);
    return this.whatsappService.mockScan(orgId, agentId);
  }
}
