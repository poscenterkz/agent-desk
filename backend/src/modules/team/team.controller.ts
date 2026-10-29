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
  Req,
} from '@nestjs/common';
import { TeamService } from './team.service';
import { UpdateMemberRoleDto, CreateInvitationDto } from './dto/team.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TenancyGuard } from '../../common/guards/tenancy.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser, CurrentOrgId } from '../../common/decorators/current-user.decorator';

@UseGuards(JwtAuthGuard, TenancyGuard, RolesGuard)
@Controller('api/team')
export class TeamController {
  constructor(private readonly teamService: TeamService) {}

  @Get('members')
  async getMembers(
    @CurrentOrgId() orgId: string,
    @CurrentUser('sub') currentUserId: string,
  ) {
    return this.teamService.getMembers(orgId, currentUserId);
  }

  @Patch('members/:userId')
  @Roles('OWNER')
  async updateMemberRole(
    @CurrentOrgId() orgId: string,
    @CurrentUser('sub') currentUserId: string,
    @Param('userId') targetUserId: string,
    @Body() dto: UpdateMemberRoleDto,
  ) {
    return this.teamService.updateMemberRole(
      orgId,
      currentUserId,
      targetUserId,
      dto.role,
    );
  }

  @Delete('members/:userId')
  @Roles('OWNER', 'ADMIN')
  @HttpCode(HttpStatus.NO_CONTENT)
  async removeMember(
    @CurrentOrgId() orgId: string,
    @CurrentUser('sub') currentUserId: string,
    @Req() req: any,
    @Param('userId') targetUserId: string,
  ) {
    const callerRole = req.memberRole || req.user?.role || 'OPERATOR';
    return this.teamService.removeMember(
      orgId,
      currentUserId,
      callerRole,
      targetUserId,
    );
  }

  @Get('invitations')
  @Roles('OWNER', 'ADMIN')
  async getInvitations(@CurrentOrgId() orgId: string) {
    return this.teamService.getInvitations(orgId);
  }

  @Post('invitations')
  @Roles('OWNER', 'ADMIN')
  @HttpCode(HttpStatus.CREATED)
  async createInvitation(
    @CurrentOrgId() orgId: string,
    @CurrentUser('sub') currentUserId: string,
    @Body() dto: CreateInvitationDto,
  ) {
    return this.teamService.createInvitation(orgId, currentUserId, dto);
  }

  @Delete('invitations/:id')
  @Roles('OWNER', 'ADMIN')
  @HttpCode(HttpStatus.NO_CONTENT)
  async revokeInvitation(
    @CurrentOrgId() orgId: string,
    @Param('id') invitationId: string,
  ) {
    return this.teamService.revokeInvitation(orgId, invitationId);
  }
}
