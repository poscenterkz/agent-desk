import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  ConflictException,
  UnauthorizedException,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from '../auth/auth.service';
import { JwtService } from '@nestjs/jwt';
import { CreateInvitationDto } from './dto/team.dto';
import { Role } from '@prisma/client';
import { Response } from 'express';
import * as crypto from 'crypto';
import * as bcrypt from 'bcryptjs';

@Injectable()
export class TeamService {
  private ipRateLimitMap = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly authService: AuthService,
    private readonly jwtService: JwtService,
  ) {}

  checkRateLimit(ip: string, limit = 20, windowMs = 60000) {
    const now = Date.now();
    const entry = this.ipRateLimitMap.get(ip);
    if (!entry || entry.resetAt <= now) {
      this.ipRateLimitMap.set(ip, { count: 1, resetAt: now + windowMs });
      return;
    }
    entry.count++;
    if (entry.count > limit) {
      throw new HttpException(
        'Слишком много запросов. Попробуйте позже.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  async getMembers(organizationId: string, currentUserId: string) {
    const members = await this.prisma.organizationMember.findMany({
      where: { organizationId },
      include: {
        user: {
          select: { id: true, email: true },
        },
      },
    });

    const roleOrder: Record<string, number> = {
      OWNER: 1,
      ADMIN: 2,
      OPERATOR: 3,
    };

    const formatted = members.map((m) => ({
      userId: m.userId,
      email: m.user.email,
      role: m.role,
      joinedAt: m.createdAt,
      isMe: m.userId === currentUserId,
    }));

    formatted.sort((a, b) => {
      const orderA = roleOrder[a.role] ?? 99;
      const orderB = roleOrder[b.role] ?? 99;
      if (orderA !== orderB) {
        return orderA - orderB;
      }
      return a.email.localeCompare(b.email);
    });

    return formatted;
  }

  async updateMemberRole(
    organizationId: string,
    currentUserId: string,
    targetUserId: string,
    newRole: 'ADMIN' | 'OPERATOR',
  ) {
    if (targetUserId === currentUserId) {
      throw new BadRequestException('Нельзя изменить свою роль');
    }

    const member = await this.prisma.organizationMember.findUnique({
      where: {
        organizationId_userId: {
          organizationId,
          userId: targetUserId,
        },
      },
      include: { user: { select: { email: true } } },
    });

    if (!member) {
      throw new NotFoundException('Участник не найден в этой организации');
    }

    if (member.role === 'OWNER') {
      throw new BadRequestException('Нельзя изменить роль владельца организации');
    }

    const updated = await this.prisma.organizationMember.update({
      where: {
        organizationId_userId: {
          organizationId,
          userId: targetUserId,
        },
      },
      data: { role: newRole as Role },
      include: { user: { select: { email: true } } },
    });

    return {
      userId: updated.userId,
      email: updated.user.email,
      role: updated.role,
      joinedAt: updated.createdAt,
    };
  }

  async removeMember(
    organizationId: string,
    currentUserId: string,
    currentUserRole: string,
    targetUserId: string,
  ) {
    if (targetUserId === currentUserId) {
      throw new BadRequestException('Нельзя удалить себя');
    }

    const target = await this.prisma.organizationMember.findUnique({
      where: {
        organizationId_userId: {
          organizationId,
          userId: targetUserId,
        },
      },
    });

    if (!target) {
      throw new NotFoundException('Участник не найден в этой организации');
    }

    if (target.role === 'OWNER') {
      throw new BadRequestException('Нельзя удалить владельца организации');
    }

    if (currentUserRole === 'ADMIN' && target.role === 'ADMIN') {
      throw new ForbiddenException('Администратор не может удалить другого администратора');
    }

    await this.prisma.$transaction([
      this.prisma.organizationMember.delete({
        where: {
          organizationId_userId: {
            organizationId,
            userId: targetUserId,
          },
        },
      }),
      this.prisma.dialog.updateMany({
        where: {
          organizationId,
          assigneeId: targetUserId,
        },
        data: {
          assigneeId: null,
        },
      }),
    ]);
  }

  async getInvitations(organizationId: string) {
    const invitations = await this.prisma.invitation.findMany({
      where: {
        organizationId,
        acceptedAt: null,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      include: {
        invitedBy: { select: { email: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    return invitations.map((inv) => ({
      id: inv.id,
      email: inv.email,
      role: inv.role,
      expiresAt: inv.expiresAt,
      createdAt: inv.createdAt,
      invitedByEmail: inv.invitedBy.email,
    }));
  }

  async createInvitation(
    organizationId: string,
    currentUserId: string,
    dto: CreateInvitationDto,
  ) {
    const email = dto.email.toLowerCase().trim();

    const existingMember = await this.prisma.organizationMember.findFirst({
      where: { organizationId, user: { email } },
    });
    if (existingMember) {
      throw new ConflictException('Пользователь уже в команде');
    }

    const memberOtherOrg = await this.prisma.organizationMember.findFirst({
      where: { user: { email }, organizationId: { not: organizationId } },
    });
    if (memberOtherOrg) {
      throw new ConflictException('Этот email уже состоит в другой организации');
    }

    // Revoke previous active invitations
    await this.prisma.invitation.updateMany({
      where: {
        organizationId,
        email,
        acceptedAt: null,
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });

    const rawToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    const inv = await this.prisma.invitation.create({
      data: {
        organizationId,
        email,
        role: dto.role,
        tokenHash,
        expiresAt,
        invitedById: currentUserId,
      },
      include: {
        invitedBy: { select: { email: true } },
      },
    });

    const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3002';
    const inviteUrl = `${frontendUrl}/invite/${rawToken}`;

    return {
      invitation: {
        id: inv.id,
        email: inv.email,
        role: inv.role,
        expiresAt: inv.expiresAt,
        createdAt: inv.createdAt,
        invitedByEmail: inv.invitedBy.email,
      },
      inviteUrl,
    };
  }

  async revokeInvitation(organizationId: string, invitationId: string) {
    const inv = await this.prisma.invitation.findFirst({
      where: { id: invitationId, organizationId },
    });
    if (!inv) {
      throw new NotFoundException('Приглашение не найдено');
    }

    await this.prisma.invitation.update({
      where: { id: inv.id },
      data: { revokedAt: new Date() },
    });
  }

  async getInvitationByToken(token: string) {
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const inv = await this.prisma.invitation.findUnique({
      where: { tokenHash },
      include: {
        organization: { select: { name: true } },
      },
    });

    if (!inv) {
      throw new NotFoundException('Приглашение не найдено');
    }

    let status: 'pending' | 'expired' | 'accepted' | 'revoked';
    if (inv.revokedAt) {
      status = 'revoked';
    } else if (inv.acceptedAt) {
      status = 'accepted';
    } else if (inv.expiresAt < new Date()) {
      status = 'expired';
    } else {
      status = 'pending';
    }

    const user = await this.prisma.user.findUnique({
      where: { email: inv.email },
    });

    return {
      organizationName: inv.organization.name,
      email: inv.email,
      role: inv.role,
      expiresAt: inv.expiresAt,
      status,
      userExists: !!user,
    };
  }

  async acceptInvitation(token: string, password: string, res: Response) {
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const inv = await this.prisma.invitation.findUnique({
      where: { tokenHash },
    });

    if (!inv) {
      throw new NotFoundException('Приглашение не найдено');
    }

    if (inv.revokedAt || inv.acceptedAt || inv.expiresAt < new Date()) {
      throw new HttpException('Приглашение недействительно', HttpStatus.GONE); // 410
    }

    const existingMembership = await this.prisma.organizationMember.findFirst({
      where: { user: { email: inv.email } },
    });

    if (existingMembership) {
      if (existingMembership.organizationId === inv.organizationId) {
        throw new ConflictException('Пользователь уже в команде');
      }
      throw new ConflictException('Этот email уже состоит в другой организации');
    }

    let user = await this.prisma.user.findUnique({
      where: { email: inv.email },
    });

    if (user) {
      const isMatch = await bcrypt.compare(password, user.passwordHash);
      if (!isMatch) {
        throw new UnauthorizedException('Неверный пароль');
      }
    } else {
      if (!password || password.length < 8) {
        throw new BadRequestException('Пароль должен содержать не менее 8 символов');
      }
      const salt = await bcrypt.genSalt(10);
      const passwordHash = await bcrypt.hash(password, salt);
      user = await this.prisma.user.create({
        data: {
          email: inv.email,
          passwordHash,
        },
      });
    }

    await this.prisma.$transaction([
      this.prisma.organizationMember.create({
        data: {
          organizationId: inv.organizationId,
          userId: user.id,
          role: inv.role as Role,
        },
      }),
      this.prisma.invitation.update({
        where: { id: inv.id },
        data: { acceptedAt: new Date() },
      }),
    ]);

    const payload = {
      sub: user.id,
      email: user.email,
      organizationId: inv.organizationId,
      role: inv.role,
    };
    const accessToken = this.jwtService.sign(payload);
    const rawRefreshToken = await this.authService.createRefreshToken(user.id);
    this.authService.setRefreshTokenCookie(res, rawRefreshToken);

    return {
      accessToken,
      user: {
        id: user.id,
        email: user.email,
        organizationId: inv.organizationId,
        organizationRole: inv.role,
      },
    };
  }
}
