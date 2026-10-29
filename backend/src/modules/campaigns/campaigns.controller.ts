import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TenancyGuard } from '../../common/guards/tenancy.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CampaignsService } from './campaigns.service';
import {
  CreateCampaignDto,
  UpdateCampaignDto,
  AddRecipientsDto,
  StartCampaignDto,
  ListRecipientsQueryDto,
} from './dto/campaign.dto';

@Controller('api/campaigns')
@UseGuards(JwtAuthGuard, TenancyGuard)
export class CampaignsController {
  constructor(private readonly campaignsService: CampaignsService) {}

  @Get()
  async listCampaigns(@CurrentUser('organizationId') orgId: string) {
    return this.campaignsService.listCampaigns(orgId);
  }

  @Post()
  @UseGuards(RolesGuard)
  @Roles('OWNER', 'ADMIN')
  async createCampaign(
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: CreateCampaignDto,
  ) {
    return this.campaignsService.createCampaign(orgId, dto);
  }

  @Get(':id')
  async getCampaign(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
  ) {
    return this.campaignsService.getCampaign(orgId, id);
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles('OWNER', 'ADMIN')
  async updateCampaign(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
    @Body() dto: UpdateCampaignDto,
  ) {
    return this.campaignsService.updateCampaign(orgId, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(RolesGuard)
  @Roles('OWNER', 'ADMIN')
  async deleteCampaign(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
  ) {
    await this.campaignsService.deleteCampaign(orgId, id);
  }

  @Post(':id/recipients')
  @UseGuards(RolesGuard)
  @Roles('OWNER', 'ADMIN')
  async addRecipients(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
    @Body() dto: AddRecipientsDto,
  ) {
    return this.campaignsService.addRecipients(orgId, id, dto);
  }

  @Delete(':id/recipients')
  @UseGuards(RolesGuard)
  @Roles('OWNER', 'ADMIN')
  async deleteRecipients(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
  ) {
    return this.campaignsService.deleteRecipients(orgId, id);
  }

  @Get(':id/recipients')
  async listRecipients(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
    @Query() query: ListRecipientsQueryDto,
  ) {
    return this.campaignsService.listRecipients(orgId, id, query);
  }

  @Post(':id/preview')
  async previewCampaign(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
  ) {
    return this.campaignsService.previewCampaign(orgId, id);
  }

  @Post(':id/start')
  @UseGuards(RolesGuard)
  @Roles('OWNER', 'ADMIN')
  async startCampaign(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
    @Body() dto: StartCampaignDto,
  ) {
    return this.campaignsService.startCampaign(orgId, id, dto);
  }

  @Post(':id/pause')
  @UseGuards(RolesGuard)
  @Roles('OWNER', 'ADMIN')
  async pauseCampaign(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
  ) {
    return this.campaignsService.pauseCampaign(orgId, id);
  }

  @Post(':id/resume')
  @UseGuards(RolesGuard)
  @Roles('OWNER', 'ADMIN')
  async resumeCampaign(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
  ) {
    return this.campaignsService.resumeCampaign(orgId, id);
  }

  @Post(':id/cancel')
  @UseGuards(RolesGuard)
  @Roles('OWNER', 'ADMIN')
  async cancelCampaign(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
  ) {
    return this.campaignsService.cancelCampaign(orgId, id);
  }
}
