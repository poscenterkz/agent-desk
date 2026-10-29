import { Controller, Post, Get, Param, Body, UseGuards, NotFoundException } from '@nestjs/common';
import { WhatsAppService } from './whatsapp.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TenancyGuard } from '../../common/guards/tenancy.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentOrgId } from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';

@UseGuards(JwtAuthGuard, TenancyGuard, RolesGuard)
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
  @Roles('OWNER', 'ADMIN')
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
  @Roles('OWNER', 'ADMIN')
  async disconnect(@CurrentOrgId() orgId: string, @Param('id') agentId: string) {
    await this.ensureAgentOwnership(agentId, orgId);
    return this.whatsappService.disconnect(orgId, agentId);
  }

  @Post('pairing-code')
  @Roles('OWNER', 'ADMIN')
  async getPairingCode(
    @CurrentOrgId() orgId: string,
    @Param('id') agentId: string,
    @Body() body: { phone: string },
  ) {
    await this.ensureAgentOwnership(agentId, orgId);
    return this.whatsappService.getPairingCode(orgId, agentId, body?.phone);
  }

  @Post('mock-scan')
  @Roles('OWNER', 'ADMIN')
  async mockScan(@CurrentOrgId() orgId: string, @Param('id') agentId: string) {
    await this.ensureAgentOwnership(agentId, orgId);
    return this.whatsappService.mockScan(orgId, agentId);
  }
}
