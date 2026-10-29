import { Controller, Get, Post, Body, Patch, Param, Delete, UseGuards } from '@nestjs/common';
import { AgentsService } from './agents.service';
import { CreateAgentDto, UpdateAgentDto } from './dto/create-agent.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TenancyGuard } from '../../common/guards/tenancy.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentOrgId } from '../../common/decorators/current-user.decorator';

@UseGuards(JwtAuthGuard, TenancyGuard, RolesGuard)
@Controller('api/agents')
export class AgentsController {
  constructor(private readonly agentsService: AgentsService) {}

  @Post()
  @Roles('OWNER', 'ADMIN')
  create(@CurrentOrgId() orgId: string, @Body() createAgentDto: CreateAgentDto) {
    return this.agentsService.create(orgId, createAgentDto);
  }

  @Get()
  findAll(@CurrentOrgId() orgId: string) {
    return this.agentsService.findAll(orgId);
  }

  @Get(':id')
  findOne(@CurrentOrgId() orgId: string, @Param('id') id: string) {
    return this.agentsService.findOne(orgId, id);
  }

  @Get(':id/usage')
  getUsage(@CurrentOrgId() orgId: string, @Param('id') id: string) {
    return this.agentsService.getUsage(orgId, id);
  }

  @Patch(':id')
  @Roles('OWNER', 'ADMIN')
  update(
    @CurrentOrgId() orgId: string,
    @Param('id') id: string,
    @Body() updateAgentDto: UpdateAgentDto,
  ) {
    return this.agentsService.update(orgId, id, updateAgentDto);
  }

  @Delete(':id')
  @Roles('OWNER', 'ADMIN')
  remove(@CurrentOrgId() orgId: string, @Param('id') id: string) {
    return this.agentsService.remove(orgId, id);
  }
}
