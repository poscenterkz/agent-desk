import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TenancyGuard } from '../../common/guards/tenancy.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentOrgId } from '../../common/decorators/current-user.decorator';
import { KnowledgeService } from './knowledge.service';
import {
  CreateKnowledgeSourceDto,
  UpdateKnowledgeSourceDto,
  SearchKnowledgeDto,
} from './dto/knowledge.dto';

@UseGuards(JwtAuthGuard, TenancyGuard, RolesGuard)
@Controller('api/knowledge')
export class KnowledgeController {
  constructor(private readonly knowledgeService: KnowledgeService) {}

  @Get()
  list(@CurrentOrgId() orgId: string) {
    return this.knowledgeService.list(orgId);
  }

  @Post()
  @Roles('OWNER', 'ADMIN')
  @HttpCode(HttpStatus.CREATED)
  create(@CurrentOrgId() orgId: string, @Body() dto: CreateKnowledgeSourceDto) {
    return this.knowledgeService.create(orgId, dto);
  }

  @Post('search')
  search(@CurrentOrgId() orgId: string, @Body() dto: SearchKnowledgeDto) {
    return this.knowledgeService.search(orgId, dto.query, dto.sourceIds, dto.topK ?? 5);
  }

  @Get(':id')
  get(@CurrentOrgId() orgId: string, @Param('id') id: string) {
    return this.knowledgeService.get(orgId, id);
  }

  @Patch(':id')
  @Roles('OWNER', 'ADMIN')
  update(
    @CurrentOrgId() orgId: string,
    @Param('id') id: string,
    @Body() dto: UpdateKnowledgeSourceDto,
  ) {
    return this.knowledgeService.update(orgId, id, dto);
  }

  @Delete(':id')
  @Roles('OWNER', 'ADMIN')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@CurrentOrgId() orgId: string, @Param('id') id: string) {
    await this.knowledgeService.remove(orgId, id);
  }

  @Get(':id/chunks')
  getChunks(@CurrentOrgId() orgId: string, @Param('id') id: string) {
    return this.knowledgeService.getChunks(orgId, id);
  }
}
