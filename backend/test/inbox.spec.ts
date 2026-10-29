import 'reflect-metadata';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import {
  ListDialogsQueryDto,
  BulkActionDto,
} from '../src/modules/dialogs/dto/dialog-query.dto';
import { DialogsService, createSnippet } from '../src/modules/dialogs/dialogs.service';
import { PrismaService } from '../src/modules/prisma/prisma.service';

describe('Stage 11 — Inbox Spec', () => {
  describe('1. Query and DTO Validation', () => {
    it('should validate status enum and limit bounds', async () => {
      const validDto = plainToInstance(ListDialogsQueryDto, {
        status: 'active',
        limit: 50,
        q: 'доставка',
        before: '2026-10-29T00:00:00.000Z',
      });
      const errors = await validate(validDto);
      expect(errors.length).toBe(0);

      const invalidStatus = plainToInstance(ListDialogsQueryDto, {
        status: 'invalid_status' as any,
      });
      const errStatus = await validate(invalidStatus);
      expect(errStatus.length).toBeGreaterThan(0);

      const invalidLimit = plainToInstance(ListDialogsQueryDto, {
        limit: 250, // exceeds max 200
      });
      const errLimit = await validate(invalidLimit);
      expect(errLimit.length).toBeGreaterThan(0);

      const shortQ = plainToInstance(ListDialogsQueryDto, {
        q: 'a', // less than min 2
      });
      const errQ = await validate(shortQ);
      expect(errQ.length).toBeGreaterThan(0);
    });

    it('should validate BulkActionDto', async () => {
      const validBulk = plainToInstance(BulkActionDto, {
        ids: ['a0000000-0000-4000-a000-000000000001'],
        action: 'pause',
      });
      expect((await validate(validBulk)).length).toBe(0);

      const invalidAction = plainToInstance(BulkActionDto, {
        ids: ['a0000000-0000-4000-a000-000000000001'],
        action: 'delete_all' as any,
      });
      expect((await validate(invalidAction)).length).toBeGreaterThan(0);

      const emptyIds = plainToInstance(BulkActionDto, {
        ids: [],
        action: 'pause',
      });
      expect((await validate(emptyIds)).length).toBeGreaterThan(0);
    });
  });

  describe('2. createSnippet helper', () => {
    it('should center snippet around query and truncate to 200 chars', () => {
      const prefix = 'Начало текста. '.repeat(10);
      const match = 'ЦЕЛЕВОЕ_СЛОВО';
      const suffix = ' Конец текста.'.repeat(10);
      const fullText = prefix + match + suffix;

      const snippet = createSnippet(fullText, 'целевое_слово', 200);
      expect(snippet.length).toBeLessThanOrEqual(200);
      expect(snippet).toContain(match);
      expect(snippet.startsWith('...')).toBe(true);
      expect(snippet.endsWith('...')).toBe(true);
    });

    it('should return full text if length is <= 200', () => {
      const text = 'Короткий текст с совпадением.';
      expect(createSnippet(text, 'текст', 200)).toBe(text);
    });
  });

  describe('3. DialogsService.listDialogs where clause construction', () => {
    let dialogsService: DialogsService;
    let prismaMock: any;

    beforeEach(() => {
      prismaMock = {
        dialog: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        message: {
          findMany: jest.fn().mockResolvedValue([]),
        },
      };
      dialogsService = new DialogsService(prismaMock as unknown as PrismaService, {} as any, {} as any);
    });

    it('should construct where clause for status=active', async () => {
      await dialogsService.listDialogs('org-1', { status: 'active' });
      expect(prismaMock.dialog.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            organizationId: 'org-1',
            isPaused: false,
            isBanned: false,
          }),
        }),
      );
    });

    it('should construct where clause for status=error', async () => {
      await dialogsService.listDialogs('org-1', { status: 'error' });
      expect(prismaMock.dialog.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            organizationId: 'org-1',
            lastError: { not: null },
          }),
        }),
      );
    });

    it('should construct where clause for q search', async () => {
      await dialogsService.listDialogs('org-1', { q: 'клиент' });
      expect(prismaMock.dialog.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            organizationId: 'org-1',
            OR: [
              { clientName: { contains: 'клиент', mode: 'insensitive' } },
              { clientPhone: { contains: 'клиент', mode: 'insensitive' } },
              { messages: { some: { content: { contains: 'клиент', mode: 'insensitive' } } } },
            ],
          }),
        }),
      );
    });
  });

  describe('4. DialogsService.bulkAction', () => {
    let dialogsService: DialogsService;
    let prismaMock: any;

    beforeEach(() => {
      prismaMock = {
        dialog: {
          findMany: jest.fn().mockImplementation((args: any) => {
            const requestedIds = args?.where?.id?.in || [];
            const orgDialogs = ['dialog-1', 'dialog-2'];
            return orgDialogs.filter((id) => requestedIds.includes(id)).map((id) => ({ id }));
          }),
          update: jest.fn(),
        },
      };
      dialogsService = new DialogsService(prismaMock as unknown as PrismaService, {} as any, {} as any);
      dialogsService.setPauseStatus = jest.fn().mockResolvedValue({} as any);
      dialogsService.setBanStatus = jest.fn().mockResolvedValue({} as any);
    });

    it('should update valid organization dialogs and report skipped count', async () => {
      // 3 IDs requested: dialog-1 (valid), dialog-2 (valid), dialog-3 (foreign/missing)
      const res = await dialogsService.bulkAction('org-1', ['dialog-1', 'dialog-2', 'dialog-3'], 'pause');
      expect(res).toEqual({ updated: 2, skipped: 1 });
      expect(dialogsService.setPauseStatus).toHaveBeenCalledTimes(2);
      expect(dialogsService.setPauseStatus).toHaveBeenCalledWith('dialog-1', 'org-1', true);
      expect(dialogsService.setPauseStatus).toHaveBeenCalledWith('dialog-2', 'org-1', true);
    });

    it('should handle clear_error action', async () => {
      const res = await dialogsService.bulkAction('org-1', ['dialog-1'], 'clear_error');
      expect(res).toEqual({ updated: 1, skipped: 0 });
      expect(prismaMock.dialog.update).toHaveBeenCalledWith({
        where: { id: 'dialog-1' },
        data: { lastError: null, lastErrorAt: null },
      });
    });
  });
});
