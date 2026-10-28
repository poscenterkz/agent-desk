import { Controller, Get, Post, Body, Patch, Param, Delete, UseGuards } from '@nestjs/common';
import { AgentsService } from './agents.service';
import { CreateAgentDto, UpdateAgentDto } from './dto/create-agent.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TenancyGuard } from '../../common/guards/tenancy.guard';
import { CurrentOrgId } from '../../common/decorators/current-user.decorator';

@UseGuards(JwtAuthGuard, TenancyGuard)
@Controller('api/agents')
export class AgentsController {
  constructor(private readonly agentsService: AgentsService) {}

  @Post()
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

  @Patch(':id')
  update(
    @CurrentOrgId() orgId: string,
    @Param('id') id: string,
    @Body() updateAgentDto: UpdateAgentDto,
  ) {
    return this.agentsService.update(orgId, id, updateAgentDto);
  }

  @Delete(':id')
  remove(@CurrentOrgId() orgId: string, @Param('id') id: string) {
    return this.agentsService.remove(orgId, id);
  }
}
