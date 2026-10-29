import { isWithinSchedule, nextWorkStart } from '../src/common/utils/schedule';
import { OrchestratorService } from '../src/modules/orchestrator/orchestrator.service';
import { DialogsService } from '../src/modules/dialogs/dialogs.service';

describe('Stage 13 - Schedule & Copilot', () => {
  describe('Pure schedule functions: isWithinSchedule & nextWorkStart', () => {
    const standardConfig = {
      enabled: true,
      days: {
        mon: [{ from: '09:00', to: '18:00' }],
        tue: [{ from: '09:00', to: '18:00' }],
        wed: [{ from: '09:00', to: '18:00' }],
        thu: [{ from: '09:00', to: '18:00' }],
        fri: [{ from: '09:00', to: '18:00' }],
      },
      offHoursMode: 'message' as const,
      offHoursMessage: 'Мы сейчас закрыты',
    };

    it('should return true for Tuesday 14:00 in Europe/Moscow', () => {
      // 2026-10-27 is Tuesday. 11:00 UTC = 14:00 MSK (UTC+3)
      const date = new Date('2026-10-27T11:00:00.000Z');
      expect(isWithinSchedule(standardConfig, 'Europe/Moscow', date)).toBe(true);
    });

    it('should return false for Tuesday 20:00 in Europe/Moscow', () => {
      // 17:00 UTC = 20:00 MSK
      const date = new Date('2026-10-27T17:00:00.000Z');
      expect(isWithinSchedule(standardConfig, 'Europe/Moscow', date)).toBe(false);
    });

    it('should return false for Saturday 12:00 in Europe/Moscow', () => {
      // 2026-10-31 is Saturday.
      const date = new Date('2026-10-31T09:00:00.000Z');
      expect(isWithinSchedule(standardConfig, 'Europe/Moscow', date)).toBe(false);
    });

    it('should handle 24:00 boundary correctly', () => {
      const allDayConfig = {
        enabled: true,
        days: {
          mon: [{ from: '09:00', to: '24:00' }],
          tue: [{ from: '09:00', to: '24:00' }],
          wed: [{ from: '09:00', to: '24:00' }],
          thu: [{ from: '09:00', to: '24:00' }],
          fri: [{ from: '09:00', to: '24:00' }],
        },
        offHoursMode: 'message' as const,
      };
      // 20:59 UTC = 23:59 MSK
      const dateBeforeMidnight = new Date('2026-10-27T20:59:00.000Z');
      expect(isWithinSchedule(allDayConfig, 'Europe/Moscow', dateBeforeMidnight)).toBe(true);
    });

    it('should calculate nextWorkStart across week wrap (Friday night -> Monday morning)', () => {
      // Friday 2026-10-30 at 19:00 MSK (16:00 UTC)
      const fridayNight = new Date('2026-10-30T16:00:00.000Z');
      const nextStart = nextWorkStart(standardConfig, 'Europe/Moscow', fridayNight);
      expect(nextStart).toBeDefined();

      // Next work start should be Monday 2026-11-02 at 09:00 MSK (06:00 UTC)
      const monday9AmUtc = new Date('2026-11-02T06:00:00.000Z');
      expect(nextStart!.toISOString()).toBe(monday9AmUtc.toISOString());
    });

    it('should respect different timezones (e.g. Asia/Almaty vs Europe/Moscow)', () => {
      // At 2026-10-27T13:30:00Z:
      // In MSK (UTC+3), time is 16:30 -> within 09:00-18:00 (true)
      // In Asia/Almaty (UTC+5), time is 18:30 -> after 18:00 (false)
      const testDate = new Date('2026-10-27T13:30:00.000Z');
      expect(isWithinSchedule(standardConfig, 'Europe/Moscow', testDate)).toBe(true);
      expect(isWithinSchedule(standardConfig, 'Asia/Almaty', testDate)).toBe(false);
    });
  });

  describe('Off-hours modes in OrchestratorService', () => {
    let orchestrator: OrchestratorService;
    let prismaMock: any;
    let whatsappMock: any;
    let llmMock: any;

    beforeEach(() => {
      prismaMock = {
        dialog: {
          findUnique: jest.fn(),
          update: jest.fn().mockResolvedValue({}),
        },
        message: {
          findMany: jest.fn().mockResolvedValue([]),
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({ id: 'msg-out-1' }),
          update: jest.fn().mockResolvedValue({}),
        },
        agent: {
          findUnique: jest.fn(),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([]),
        },
      };

      whatsappMock = {
        sendMessage: jest.fn().mockResolvedValue({ ok: true }),
      };

      llmMock = {
        generateReply: jest.fn().mockResolvedValue({
          content: 'ИИ ответ',
          toolCalls: [],
          usage: { promptTokens: 10, completionTokens: 10 },
        }),
      };

      orchestrator = new OrchestratorService(
        prismaMock,
        {} as any,
        { validateBeforeSend: jest.fn().mockResolvedValue({ canSend: true, reason: 'VALID' }) } as any,
        { splitResponse: jest.fn().mockReturnValue([{ content: 'Ответ', delayMs: 0, partIndex: 0 }]) } as any,
        llmMock,
        whatsappMock,
        {} as any,
      );
    });

    it('mode "silent": should not call LLM and not send message', async () => {
      const agentSilent = {
        id: 'agent-silent',
        organizationId: 'org-1',
        isActive: true,
        replyMode: 'auto',
        scheduleConfig: {
          enabled: true,
          days: { mon: [{ from: '09:00', to: '18:00' }] },
          offHoursMode: 'silent',
        },
      };

      prismaMock.agent.findUnique.mockResolvedValue(agentSilent);
      prismaMock.dialog.findUnique.mockResolvedValue({
        id: 'dialog-silent',
        agent: agentSilent,
        clientPhone: '+79991234567',
        isPaused: false,
        isBanned: false,
      });

      // Saturday (outside schedule)
      const reply = await (orchestrator as any).generateAndDispatchReply(
        'dialog-silent',
        'agent-silent',
        'Привет',
      );

      expect(reply).toBe('');
      expect(llmMock.generateReply).not.toHaveBeenCalled();
      expect(whatsappMock.sendMessage).not.toHaveBeenCalled();
    });

    it('mode "message": should send offHoursMessage once and skip if already sent within 12h', async () => {
      const agentMsg = {
        id: 'agent-msg',
        organizationId: 'org-1',
        isActive: true,
        replyMode: 'auto',
        scheduleConfig: {
          enabled: true,
          days: { mon: [{ from: '09:00', to: '18:00' }] },
          offHoursMode: 'message',
          offHoursMessage: 'Здравствуйте, мы сейчас не работаем.',
        },
      };

      prismaMock.agent.findUnique.mockResolvedValue(agentMsg);
      prismaMock.dialog.findUnique.mockResolvedValue({
        id: 'dialog-msg',
        agent: agentMsg,
        clientPhone: '+79991234567',
        isPaused: false,
        isBanned: false,
      });

      // Case 1: No previous offhours message sent
      prismaMock.message.findFirst.mockResolvedValue(null);

      await (orchestrator as any).generateAndDispatchReply('dialog-msg', 'agent-msg', 'Привет');

      expect(whatsappMock.sendMessage).toHaveBeenCalledWith(
        'agent-msg',
        '+79991234567',
        'Здравствуйте, мы сейчас не работаем.',
      );
      expect(prismaMock.message.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            kind: 'offhours',
            tokensUsed: 0,
          }),
        }),
      );

      // Case 2: Already sent within 12 hours -> should skip sending
      whatsappMock.sendMessage.mockClear();
      prismaMock.message.findFirst.mockResolvedValue({ id: 'msg-prev-offhours' });

      await (orchestrator as any).generateAndDispatchReply('dialog-msg', 'agent-msg', 'Привет еще раз');
      expect(whatsappMock.sendMessage).not.toHaveBeenCalled();
    });

    it('mode "reply": should continue normal AI generation outside hours', async () => {
      const agentReply = {
        id: 'agent-reply',
        organizationId: 'org-1',
        isActive: true,
        replyMode: 'auto',
        scheduleConfig: {
          enabled: true,
          days: { mon: [{ from: '09:00', to: '18:00' }] },
          offHoursMode: 'reply',
        },
      };

      prismaMock.agent.findUnique.mockResolvedValue(agentReply);
      prismaMock.dialog.findUnique.mockResolvedValue({
        id: 'dialog-reply',
        agent: agentReply,
        clientPhone: '+79991234567',
        isPaused: false,
        isBanned: false,
      });

      await (orchestrator as any).generateAndDispatchReply('dialog-reply', 'agent-reply', 'Привет');
      expect(llmMock.generateReply).toHaveBeenCalled();
    });
  });

  describe('Copilot: Draft saving, token transfer & operator no-pause', () => {
    let orchestrator: OrchestratorService;
    let dialogsService: DialogsService;
    let prismaMock: any;
    let whatsappMock: any;
    let llmMock: any;

    beforeEach(() => {
      prismaMock = {
        dialog: {
          findUnique: jest.fn(),
          update: jest.fn().mockResolvedValue({}),
        },
        message: {
          findMany: jest.fn().mockResolvedValue([]),
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({ id: 'msg-out-copilot' }),
          update: jest.fn().mockResolvedValue({}),
        },
        agent: {
          findUnique: jest.fn(),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        outboundJob: {
          updateMany: jest.fn(),
        },
      };

      whatsappMock = {
        sendMessage: jest.fn().mockResolvedValue({ ok: true }),
      };

      llmMock = {
        generateReply: jest.fn().mockResolvedValue({
          content: 'Черновик ответа ИИ',
          toolCalls: [],
          usage: { promptTokens: 15, completionTokens: 10 },
        }),
      };

      orchestrator = new OrchestratorService(
        prismaMock,
        {} as any,
        { validateBeforeSend: jest.fn().mockResolvedValue({ canSend: true, reason: 'VALID' }) } as any,
        { splitResponse: jest.fn().mockReturnValue([{ content: 'Черновик ответа ИИ', delayMs: 0, partIndex: 0 }]) } as any,
        llmMock,
        whatsappMock,
        {} as any,
      );

      dialogsService = new DialogsService(
        prismaMock,
        whatsappMock,
        {} as any,
        orchestrator,
      );
    });

    it('should save aiDraft and NOT send message to WhatsApp when agent is in copilot mode', async () => {
      const copilotAgent = {
        id: 'agent-copilot',
        organizationId: 'org-1',
        isActive: true,
        replyMode: 'copilot',
      };

      prismaMock.agent.findUnique.mockResolvedValue(copilotAgent);
      prismaMock.dialog.findUnique.mockResolvedValue({
        id: 'dialog-copilot',
        agent: copilotAgent,
        clientPhone: '+79991234567',
        isPaused: false,
        isBanned: false,
      });

      const reply = await (orchestrator as any).generateAndDispatchReply(
        'dialog-copilot',
        'agent-copilot',
        'Клиент написал вопрос',
      );

      expect(reply).toBe('Черновик ответа ИИ');
      // Must NOT send to WhatsApp
      expect(whatsappMock.sendMessage).not.toHaveBeenCalled();

      // Must update dialog with aiDraft
      expect(prismaMock.dialog.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'dialog-copilot' },
          data: expect.objectContaining({
            aiDraft: 'Черновик ответа ИИ',
            aiDraftTokens: 25,
          }),
        }),
      );
    });

    it('operator sending with fromDraft: true should transfer tokens and clear draft', async () => {
      const copilotAgent = {
        id: 'agent-copilot',
        organizationId: 'org-1',
        isActive: true,
        replyMode: 'copilot',
        pauseConfig: { userIntervention: true },
      };

      prismaMock.dialog.findFirst = jest.fn().mockResolvedValue({
        id: 'dialog-copilot-1',
        agentId: 'agent-copilot',
        organizationId: 'org-1',
        clientPhone: '+79991234567',
        isPaused: false,
        isBanned: false,
        aiDraft: 'Черновик ответа ИИ',
        aiDraftTokens: 25,
        agent: copilotAgent,
      });

      await dialogsService.sendOperatorMessage(
        'dialog-copilot-1',
        'org-1',
        'Черновик ответа ИИ',
        false,
        'user-operator',
        true,
      );

      // Verify message created with tokensUsed from draft
      expect(prismaMock.message.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            tokensUsed: 25,
            senderType: 'OPERATOR',
          }),
        }),
      );

      // Verify draft cleared on dialog
      expect(prismaMock.dialog.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'dialog-copilot-1' },
          data: expect.objectContaining({
            aiDraft: null,
            aiDraftAt: null,
            aiDraftTokens: 0,
          }),
        }),
      );

      // Verify agent NOT paused because replyMode === 'copilot'
      expect(prismaMock.dialog.update).not.toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            isPaused: true,
          }),
        }),
      );
    });
  });
});
