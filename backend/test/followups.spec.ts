import { OrchestratorService } from '../src/modules/orchestrator/orchestrator.service';
import { DialogsService } from '../src/modules/dialogs/dialogs.service';

describe('Stage 14 - Follow-ups', () => {
  let orchestrator: OrchestratorService;
  let dialogsService: DialogsService;
  let prismaMock: any;
  let queueMock: any;
  let whatsappMock: any;
  let llmMock: any;
  let limitsMock: any;
  let bufferMock: any;

  beforeEach(() => {
    prismaMock = {
      dialog: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn().mockResolvedValue({}),
      },
      agent: {
        findUnique: jest.fn(),
      },
      message: {
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockResolvedValue({ id: 'msg-followup-1' }),
        update: jest.fn().mockResolvedValue({}),
      },
      outboundJob: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };

    queueMock = {
      scheduleFollowUpJob: jest.fn().mockResolvedValue('job-followup'),
      cancelFollowUpJob: jest.fn().mockResolvedValue(true),
    };

    whatsappMock = {
      sendMessage: jest.fn().mockResolvedValue({ ok: true }),
    };

    llmMock = {
      generateReply: jest.fn().mockResolvedValue({
        content: 'Напоминание от ИИ',
        toolCalls: [],
        usage: { promptTokens: 20, completionTokens: 15 },
      }),
    };

    limitsMock = {
      checkBeforeReply: jest.fn().mockResolvedValue({ allowed: true }),
    };

    bufferMock = {
      acquireDialogLock: jest.fn().mockResolvedValue('lock-followup'),
      releaseDialogLock: jest.fn().mockResolvedValue(true),
    };

    orchestrator = new OrchestratorService(
      prismaMock,
      bufferMock,
      { validateBeforeSend: jest.fn().mockResolvedValue({ canSend: true, reason: 'VALID' }) } as any,
      { splitReply: jest.fn().mockReturnValue([]) } as any,
      llmMock,
      whatsappMock,
      queueMock,
      undefined,
      limitsMock,
    );

    dialogsService = new DialogsService(
      prismaMock,
      whatsappMock,
      queueMock,
      orchestrator,
    );
  });

  it('should plan follow-up step 0 after AI reply when enabled', async () => {
    const agent = {
      id: 'agent-fu',
      organizationId: 'org-1',
      isActive: true,
      replyMode: 'auto',
      followUpConfig: {
        enabled: true,
        steps: [
          { delayMinutes: 60, mode: 'template', text: 'Вы еще тут, {{client_name}}?' },
          { delayMinutes: 120, mode: 'template', text: 'Последнее напоминание' },
        ],
      },
    };

    prismaMock.dialog.findUnique.mockResolvedValue({
      id: 'dialog-fu-1',
      agent,
      isPaused: false,
      isBanned: false,
    });

    await orchestrator.scheduleNextFollowUp('dialog-fu-1', 0);

    expect(prismaMock.dialog.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'dialog-fu-1' },
        data: expect.objectContaining({
          followUpStep: 0,
        }),
      }),
    );
    expect(queueMock.scheduleFollowUpJob).toHaveBeenCalledWith(
      'dialog-fu-1',
      0,
      expect.any(Number),
    );
  });

  it('should not plan follow-ups if agent is in copilot mode', async () => {
    const copilotAgent = {
      id: 'agent-copilot',
      organizationId: 'org-1',
      isActive: true,
      replyMode: 'copilot',
      followUpConfig: {
        enabled: true,
        steps: [{ delayMinutes: 60, mode: 'template', text: '...' }],
      },
    };

    prismaMock.dialog.findUnique.mockResolvedValue({
      id: 'dialog-copilot-fu',
      agent: copilotAgent,
      isPaused: false,
      isBanned: false,
    });

    await orchestrator.scheduleNextFollowUp('dialog-copilot-fu', 0);
    expect(queueMock.scheduleFollowUpJob).not.toHaveBeenCalled();
  });

  it('should cancel follow-up on operator message', async () => {
    prismaMock.dialog.findFirst.mockResolvedValue({
      id: 'dialog-cancel-fu',
      agentId: 'agent-fu',
      organizationId: 'org-1',
      clientPhone: '+79991234567',
      isPaused: false,
      isBanned: false,
      agent: { id: 'agent-fu', pauseConfig: { userIntervention: false } },
    });

    await dialogsService.sendOperatorMessage(
      'dialog-cancel-fu',
      'org-1',
      'Привет от оператора',
      undefined,
      'user-op',
    );

    expect(queueMock.cancelFollowUpJob).toHaveBeenCalledWith('dialog-cancel-fu');
    expect(prismaMock.dialog.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'dialog-cancel-fu' },
        data: expect.objectContaining({
          followUpAt: null,
          followUpStep: 0,
        }),
      }),
    );
  });

  it('should cancel follow-up when dialog is paused or banned', async () => {
    prismaMock.dialog.findFirst.mockResolvedValue({
      id: 'dialog-pause-fu',
      organizationId: 'org-1',
    });

    // Pause dialog
    await dialogsService.setPauseStatus('dialog-pause-fu', 'org-1', true);
    expect(queueMock.cancelFollowUpJob).toHaveBeenCalledWith('dialog-pause-fu');

    // Ban dialog
    await dialogsService.setBanStatus('dialog-pause-fu', 'org-1', true);
    expect(queueMock.cancelFollowUpJob).toHaveBeenCalledWith('dialog-pause-fu');
  });

  it('should substitute template variables: {{client_name}}, {{client_phone}}, {{dialog.<var>}}', async () => {
    const agent = {
      id: 'agent-fu-step',
      organizationId: 'org-1',
      isActive: true,
      followUpConfig: {
        enabled: true,
        steps: [
          {
            delayMinutes: 30,
            mode: 'template',
            text: 'Привет, {{client_name}}! Ваш номер {{client_phone}}, город {{dialog.city}}.',
          },
        ],
      },
    };

    prismaMock.dialog.findUnique.mockResolvedValue({
      id: 'dialog-fu-tmpl',
      agent,
      clientName: 'Алексей',
      clientPhone: '+79991112233',
      variables: { city: 'Алматы' },
      followUpStep: 0,
      isPaused: false,
      isBanned: false,
    });

    await orchestrator.executeFollowUpStep('dialog-fu-tmpl', 0);

    expect(whatsappMock.sendMessage).toHaveBeenCalledWith(
      'agent-fu-step',
      '+79991112233',
      'Привет, Алексей! Ваш номер +79991112233, город Алматы.',
    );
    expect(prismaMock.message.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          tokensUsed: 0,
          kind: 'followup',
        }),
      }),
    );
  });

  it('should call LLM in ai mode with prompt instruction and without tools', async () => {
    const agent = {
      id: 'agent-fu-ai',
      organizationId: 'org-1',
      isActive: true,
      systemPrompt: 'Базовый системный промпт.',
      followUpConfig: {
        enabled: true,
        steps: [
          {
            delayMinutes: 30,
            mode: 'ai',
            text: 'Спроси, актуально ли предложение.',
          },
        ],
      },
    };

    prismaMock.dialog.findUnique.mockResolvedValue({
      id: 'dialog-fu-ai',
      agent,
      clientPhone: '+79991112233',
      variables: {},
      followUpStep: 0,
      isPaused: false,
      isBanned: false,
    });

    await orchestrator.executeFollowUpStep('dialog-fu-ai', 0);

    expect(llmMock.generateReply).toHaveBeenCalledWith(
      'org-1',
      expect.arrayContaining([
        expect.objectContaining({
          role: 'system',
          content: expect.stringContaining('## Дожим\nКлиент не отвечает. Спроси, актуально ли предложение.'),
        }),
      ]),
      expect.not.objectContaining({
        tools: expect.anything(),
      }),
    );
    expect(prismaMock.message.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          tokensUsed: 35,
          kind: 'followup',
        }),
      }),
    );
  });

  it('should skip follow-up execution if limits are exceeded', async () => {
    const agent = {
      id: 'agent-fu-lim',
      organizationId: 'org-1',
      isActive: true,
      followUpConfig: {
        enabled: true,
        steps: [{ delayMinutes: 30, mode: 'template', text: 'Напоминание' }],
      },
    };

    prismaMock.dialog.findUnique.mockResolvedValue({
      id: 'dialog-fu-lim',
      agent,
      clientPhone: '+79991112233',
      variables: {},
      followUpStep: 0,
      isPaused: false,
      isBanned: false,
    });

    limitsMock.checkBeforeReply.mockResolvedValue({ allowed: false, reason: 'DAILY_LIMIT_EXCEEDED' });

    await orchestrator.executeFollowUpStep('dialog-fu-lim', 0);

    expect(whatsappMock.sendMessage).not.toHaveBeenCalled();
    expect(prismaMock.message.create).not.toHaveBeenCalled();
  });
});
