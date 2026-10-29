import { Injectable, ConflictException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service';
import { RegisterDto, LoginDto } from './dto/register.dto';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import { Response } from 'express';

const REFRESH_TOKEN_COOKIE_NAME = 'refresh_token';
const REFRESH_TOKEN_DAYS = 30;
const REFRESH_TOKEN_MS = REFRESH_TOKEN_DAYS * 24 * 60 * 60 * 1000;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
  ) {}

  private hashToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  private generateRandomToken(): string {
    return crypto.randomBytes(32).toString('hex');
  }

  setRefreshTokenCookie(res: Response, rawToken: string) {
    res.cookie(REFRESH_TOKEN_COOKIE_NAME, rawToken, {
      httpOnly: true,
      path: '/api/auth',
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: REFRESH_TOKEN_MS,
    });
  }

  clearRefreshTokenCookie(res: Response) {
    res.clearCookie(REFRESH_TOKEN_COOKIE_NAME, {
      httpOnly: true,
      path: '/api/auth',
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
    });
  }

  public async createRefreshToken(userId: string): Promise<string> {
    const rawToken = this.generateRandomToken();
    const tokenHash = this.hashToken(rawToken);
    const expiresAt = new Date(Date.now() + REFRESH_TOKEN_MS);

    await this.prisma.refreshToken.create({
      data: {
        userId,
        tokenHash,
        expiresAt,
      },
    });

    return rawToken;
  }

  async register(dto: RegisterDto, res?: Response) {
    const existing = await this.prisma.user.findUnique({
      where: { email: dto.email.toLowerCase() },
    });
    if (existing) {
      throw new ConflictException('User with this email already exists');
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(dto.password, salt);

    const slug = dto.organizationName.toLowerCase().replace(/[^a-z0-9]/g, '-') + '-' + Math.random().toString(36).substring(2, 6);

    const result = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: dto.email.toLowerCase(),
          passwordHash,
        },
      });

      const org = await tx.organization.create({
        data: {
          name: dto.organizationName,
          slug,
          maxConcurrentLlmJobs: 5,
        },
      });

      await tx.organizationMember.create({
        data: {
          organizationId: org.id,
          userId: user.id,
          role: 'OWNER',
        },
      });

      return { user, org };
    });

    const payload = {
      sub: result.user.id,
      email: result.user.email,
      organizationId: result.org.id,
      role: 'OWNER',
    };

    const accessToken = this.jwtService.sign(payload);

    // Create refresh token & set cookie
    const rawRefreshToken = await this.createRefreshToken(result.user.id);
    if (res) {
      this.setRefreshTokenCookie(res, rawRefreshToken);
    }

    return {
      accessToken,
      user: {
        id: result.user.id,
        email: result.user.email,
        organizationId: result.org.id,
        organizationRole: 'OWNER',
      },
    };
  }

  async login(dto: LoginDto, res?: Response) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email.toLowerCase() },
      include: {
        memberships: {
          include: { organization: true },
        },
      },
    });

    if (!user) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const isMatch = await bcrypt.compare(dto.password, user.passwordHash);
    if (!isMatch) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const primaryMembership = user.memberships[0];
    if (!primaryMembership) {
      throw new UnauthorizedException('User does not belong to any organization');
    }

    const payload = {
      sub: user.id,
      email: user.email,
      organizationId: primaryMembership.organizationId,
      role: primaryMembership.role,
    };

    const accessToken = this.jwtService.sign(payload);

    // Create refresh token & set cookie
    const rawRefreshToken = await this.createRefreshToken(user.id);
    if (res) {
      this.setRefreshTokenCookie(res, rawRefreshToken);
    }

    return {
      accessToken,
      user: {
        id: user.id,
        email: user.email,
        organizationId: primaryMembership.organizationId,
        organizationRole: primaryMembership.role,
      },
    };
  }

  async refresh(rawRefreshToken?: string, res?: Response) {
    if (!rawRefreshToken) {
      throw new UnauthorizedException('Refresh token is required');
    }

    const tokenHash = this.hashToken(rawRefreshToken);
    const tokenRecord = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: {
        user: {
          include: {
            memberships: true,
          },
        },
      },
    });

    if (!tokenRecord) {
      if (res) {
        this.clearRefreshTokenCookie(res);
      }
      throw new UnauthorizedException('Invalid refresh token');
    }

    const now = new Date();

    const generateAccessToken = () => {
      const primaryMembership = tokenRecord.user.memberships[0];
      return this.jwtService.sign({
        sub: tokenRecord.user.id,
        email: tokenRecord.user.email,
        organizationId: primaryMembership?.organizationId,
        role: primaryMembership?.role,
      });
    };

    // If token is already revoked: check 30s Grace Window
    if (tokenRecord.revokedAt !== null) {
      const revokedAtMs = new Date(tokenRecord.revokedAt).getTime();
      const ageMs = now.getTime() - revokedAtMs;

      // Grace window conditions:
      // 1. Revoked by rotation (replacedById !== null)
      // 2. Revoked less than 30s ago (ageMs < 30000)
      // 3. Successor token (replacedById) is still active (revokedAt === null)
      if (tokenRecord.replacedById !== null && ageMs < 30000) {
        const successor = await this.prisma.refreshToken.findUnique({
          where: { id: tokenRecord.replacedById },
        });

        if (successor && successor.revokedAt === null) {
          // Tab race condition within 30s grace window: return access token without rotating cookie
          return { accessToken: generateAccessToken() };
        }
      }

      // Reuse detection: revoked > 30s, or revoked without replacement, or successor revoked
      await this.prisma.refreshToken.updateMany({
        where: { userId: tokenRecord.userId },
        data: { revokedAt: now },
      });
      if (res) {
        this.clearRefreshTokenCookie(res);
      }
      throw new UnauthorizedException('Refresh token has been revoked (reuse detected)');
    }

    // Check expiration
    if (tokenRecord.expiresAt < now) {
      if (res) {
        this.clearRefreshTokenCookie(res);
      }
      throw new UnauthorizedException('Refresh token expired');
    }

    // Normal Token Rotation
    const newRawToken = this.generateRandomToken();
    const newTokenHash = this.hashToken(newRawToken);
    const expiresAt = new Date(Date.now() + REFRESH_TOKEN_MS);

    const newRecord = await this.prisma.refreshToken.create({
      data: {
        userId: tokenRecord.userId,
        tokenHash: newTokenHash,
        expiresAt,
      },
    });

    // Atomic rotation: only update if revokedAt is still null
    const rotateResult = await this.prisma.refreshToken.updateMany({
      where: {
        id: tokenRecord.id,
        revokedAt: null,
      },
      data: {
        revokedAt: now,
        replacedById: newRecord.id,
      },
    });

    if (rotateResult.count === 0) {
      // Race: another request already rotated this token concurrently
      await this.prisma.refreshToken.delete({ where: { id: newRecord.id } }).catch(() => {});

      const updatedRecord = await this.prisma.refreshToken.findUnique({
        where: { id: tokenRecord.id },
      });

      if (
        updatedRecord?.replacedById &&
        updatedRecord?.revokedAt &&
        now.getTime() - new Date(updatedRecord.revokedAt).getTime() < 30000
      ) {
        const successor = await this.prisma.refreshToken.findUnique({
          where: { id: updatedRecord.replacedById },
        });
        if (successor && successor.revokedAt === null) {
          return { accessToken: generateAccessToken() };
        }
      }

      // If outside grace window or successor revoked:
      await this.prisma.refreshToken.updateMany({
        where: { userId: tokenRecord.userId },
        data: { revokedAt: now },
      });
      if (res) {
        this.clearRefreshTokenCookie(res);
      }
      throw new UnauthorizedException('Refresh token has been revoked (reuse detected)');
    }

    if (res) {
      this.setRefreshTokenCookie(res, newRawToken);
    }

    return { accessToken: generateAccessToken() };
  }

  async logout(rawRefreshToken?: string, res?: Response) {
    if (rawRefreshToken) {
      const tokenHash = this.hashToken(rawRefreshToken);
      await this.prisma.refreshToken.updateMany({
        where: { tokenHash, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }

    if (res) {
      this.clearRefreshTokenCookie(res);
    }
  }

  async getProfile(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        memberships: {
          include: { organization: true },
        },
      },
    });
    if (!user) {
      throw new UnauthorizedException('User not found');
    }
    const primaryMembership = user.memberships[0];
    return {
      id: user.id,
      email: user.email,
      currentOrganizationId: primaryMembership?.organizationId ?? null,
      organizations: user.memberships.map((m) => ({
        id: m.organization.id,
        name: m.organization.name,
        role: m.role,
      })),
    };
  }
}
