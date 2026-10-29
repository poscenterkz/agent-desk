import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TenancyGuard } from '../../common/guards/tenancy.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { LlmService } from './llm.service';
import { LlmCredentialsService } from './llm-credentials.service';
import { CreateLlmCredentialDto, UpdateLlmCredentialDto } from './dto/llm-credential.dto';

@Controller('api/llm')
@UseGuards(JwtAuthGuard, TenancyGuard)
export class LlmController {
  constructor(
    private readonly llmService: LlmService,
    private readonly credentialsService: LlmCredentialsService,
  ) {}

  @Get('providers')
  getProviders() {
    return this.credentialsService.getProvidersCatalog(this.llmService.getMode());
  }

  @Get('credentials')
  listCredentials(@CurrentUser('organizationId') orgId: string) {
    return this.credentialsService.listCredentials(orgId);
  }

  @Post('credentials')
  @UseGuards(RolesGuard)
  @Roles('OWNER', 'ADMIN')
  createCredential(
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: CreateLlmCredentialDto,
  ) {
    return this.credentialsService.createCredential(orgId, dto);
  }

  @Patch('credentials/:id')
  @UseGuards(RolesGuard)
  @Roles('OWNER', 'ADMIN')
  updateCredential(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
    @Body() dto: UpdateLlmCredentialDto,
  ) {
    return this.credentialsService.updateCredential(orgId, id, dto);
  }

  @Delete('credentials/:id')
  @UseGuards(RolesGuard)
  @Roles('OWNER', 'ADMIN')
  deleteCredential(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
  ) {
    return this.credentialsService.deleteCredential(orgId, id);
  }

  @Post('credentials/:id/check')
  @UseGuards(RolesGuard)
  @Roles('OWNER', 'ADMIN')
  checkCredential(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
  ) {
    return this.credentialsService.checkCredential(orgId, id);
  }

  @Get('credentials/:id/models')
  getCredentialModels(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
  ) {
    return this.credentialsService.getModels(orgId, id);
  }

  /**
   * @deprecated Старый эндпоинт каталога моделей. Используйте GET /api/llm/providers и GET /api/llm/credentials/:id/models.
   */
  @Get('models')
  getModels() {
    return this.llmService.getModelsCatalog();
  }
}
