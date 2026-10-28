import { Controller, Get, Post, Patch, Body, Param, Query, UseGuards } from '@nestjs/common';
import { IsBoolean, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { DialogsService } from './dialogs.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TenancyGuard } from '../../common/guards/tenancy.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

class SendOperatorMessageDto {
  @IsString()
  @IsNotEmpty()
  text: string;

  @IsBoolean()
  @IsOptional()
  pauseAi?: boolean;
}

class SetPauseDto {
  @IsBoolean()
  isPaused: boolean;
}

class SetBanDto {
  @IsBoolean()
  isBanned: boolean;
}

@Controller('api/dialogs')
@UseGuards(JwtAuthGuard, TenancyGuard)
export class DialogsController {
  constructor(private readonly dialogsService: DialogsService) {}

  @Get()
  async listDialogs(
    @CurrentUser('organizationId') orgId: string,
    @Query('agentId') agentId?: string,
  ) {
    return this.dialogsService.listDialogs(orgId, agentId);
  }

  @Get(':id/messages')
  async getMessages(
    @Param('id') dialogId: string,
    @CurrentUser('organizationId') orgId: string,
  ) {
    return this.dialogsService.getDialogMessages(dialogId, orgId);
  }

  @Post(':id/messages')
  async sendOperatorMessage(
    @Param('id') dialogId: string,
    @CurrentUser('organizationId') orgId: string,
    @Body() body: SendOperatorMessageDto,
  ) {
    return this.dialogsService.sendOperatorMessage(dialogId, orgId, body.text, body.pauseAi);
  }

  @Patch(':id/pause')
  async setPauseStatus(
    @Param('id') dialogId: string,
    @CurrentUser('organizationId') orgId: string,
    @Body() body: SetPauseDto,
  ) {
    return this.dialogsService.setPauseStatus(dialogId, orgId, body.isPaused);
  }

  @Patch(':id/ban')
  async setBanStatus(
    @Param('id') dialogId: string,
    @CurrentUser('organizationId') orgId: string,
    @Body() body: SetBanDto,
  ) {
    return this.dialogsService.setBanStatus(dialogId, orgId, body.isBanned);
  }

  @Get(':id/function-calls')
  async getFunctionCalls(
    @Param('id') dialogId: string,
    @CurrentUser('organizationId') orgId: string,
  ) {
    return this.dialogsService.getFunctionCalls(dialogId, orgId);
  }
}
