import {
  Controller,
  Get,
  Post,
  Param,
  Body,
  Req,
  Res,
  Ip,
} from '@nestjs/common';
import { TeamService } from './team.service';
import { AcceptInvitationDto } from './dto/team.dto';
import { Request, Response } from 'express';

@Controller('api/invitations')
export class InvitationsController {
  constructor(private readonly teamService: TeamService) {}

  @Get(':token')
  async getInvitation(
    @Param('token') token: string,
    @Ip() ip: string,
    @Req() req: Request,
  ) {
    const clientIp = (req.headers['x-forwarded-for'] as string) || ip || 'unknown-ip';
    this.teamService.checkRateLimit(clientIp);
    return this.teamService.getInvitationByToken(token);
  }

  @Post(':token/accept')
  async acceptInvitation(
    @Param('token') token: string,
    @Body() dto: AcceptInvitationDto,
    @Ip() ip: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const clientIp = (req.headers['x-forwarded-for'] as string) || ip || 'unknown-ip';
    this.teamService.checkRateLimit(clientIp);
    return this.teamService.acceptInvitation(token, dto.password, res);
  }
}
