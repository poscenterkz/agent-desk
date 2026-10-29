import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { IsBoolean, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { DialogsService } from './dialogs.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TenancyGuard } from '../../common/guards/tenancy.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import {
  ListDialogsQueryDto,
  DialogCountsQueryDto,
  BulkActionDto,
  AssignDialogDto,
} from './dto/dialog-query.dto';

class SendOperatorMessageDto {
  @IsString()
  @IsNotEmpty()
  text: string;

  @IsBoolean()
  @IsOptional()
  pauseAi?: boolean;

  @IsBoolean()
  @IsOptional()
  fromDraft?: boolean;
}

class SetPauseDto {
  @IsBoolean()
  isPaused: boolean;
}

class SetBanDto {
  @IsBoolean()
  isBanned: boolean;
}

class SetPromptDto {
  @IsOptional()
  promptId?: string | null;
}

@Controller('api/dialogs')
@UseGuards(JwtAuthGuard, TenancyGuard)
export class DialogsController {
  constructor(private readonly dialogsService: DialogsService) {}

  @Get()
  async listDialogs(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('sub') currentUserId: string,
    @Query() query: ListDialogsQueryDto,
  ) {
    return this.dialogsService.listDialogs(orgId, query, currentUserId);
  }

  @Get('counts')
  async getCounts(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('sub') currentUserId: string,
    @Query() query: DialogCountsQueryDto,
  ) {
    return this.dialogsService.getCounts(orgId, query.agentId, currentUserId);
  }

  @Post('bulk')
  async bulkAction(
    @CurrentUser('organizationId') orgId: string,
    @Body() body: BulkActionDto,
  ) {
    return this.dialogsService.bulkAction(orgId, body.ids, body.action, body.assigneeId);
  }

  @Get(':id')
  async getDialog(
    @Param('id') dialogId: string,
    @CurrentUser('organizationId') orgId: string,
  ) {
    return this.dialogsService.getDialog(dialogId, orgId);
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
    @CurrentUser('sub') currentUserId: string,
    @Body() body: SendOperatorMessageDto,
  ) {
    return this.dialogsService.sendOperatorMessage(
      dialogId,
      orgId,
      body.text,
      body.pauseAi,
      currentUserId,
      body.fromDraft,
    );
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

  @Patch(':id/assignee')
  async setAssignee(
    @Param('id') dialogId: string,
    @CurrentUser('organizationId') orgId: string,
    @Body() body: AssignDialogDto,
  ) {
    return this.dialogsService.setAssignee(dialogId, orgId, body.userId ?? null);
  }

  @Patch(':id/prompt')
  async setActivePrompt(
    @Param('id') dialogId: string,
    @CurrentUser('organizationId') orgId: string,
    @Body() body: SetPromptDto,
  ) {
    return this.dialogsService.setActivePrompt(dialogId, orgId, body.promptId ?? null);
  }

  @Post(':id/draft/regenerate')
  async regenerateDraft(
    @Param('id') dialogId: string,
    @CurrentUser('organizationId') orgId: string,
  ) {
    return this.dialogsService.regenerateDraft(dialogId, orgId);
  }

  @Delete(':id/draft')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteDraft(
    @Param('id') dialogId: string,
    @CurrentUser('organizationId') orgId: string,
  ) {
    return this.dialogsService.deleteDraft(dialogId, orgId);
  }

  @Get(':id/function-calls')
  async getFunctionCalls(
    @Param('id') dialogId: string,
    @CurrentUser('organizationId') orgId: string,
  ) {
    return this.dialogsService.getFunctionCalls(dialogId, orgId);
  }
}
