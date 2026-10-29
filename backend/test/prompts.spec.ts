import { BadRequestException, ConflictException } from '@nestjs/common';
import { validateAgentPrompts, AgentPromptDto } from '../src/modules/agents/dto/create-agent.dto';
import { AgentsService } from '../src/modules/agents/agents.service';
import { FunctionsService } from '../src/modules/functions/functions.service';
import { DialogsService } from '../src/modules/dialogs/dialogs.service';
import { PrismaService } from '../src/modules/prisma/prisma.service';

describe('Stage 9 — Multi-prompts Spec', () => {
  describe('1. validateAgentPrompts', () => {
    it('should allow valid prompts array', () => {
      const prompts: AgentPromptDto[] = [
        { id: 'lead_qual', name: 'Квалификация лида', content: 'Ты бот для квалификации.' },
        { id: 'support_mode', name: 'Техподдержка', content: 'Ты специалист поддержки.' },
      ];
      expect(() => validateAgentPrompts(prompts)).not.toThrow();
    });

    it('should throw 400 if more than 10 prompts', () => {
      const prompts: AgentPromptDto[] = Array.from({ length: 11 }, (_, i) => ({
        id: `prompt_${i}`,
        name: `Prompt ${i}`,
        content: 'Some content',
      }));
      expect(() => validateAgentPrompts(prompts)).toThrow(BadRequestException);
    });

    it('should throw 400 if prompt id is "main"', () => {
      const prompts: AgentPromptDto[] = [
        { id: 'main', name: 'Основной', content: 'Нельзя main' },
      ];
      expect(() => validateAgentPrompts(prompts)).toThrow(BadRequestException);
    });

    it('should throw 400 on duplicate prompt id', () => {
      const prompts: AgentPromptDto[] = [
        { id: 'dup_id', name: 'Первый', content: 'Контент 1' },
        { id: 'dup_id', name: 'Второй', content: 'Контент 2' },
      ];
      expect(() => validateAgentPrompts(prompts)).toThrow(BadRequestException);
    });

    it('should throw 400 on duplicate prompt name (case-insensitive)', () => {
      const prompts: AgentPromptDto[] = [
        { id: 'id1', name: 'Продажи', content: 'Контент 1' },
        { id: 'id2', name: 'продажи', content: 'Контент 2' },
      ];
      expect(() => validateAgentPrompts(prompts)).toThrow(BadRequestException);
    });

    it('should throw 400 if content exceeds 16,000 characters', () => {
      const prompts: AgentPromptDto[] = [
        { id: 'too_long', name: 'Длинный', content: 'x'.repeat(16001) },
      ];
      expect(() => validateAgentPrompts(prompts)).toThrow(BadRequestException);
    });
  });

  describe('2. AgentsService: 409 Conflict when deleting a prompt used by functions', () => {
    it('should throw ConflictException (409) if an in-use prompt is removed from prompts list', async () => {
      const prismaMock = {
        agent: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'agent-1',
            organizationId: 'org-1',
            prompts: [
              { id: 'qualify', name: 'Квалификация', content: '...' },
              { id: 'booking', name: 'Запись', content: '...' },
            ],
          }),
          update: jest.fn(),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([
            { name: 'save_lead', targetPromptId: 'qualify' },
          ]),
        },
      } as unknown as PrismaService;

      const service = new AgentsService(prismaMock);

      // Attempting to update agent with only 'booking' prompt (qualify is missing!)
      await expect(
        service.update('org-1', 'agent-1', {
          prompts: [{ id: 'booking', name: 'Запись', content: '...' }],
        }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('3. FunctionsService: targetPromptId validation for switch_prompt', () => {
    let functionsService: FunctionsService;
    let prismaMock: any;

    beforeEach(() => {
      prismaMock = {
        agent: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'agent-1',
            organizationId: 'org-1',
            prompts: [{ id: 'sales_mode', name: 'Продажи', content: '...' }],
          }),
        },
        agentFunction: {
          findUnique: jest.fn().mockResolvedValue(null),
          findFirst: jest.fn(),
          create: jest.fn().mockImplementation((args) => Promise.resolve(args.data)),
          update: jest.fn().mockImplementation((args) => Promise.resolve(args.data)),
        },
      };
      functionsService = new FunctionsService(prismaMock as unknown as PrismaService);
    });

    it('should allow switch_prompt with "main" or valid custom prompt id', async () => {
      const created = await functionsService.create('org-1', 'agent-1', {
        name: 'to_sales',
        description: 'Переключить в продажи',
        parameters: [],
        afterAction: 'switch_prompt',
        targetPromptId: 'sales_mode',
      });
      expect(created.targetPromptId).toBe('sales_mode');

      const createdMain = await functionsService.create('org-1', 'agent-1', {
        name: 'to_main',
        description: 'Вернуть в главный',
        parameters: [],
        afterAction: 'switch_prompt',
        targetPromptId: 'main',
      });
      expect(createdMain.targetPromptId).toBe('main');
    });

    it('should throw BadRequestException (400) if targetPromptId is unknown', async () => {
      await expect(
        functionsService.create('org-1', 'agent-1', {
          name: 'invalid_switch',
          description: 'Неизвестный промпт',
          parameters: [],
          afterAction: 'switch_prompt',
          targetPromptId: 'non_existent_id',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should set targetPromptId to null when afterAction is not switch_prompt', async () => {
      const created = await functionsService.create('org-1', 'agent-1', {
        name: 'regular_fn',
        description: 'Обычная функция',
        parameters: [],
        afterAction: 'continue',
        targetPromptId: 'sales_mode', // should be reset to null!
      });
      expect(created.targetPromptId).toBeNull();
    });
  });

  describe('4. DialogsService: setActivePrompt', () => {
    let dialogsService: DialogsService;
    let prismaMock: any;

    beforeEach(() => {
      prismaMock = {
        dialog: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'dialog-1',
            organizationId: 'org-1',
            activePromptId: null,
            agent: {
              id: 'agent-1',
              prompts: [{ id: 'support_p', name: 'Поддержка', content: '...' }],
            },
          }),
          update: jest.fn().mockImplementation((args) => Promise.resolve(args.data)),
        },
      };
      dialogsService = new DialogsService(
        prismaMock as unknown as PrismaService,
        {} as any,
        {} as any,
      );
    });

    it('should switch activePromptId to valid custom prompt', async () => {
      const res = await dialogsService.setActivePrompt('dialog-1', 'org-1', 'support_p');
      expect(res.activePromptId).toBe('support_p');
    });

    it('should reset activePromptId to null when promptId is "main" or null', async () => {
      const resMain = await dialogsService.setActivePrompt('dialog-1', 'org-1', 'main');
      expect(resMain.activePromptId).toBeNull();

      const resNull = await dialogsService.setActivePrompt('dialog-1', 'org-1', null);
      expect(resNull.activePromptId).toBeNull();
    });

    it('should throw BadRequestException (400) if promptId is not in agent.prompts', async () => {
      await expect(
        dialogsService.setActivePrompt('dialog-1', 'org-1', 'unknown_prompt'),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
