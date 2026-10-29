import { ExecutionContext, ForbiddenException, ConflictException, BadRequestException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import * as crypto from 'crypto';
import { RolesGuard } from '../src/common/guards/roles.guard';
import { TeamService } from '../src/modules/team/team.service';
import { DialogsService } from '../src/modules/dialogs/dialogs.service';

describe('Stage 12 - Team, Permissions & Assignee', () => {
  describe('RolesGuard matrix', () => {
    let reflector: Reflector;
    let prismaMock: any;
    let guard: RolesGuard;

    beforeEach(() => {
      reflector = new Reflector();
      prismaMock = {
        organizationMember: {
          findUnique: jest.fn(),
        },
      };
      guard = new RolesGuard(reflector, prismaMock as any);
    });

    function createMockContext(roleInDb?: string, allowedRoles?: string[], userOrgId = 'org-1'): ExecutionContext {
      jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(allowedRoles);

      if (roleInDb) {
        prismaMock.organizationMember.findUnique.mockResolvedValue({
          role: roleInDb,
        });
      } else {
        prismaMock.organizationMember.findUnique.mockResolvedValue(null);
      }

      return {
        getHandler: () => {},
        getClass: () => {},
        switchToHttp: () => ({
          getRequest: () => ({
            user: { userId: 'user-1', organizationId: userOrgId },
          }),
        }),
      } as unknown as ExecutionContext;
    }

    it('should allow access if no roles specified on endpoint', async () => {
      const ctx = createMockContext('OPERATOR', undefined);
      const res = await guard.canActivate(ctx);
      expect(res).toBe(true);
    });

    it('should allow OWNER when [OWNER, ADMIN] is required', async () => {
      const ctx = createMockContext('OWNER', ['OWNER', 'ADMIN']);
      const res = await guard.canActivate(ctx);
      expect(res).toBe(true);
    });

    it('should allow ADMIN when [OWNER, ADMIN] is required', async () => {
      const ctx = createMockContext('ADMIN', ['OWNER', 'ADMIN']);
      const res = await guard.canActivate(ctx);
      expect(res).toBe(true);
    });

    it('should throw 403 Forbidden for OPERATOR when [OWNER, ADMIN] is required', async () => {
      const ctx = createMockContext('OPERATOR', ['OWNER', 'ADMIN']);
      await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
    });

    it('should throw 403 Forbidden if user is not a member of organization', async () => {
      const ctx = createMockContext(undefined, ['OPERATOR']);
      await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
    });
  });

  describe('TeamService: Invitations & Members', () => {
    let teamService: TeamService;
    let prismaMock: any;
    let authServiceMock: any;
    let jwtServiceMock: any;

    beforeEach(() => {
      prismaMock = {
        invitation: {
          findMany: jest.fn(),
          findUnique: jest.fn(),
          findFirst: jest.fn(),
          create: jest.fn(),
          update: jest.fn(),
          updateMany: jest.fn(),
        },
        organizationMember: {
          findMany: jest.fn(),
          findUnique: jest.fn(),
          findFirst: jest.fn(),
          create: jest.fn(),
          update: jest.fn(),
          delete: jest.fn(),
        },
        organization: {
          findUnique: jest.fn(),
        },
        user: {
          findUnique: jest.fn(),
          create: jest.fn(),
        },
        dialog: {
          updateMany: jest.fn(),
        },
        $transaction: jest.fn().mockImplementation((promises) => Promise.all(promises)),
      };

      authServiceMock = {
        login: jest.fn().mockResolvedValue({ accessToken: 'access', user: { id: 'user-1' } }),
        createRefreshToken: jest.fn().mockResolvedValue('refresh-token'),
      };

      jwtServiceMock = {
        sign: jest.fn().mockReturnValue('mock-jwt-token'),
      };

      teamService = new TeamService(prismaMock, authServiceMock, jwtServiceMock);
    });

    it('should hash invitation token via SHA-256 and store hash in DB', async () => {
      prismaMock.organizationMember.findFirst.mockResolvedValue(null);
      prismaMock.invitation.create.mockImplementation(({ data }) =>
        Promise.resolve({
          id: 'inv-1',
          ...data,
          invitedBy: { email: 'owner@agentdesk.test' },
        }),
      );

      const res = await teamService.createInvitation('org-1', 'user-owner', {
        email: 'test@example.com',
        role: 'OPERATOR',
      });

      expect(res.inviteUrl).toBeDefined();
      const rawToken = res.inviteUrl.split('/invite/')[1];
      expect(rawToken).toBeDefined();

      // Verify that token stored in DB is sha256 hash of rawToken
      const expectedHash = crypto.createHash('sha256').update(rawToken).digest('hex');
      expect(prismaMock.invitation.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            tokenHash: expectedHash,
            email: 'test@example.com',
            role: 'OPERATOR',
          }),
        }),
      );
    });

    it('should throw 409 Conflict if invited email is already member of org', async () => {
      prismaMock.organizationMember.findFirst.mockResolvedValue({ id: 'mem-1' });

      await expect(
        teamService.createInvitation('org-1', 'user-owner', {
          email: 'exists@example.com',
          role: 'ADMIN',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('should return invitation public info and compute expired status if expiresAt is in past', async () => {
      const rawToken = 'plain-token-123';
      const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

      prismaMock.invitation.findUnique.mockResolvedValue({
        id: 'inv-exp',
        tokenHash,
        email: 'exp@example.com',
        role: 'OPERATOR',
        revokedAt: null,
        acceptedAt: null,
        expiresAt: new Date(Date.now() - 3600000), // 1 hour ago
        organization: { id: 'org-1', name: 'Test Org' },
      });
      prismaMock.user.findUnique.mockResolvedValue(null);

      const info = await teamService.getInvitationByToken(rawToken);
      expect(info.status).toBe('expired');
      expect(info.organizationName).toBe('Test Org');
      expect(info.userExists).toBe(false);
    });

    it('should enforce 1 user = 1 org constraint on accept (409 Conflict)', async () => {
      const rawToken = 'token-123';
      const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

      prismaMock.invitation.findUnique.mockResolvedValue({
        id: 'inv-1',
        tokenHash,
        email: 'user@example.com',
        role: 'OPERATOR',
        revokedAt: null,
        acceptedAt: null,
        expiresAt: new Date(Date.now() + 86400000),
        organizationId: 'org-new',
        organization: { id: 'org-new', name: 'New Org' },
      });

      // Existing user already belongs to another org
      prismaMock.user.findUnique.mockResolvedValue({
        id: 'user-existing',
        email: 'user@example.com',
        passwordHash: '$2a$10$xyz',
      });
      prismaMock.organizationMember.findFirst.mockResolvedValue({
        organizationId: 'org-other',
      });

      await expect(
        teamService.acceptInvitation(rawToken, 'pass', {} as any),
      ).rejects.toThrow(ConflictException);
    });

    it('should prevent deleting OWNER or changing OWNER role', async () => {
      prismaMock.organizationMember.findUnique.mockResolvedValue({
        id: 'mem-owner',
        userId: 'user-owner',
        organizationId: 'org-1',
        role: 'OWNER',
      });

      // Cannot change owner role
      await expect(
        teamService.updateMemberRole('org-1', 'user-admin', 'user-owner', 'ADMIN'),
      ).rejects.toThrow(BadRequestException);

      // Cannot remove owner
      await expect(
        teamService.removeMember('org-1', 'user-admin', 'ADMIN', 'user-owner'),
      ).rejects.toThrow(BadRequestException);
    });

    it('should prevent member from removing themselves or downgrading themselves', async () => {
      prismaMock.organizationMember.findUnique.mockResolvedValue({
        id: 'mem-admin',
        userId: 'user-admin',
        organizationId: 'org-1',
        role: 'ADMIN',
      });

      // Cannot remove yourself
      await expect(
        teamService.removeMember('org-1', 'user-admin', 'ADMIN', 'user-admin'),
      ).rejects.toThrow(BadRequestException);

      // Cannot downgrade yourself
      await expect(
        teamService.updateMemberRole('org-1', 'user-admin', 'user-admin', 'OPERATOR'),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('DialogsService: Assignee & Bulk Assign', () => {
    let dialogsService: DialogsService;
    let prismaMock: any;

    beforeEach(() => {
      prismaMock = {
        dialog: {
          findMany: jest.fn(),
          count: jest.fn(),
          findFirst: jest.fn(),
          update: jest.fn(),
          updateMany: jest.fn(),
        },
        organizationMember: {
          findUnique: jest.fn(),
        },
      };

      dialogsService = new DialogsService(
        prismaMock,
        {} as any,
        {} as any,
        {} as any,
      );
    });

    it('should filter dialogs by assignee (me, unassigned, uuid)', async () => {
      prismaMock.dialog.findMany.mockResolvedValue([]);
      prismaMock.dialog.count.mockResolvedValue(0);

      // Test 'me'
      await dialogsService.listDialogs('org-1', { assignee: 'me' } as any, 'user-current');
      expect(prismaMock.dialog.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            organizationId: 'org-1',
            assigneeId: 'user-current',
          }),
        }),
      );

      // Test 'none' / 'unassigned'
      await dialogsService.listDialogs('org-1', { assignee: 'none' } as any, 'user-current');
      expect(prismaMock.dialog.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            organizationId: 'org-1',
            assigneeId: null,
          }),
        }),
      );

      // Test specific uuid
      const targetUserId = 'target-user-uuid';
      await dialogsService.listDialogs('org-1', { assignee: targetUserId } as any, 'user-current');
      expect(prismaMock.dialog.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            organizationId: 'org-1',
            assigneeId: targetUserId,
          }),
        }),
      );
    });

    it('should perform bulk assign', async () => {
      prismaMock.dialog.findMany.mockResolvedValue([
        { id: 'd-1', organizationId: 'org-1' },
        { id: 'd-2', organizationId: 'org-1' },
      ]);
      prismaMock.organizationMember.findUnique.mockResolvedValue({ id: 'mem-target' });
      prismaMock.dialog.updateMany.mockResolvedValue({ count: 2 });

      const res = await dialogsService.bulkAction('org-1', ['d-1', 'd-2'], 'assign', 'target-user-id');
      expect(res.updated).toBe(2);
      expect(prismaMock.dialog.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['d-1', 'd-2'] } },
        data: { assigneeId: 'target-user-id' },
      });
    });
  });
});
