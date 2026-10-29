import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  UseGuards,
} from '@nestjs/common';
import { FunctionsService } from './functions.service';
import { CreateFunctionDto, UpdateFunctionDto } from './dto/function.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TenancyGuard } from '../../common/guards/tenancy.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

@Controller('api/agents/:agentId/functions')
@UseGuards(JwtAuthGuard, TenancyGuard, RolesGuard)
export class FunctionsController {
  constructor(private readonly functionsService: FunctionsService) {}

  @Get()
  async list(
    @Param('agentId') agentId: string,
    @CurrentUser('organizationId') orgId: string,
  ) {
    return this.functionsService.list(orgId, agentId);
  }

  @Post()
  @Roles('OWNER', 'ADMIN')
  async create(
    @Param('agentId') agentId: string,
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: CreateFunctionDto,
  ) {
    return this.functionsService.create(orgId, agentId, dto);
  }

  @Patch(':id')
  @Roles('OWNER', 'ADMIN')
  async update(
    @Param('agentId') agentId: string,
    @Param('id') id: string,
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: UpdateFunctionDto,
  ) {
    return this.functionsService.update(orgId, agentId, id, dto);
  }

  @Delete(':id')
  @Roles('OWNER', 'ADMIN')
  async remove(
    @Param('agentId') agentId: string,
    @Param('id') id: string,
    @CurrentUser('organizationId') orgId: string,
  ) {
    return this.functionsService.remove(orgId, agentId, id);
  }
}
