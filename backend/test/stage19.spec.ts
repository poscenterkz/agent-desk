import { EventEmitter } from 'events';

jest.mock('@whiskeysockets/baileys', () => {
  return {
    __esModule: true,
    default: jest.fn(),
    makeWASocket: jest.fn(),
    makeCacheableSignalKeyStore: jest.fn((keys) => keys),
    proto: {
      Message: {
        AppStateSyncKeyData: {
          fromObject: jest.fn((v) => v),
        },
      },
    },
    WAMessageStubType: {
      CIPHERTEXT: 2,
    },
    DisconnectReason: {
      loggedOut: 401,
      restartRequired: 515,
      timedOut: 408,
      connectionClosed: 428,
      connectionLost: 408,
      badSession: 500,
      connectionReplaced: 440,
      multideviceMismatch: 411,
    },
    BufferJSON: {
      replacer: (_k: string, v: any) => v,
      reviver: (_k: string, v: any) => v,
    },
    initAuthCreds: jest.fn(() => ({})),
  };
});

import { OrchestratorService } from '../src/modules/orchestrator/orchestrator.service';
import { SplittingService } from '../src/modules/orchestrator/splitting.service';
import { DialogsService } from '../src/modules/dialogs/dialogs.service';
import { AgentsService } from '../src/modules/agents/agents.service';
import { WhatsAppService } from '../src/modules/whatsapp/whatsapp.service';
import { BaileysSessionManager } from '../src/modules/whatsapp/baileys/baileys-session-manager.service';
import { InboundMessageBus } from '../src/modules/whatsapp/inbound-message.bus';
import { BadRequestException } from '@nestjs/common';

describe('Stage 19 - Reply Filter, Demo AI Protection & Baileys Session Reliability', () => {
  let splittingService: SplittingService;

  beforeEach(() => {
    splittingService = new SplittingService();
  });

  describe('19.1 Demo LLM Protection', () => {
    it('mock-LLM + BAILEYS connection -> AI sendMessage is NOT called, assistant message is FAILED, Dialog.lastError is set as contracted', async () => {
      let createdMessage: any;
      let dialogUpdateData: any;

      const prismaMock: any = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'agent-baileys-demo',
            organizationId: 'org-1',
            systemPrompt: 'You are an AI assistant',
            model: 'openai/gpt-4o-mini',
            temperature: 0.7,
            isActive: true,
            replyMode: 'auto',
            contextConfig: { maxMessages: 30, maxAgeHours: 0 },
            splittingConfig: { enabled: false },
            pauseConfig: { userIntervention: true },
            keywordConfig: { stopPhrases: [], resumePhrases: [] },
            limitsConfig: { dailyTokens: 0, clientDailyTokens: 0, limitMessage: '' },
            scheduleConfig: { enabled: false },
          }),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        dialog: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'dialog-demo-1',
            organizationId: 'org-1',
            agentId: 'agent-baileys-demo',
            clientPhone: '+79991234567',
            clientName: 'Demo Client',
            isPaused: false,
            isBanned: false,
          }),
          update: jest.fn().mockImplementation(({ data }) => {
            dialogUpdateData = data;
            return { id: 'dialog-demo-1', ...data };
          }),
        },
        whatsAppConnection: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'conn-baileys-1',
            agentId: 'agent-baileys-demo',
            providerType: 'BAILEYS',
            status: 'CONNECTED',
          }),
        },
        message: {
          create: jest.fn().mockImplementation(({ data }) => {
            createdMessage = data;
            return { id: 'msg-failed-demo-1', ...data };
          }),
          findMany: jest.fn().mockResolvedValue([]),
          update: jest.fn(),
        },
      };

      const llmMock: any = {
        getMode: jest.fn().mockReturnValue('mock'),
        generateReply: jest.fn().mockResolvedValue({
          content: 'Заглушечный ответ модели',
          usage: { promptTokens: 10, completionTokens: 15 },
        }),
      };

      const whatsappMock: any = {
        sendMessage: jest.fn(),
      };

      const preSendMock: any = {
        validateBeforeSend: jest.fn().mockResolvedValue({ canSend: true, reason: 'VALID' }),
      };

      const queueMock: any = {
        scheduleNextFollowUp: jest.fn(),
      };

      const orchestrator = new OrchestratorService(
        prismaMock,
        {} as any,
        preSendMock,
        splittingService,
        llmMock,
        whatsappMock,
        queueMock,
      );

      // Trigger reply generation via generateAndDispatchReply
      await (orchestrator as any).generateAndDispatchReply('dialog-demo-1', 'agent-baileys-demo', 'Привет!');

      // Verify AI text was generated but NOT dispatched to WhatsApp
      expect(whatsappMock.sendMessage).not.toHaveBeenCalled();
      expect(createdMessage).toBeDefined();
      expect(createdMessage.status).toBe('FAILED');
      expect(createdMessage.senderType).toBe('AGENT');
      expect(dialogUpdateData.lastError).toBe('ИИ в демо-режиме: ответ клиенту не отправлен');
    });

    it('mock-LLM + MOCK connection -> AI sendMessage is called normally with externalId saved', async () => {
      let createdMessage: any;
      let updatedMessage: any;

      const prismaMock: any = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'agent-mock-conn',
            organizationId: 'org-1',
            systemPrompt: 'You are an AI assistant',
            model: 'openai/gpt-4o-mini',
            isActive: true,
            replyMode: 'auto',
            contextConfig: { maxMessages: 30, maxAgeHours: 0 },
            splittingConfig: { enabled: false },
            pauseConfig: { userIntervention: true },
            keywordConfig: { stopPhrases: [], resumePhrases: [] },
            limitsConfig: { dailyTokens: 0, clientDailyTokens: 0, limitMessage: '' },
            scheduleConfig: { enabled: false },
          }),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        dialog: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'dialog-mock-1',
            organizationId: 'org-1',
            agentId: 'agent-mock-conn',
            clientPhone: '+79991234567',
            clientName: 'Mock Client',
            isPaused: false,
            isBanned: false,
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        whatsAppConnection: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'conn-mock-1',
            agentId: 'agent-mock-conn',
            providerType: 'MOCK',
            status: 'CONNECTED',
          }),
        },
        message: {
          create: jest.fn().mockImplementation(({ data }) => {
            createdMessage = data;
            return { id: 'msg-mock-1', ...data };
          }),
          findMany: jest.fn().mockResolvedValue([]),
          update: jest.fn().mockImplementation(({ data }) => {
            updatedMessage = data;
            return { id: 'msg-mock-1', ...data };
          }),
        },
      };

      const llmMock: any = {
        getMode: jest.fn().mockReturnValue('mock'),
        generateReply: jest.fn().mockResolvedValue({
          content: 'Ответ в эмуляторе',
          usage: { promptTokens: 5, completionTokens: 5 },
        }),
      };

      const whatsappMock: any = {
        sendMessage: jest.fn().mockResolvedValue({ messageId: 'mock-ext-123' }),
      };

      const preSendMock: any = {
        validateBeforeSend: jest.fn().mockResolvedValue({ canSend: true, reason: 'VALID' }),
      };

      const queueMock: any = {
        scheduleNextFollowUp: jest.fn(),
        scheduleBufferJob: jest.fn(),
      };

      const orchestrator = new OrchestratorService(
        prismaMock,
        {} as any,
        preSendMock,
        splittingService,
        llmMock,
        whatsappMock,
        queueMock,
      );

      await (orchestrator as any).generateAndDispatchReply('dialog-mock-1', 'agent-mock-conn', 'Тест');

      expect(whatsappMock.sendMessage).toHaveBeenCalledWith('agent-mock-conn', '+79991234567', 'Ответ в эмуляторе');
      expect(updatedMessage.status).toBe('SENT');
      expect(updatedMessage.externalId).toBe('mock-ext-123');
    });

    it('operator message is dispatched even when LLM is mock and connection is BAILEYS', async () => {
      const prismaMock: any = {
        dialog: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'dialog-op-1',
            organizationId: 'org-1',
            agentId: 'agent-1',
            clientPhone: '+79991234567',
            isPaused: true,
            isBanned: false,
            agent: { replyMode: 'auto', pauseConfig: { userIntervention: true } },
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        message: {
          create: jest.fn().mockResolvedValue({ id: 'msg-op-1', status: 'PENDING' }),
          update: jest.fn().mockResolvedValue({ id: 'msg-op-1', status: 'SENT', externalId: 'ext-op-999' }),
        },
        outboundJob: {
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
      };

      const whatsappMock: any = {
        sendMessage: jest.fn().mockResolvedValue({ messageId: 'ext-op-999' }),
      };

      const queueMock: any = {
        cancelFollowUpJob: jest.fn().mockResolvedValue(undefined),
        cancelResumeJob: jest.fn().mockResolvedValue(undefined),
      };

      const dialogsService = new DialogsService(prismaMock, whatsappMock, queueMock);

      const res = await dialogsService.sendOperatorMessage('dialog-op-1', 'org-1', 'Сообщение оператора', false, 'user-1');

      expect(whatsappMock.sendMessage).toHaveBeenCalledWith('agent-1', '+79991234567', 'Сообщение оператора');
      expect(res.status).toBe('SENT');
      expect(res.externalId).toBe('ext-op-999');
    });

    it('GET /api/agents/:id/whatsapp/status returns aiDemoBlocked: boolean', async () => {
      const prismaMock: any = {
        agent: {
          findFirst: jest.fn().mockResolvedValue({ id: 'agent-1', organizationId: 'org-1' }),
        },
        whatsAppConnection: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'conn-1',
            providerType: 'BAILEYS',
            status: 'CONNECTED',
            phoneNumber: '+79991112233',
            connectedAt: new Date('2026-10-29T00:00:00Z'),
            lastError: null,
          }),
        },
      };

      const mockLlm: any = {
        getMode: jest.fn().mockReturnValue('mock'),
      };

      const whatsappService = new WhatsAppService(
        prismaMock,
        {} as any,
        {} as any,
        { get: jest.fn().mockReturnValue('baileys') } as any,
        undefined,
        mockLlm,
      );

      const status = await whatsappService.getStatus('org-1', 'agent-1');
      expect(status.aiDemoBlocked).toBe(true);
      expect(status.providerType).toBe('BAILEYS');

      // Now with live mode
      mockLlm.getMode.mockReturnValue('live');
      const statusLive = await whatsappService.getStatus('org-1', 'agent-1');
      expect(statusLive.aiDemoBlocked).toBe(false);
    });
  });

  describe('19.2 Reply Filter (stopList & skipExistingChats)', () => {
    it('inbound from number in stopList -> saved, AI is not called, dialog paused with FILTERED', async () => {
      let createdDialogData: any;
      let createdMessageData: any;

      const prismaMock: any = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'agent-stoplist',
            organizationId: 'org-1',
            isActive: true,
            replyFilter: {
              skipExistingChats: false,
              stopList: ['+7 (999) 555-44-33'],
            },
            bufferSeconds: 0,
            pauseConfig: { autoResumeHours: 0 },
            keywordConfig: { stopPhrases: [] },
          }),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        dialog: {
          findUnique: jest.fn().mockResolvedValue(null),
          upsert: jest.fn().mockImplementation(({ create }) => {
            createdDialogData = create;
            return { id: 'dialog-filtered-1', ...create };
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        message: {
          create: jest.fn().mockImplementation(({ data }) => {
            createdMessageData = data;
            return { id: 'msg-inbound-1', ...data };
          }),
        },
        inboundDeduplication: {
          findUnique: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({}),
          update: jest.fn().mockResolvedValue({}),
        },
        outboundJob: {
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
      };

      const llmMock: any = {
        generateReply: jest.fn(),
        getMode: jest.fn().mockReturnValue('mock'),
      };

      const whatsappMock: any = {
        sendMessage: jest.fn(),
      };

      const queueMock: any = {
        cancelFollowUpJob: jest.fn().mockResolvedValue(undefined),
      };

      const orchestrator = new OrchestratorService(
        prismaMock,
        {} as any,
        {} as any,
        splittingService,
        llmMock,
        whatsappMock,
        queueMock,
      );

      const result = await orchestrator.handleInboundMessage({
        agentId: 'agent-stoplist',
        senderPhone: '+79995554433', // Matches normalized stopList entry
        senderName: 'Blocked User',
        text: 'Здравствуйте!',
        externalMessageId: 'inbound-ext-1',
      });

      expect(result.status).toBe('DIALOG_PAUSED');
      expect(result.dialogId).toBe('dialog-filtered-1');
      expect(createdDialogData.isPaused).toBe(true);
      expect(createdDialogData.pauseReason).toBe('FILTERED');
      expect(createdMessageData.content).toBe('Здравствуйте!');
      expect(llmMock.generateReply).not.toHaveBeenCalled();
      expect(whatsappMock.sendMessage).not.toHaveBeenCalled();
    });

    it('inbound from known chat with skipExistingChats: true -> saved, dialog paused with FILTERED', async () => {
      let createdDialogData: any;

      const prismaMock: any = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'agent-skip-known',
            organizationId: 'org-1',
            isActive: true,
            replyFilter: {
              skipExistingChats: true,
              stopList: [],
            },
            bufferSeconds: 0,
            pauseConfig: { autoResumeHours: 0 },
            keywordConfig: { stopPhrases: [] },
          }),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        dialog: {
          findUnique: jest.fn().mockResolvedValue(null),
          upsert: jest.fn().mockImplementation(({ create }) => {
            createdDialogData = create;
            return { id: 'dialog-known-1', ...create };
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        whatsAppConnection: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'conn-1',
            agentId: 'agent-skip-known',
          }),
        },
        whatsAppKnownChat: {
          findUnique: jest.fn().mockResolvedValue({
            connectionId: 'conn-1',
            phone: '+79998887766',
          }),
        },
        message: {
          create: jest.fn().mockResolvedValue({ id: 'msg-known-1' }),
        },
        inboundDeduplication: {
          findUnique: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({}),
          update: jest.fn().mockResolvedValue({}),
        },
        outboundJob: {
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
      };

      const llmMock: any = {
        generateReply: jest.fn(),
        getMode: jest.fn().mockReturnValue('mock'),
      };

      const orchestrator = new OrchestratorService(
        prismaMock,
        {} as any,
        {} as any,
        splittingService,
        llmMock,
        { sendMessage: jest.fn() } as any,
        { cancelFollowUpJob: jest.fn().mockResolvedValue(undefined) } as any,
      );

      const res = await orchestrator.handleInboundMessage({
        agentId: 'agent-skip-known',
        senderPhone: '+79998887766',
        senderName: 'Old Contact',
        text: 'Привет, как дела?',
        externalMessageId: 'inbound-known-1',
      });

      expect(res.status).toBe('DIALOG_PAUSED');
      expect(createdDialogData.isPaused).toBe(true);
      expect(createdDialogData.pauseReason).toBe('FILTERED');
      expect(llmMock.generateReply).not.toHaveBeenCalled();
    });

    it('new client (not in whatsapp_known_chats) -> AI processes message normally', async () => {
      let createdDialogData: any;

      const prismaMock: any = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'agent-new-client',
            organizationId: 'org-1',
            isActive: true,
            replyFilter: {
              skipExistingChats: true,
              stopList: [],
            },
            bufferSeconds: 5,
            pauseConfig: { autoResumeHours: 0 },
            keywordConfig: { stopPhrases: [] },
          }),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        dialog: {
          findUnique: jest.fn().mockResolvedValue(null),
          upsert: jest.fn().mockImplementation(({ create }) => {
            createdDialogData = create;
            return { id: 'dialog-new-1', ...create };
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        whatsAppConnection: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'conn-1',
            agentId: 'agent-new-client',
          }),
        },
        whatsAppKnownChat: {
          findUnique: jest.fn().mockResolvedValue(null), // New client!
        },
        message: {
          create: jest.fn().mockResolvedValue({ id: 'msg-new-1' }),
        },
        inboundDeduplication: {
          findUnique: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({}),
          update: jest.fn().mockResolvedValue({}),
        },
        outboundJob: {
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
      };

      const bufferMock: any = {
        appendFragment: jest.fn().mockResolvedValue(undefined),
      };

      const queueMock: any = {
        cancelFollowUpJob: jest.fn().mockResolvedValue(undefined),
        scheduleBufferJob: jest.fn().mockResolvedValue(undefined),
      };

      const orchestrator = new OrchestratorService(
        prismaMock,
        bufferMock,
        {} as any,
        splittingService,
        {} as any,
        {} as any,
        queueMock,
      );

      const res = await orchestrator.handleInboundMessage({
        agentId: 'agent-new-client',
        senderPhone: '+79991234999',
        senderName: 'Brand New Client',
        text: 'Хочу заказать товар',
        externalMessageId: 'inbound-new-1',
      });

      expect(res.status).toBe('BUFFERED');
      expect(createdDialogData.isPaused).toBe(false);
      expect(createdDialogData.pauseReason).toBeNull();
      expect(bufferMock.appendFragment).toHaveBeenCalled();
    });

    it('operator unpauses FILTERED dialog -> filterOverridden is set and next inbound is processed normally', async () => {
      let updatedDialogData: any;

      const prismaMock: any = {
        dialog: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'dialog-filter-unpause',
            organizationId: 'org-1',
            isPaused: true,
            pauseReason: 'FILTERED',
            filterOverridden: false,
          }),
          update: jest.fn().mockImplementation(({ data }) => {
            updatedDialogData = data;
            return { id: 'dialog-filter-unpause', ...data };
          }),
        },
        outboundJob: {
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
      };

      const queueMock: any = {
        cancelResumeJob: jest.fn().mockResolvedValue(undefined),
      };

      const dialogsService = new DialogsService(prismaMock, {} as any, queueMock);

      // Operator clicks unpause (resume)
      await dialogsService.setPauseStatus('dialog-filter-unpause', 'org-1', false);

      expect(updatedDialogData.isPaused).toBe(false);
      expect(updatedDialogData.filterOverridden).toBe(true);

      // Now simulate subsequent inbound message to the unpaused dialog
      const bufferMock: any = {
        appendFragment: jest.fn().mockResolvedValue(undefined),
      };
      const queueOrchMock: any = {
        cancelFollowUpJob: jest.fn().mockResolvedValue(undefined),
        scheduleBufferJob: jest.fn().mockResolvedValue(undefined),
      };

      const orchPrisma: any = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'agent-filter-unpause',
            organizationId: 'org-1',
            isActive: true,
            replyFilter: {
              skipExistingChats: false,
              stopList: ['+79997778899'],
            },
            bufferSeconds: 5,
            pauseConfig: { autoResumeHours: 0 },
            keywordConfig: { stopPhrases: [] },
          }),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        dialog: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'dialog-filter-unpause',
            isPaused: false,
            filterOverridden: true, // Filter overridden by operator!
            isBanned: false,
          }),
          upsert: jest.fn().mockResolvedValue({
            id: 'dialog-filter-unpause',
            isPaused: false,
            filterOverridden: true,
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        message: {
          create: jest.fn().mockResolvedValue({ id: 'msg-subsequent' }),
        },
        inboundDeduplication: {
          findUnique: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({}),
          update: jest.fn().mockResolvedValue({}),
        },
        outboundJob: {
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
      };

      const orchestrator = new OrchestratorService(
        orchPrisma,
        bufferMock,
        {} as any,
        splittingService,
        {} as any,
        {} as any,
        queueOrchMock,
      );

      const res = await orchestrator.handleInboundMessage({
        agentId: 'agent-filter-unpause',
        senderPhone: '+79997778899',
        senderName: 'Previously Blocked User',
        text: 'Повторный вопрос после снятия паузы',
        externalMessageId: 'inbound-unpaused-1',
      });

      expect(res.status).toBe('BUFFERED');
      expect(bufferMock.appendFragment).toHaveBeenCalled();
    });

    it('rejects invalid stop-list phone number with 400 "Неверный номер в стоп-листе: <значение>"', async () => {
      const prismaMock: any = {
        agent: {
          create: jest.fn(),
        },
      };
      const agentsService = new AgentsService(prismaMock);

      await expect(
        agentsService.create('org-1', {
          name: 'Agent With Invalid StopList',
          systemPrompt: 'Prompt',
          replyFilter: {
            skipExistingChats: true,
            stopList: ['+79991234567', 'invalid_phone_number'],
          },
        } as any),
      ).rejects.toThrow(new BadRequestException('Неверный номер в стоп-листе: invalid_phone_number'));
    });
  });

  describe('19.3 Baileys Session Reliability & Message Lookup', () => {
    it('getMessage returns { conversation: text } when externalId matches a message in DB', async () => {
      const prismaMock: any = {
        message: {
          findFirst: jest.fn().mockImplementation(({ where }) => {
            if (where.externalId === 'ext-retry-1') {
              return Promise.resolve({ content: 'Повторное сообщение для расшифровки' });
            }
            return Promise.resolve(null);
          }),
        },
      };

      const sessionManager = new BaileysSessionManager(
        { get: jest.fn() } as any,
        prismaMock,
        {} as any,
        {} as any,
      );

      const found = await sessionManager.getMessage({ id: 'ext-retry-1' });
      expect(found).toEqual({ conversation: 'Повторное сообщение для расшифровки' });

      const notFound = await sessionManager.getMessage({ id: 'non-existent' });
      expect(notFound).toBeUndefined();

      const nullKey = await sessionManager.getMessage({ id: null });
      expect(nullKey).toBeUndefined();
    });

    it('fromMe echo with matching externalId does not create an operator message or pause dialog', async () => {
      const ev = new EventEmitter();
      const fakeSocket: any = {
        ev,
        user: { id: '79990001122:0@s.whatsapp.net' },
        sendPresenceUpdate: jest.fn().mockResolvedValue(undefined),
        sendMessage: jest.fn().mockResolvedValue({ key: { id: 'outbound-key-1' } }),
        end: jest.fn(),
        logout: jest.fn(),
      };

      const prismaMock: any = {
        whatsAppConnection: {
          findUnique: jest.fn().mockResolvedValue({ id: 'conn-echo-1', encryptedCredentials: null }),
          update: jest.fn().mockResolvedValue({}),
        },
        whatsAppAuthKey: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        message: {
          findFirst: jest.fn().mockImplementation(({ where }) => {
            if (where.externalId === 'baileys-out-999') {
              return Promise.resolve({ id: 'msg-existing-outbound', externalId: 'baileys-out-999' });
            }
            return Promise.resolve(null);
          }),
          create: jest.fn(),
        },
        dialog: {
          update: jest.fn(),
        },
      };

      const sessionManager = new BaileysSessionManager(
        { get: jest.fn() } as any,
        prismaMock,
        { decrypt: jest.fn((s) => s) } as any,
        new InboundMessageBus(),
      );

      sessionManager.start('conn-echo-1', 'agent-1', () => fakeSocket);
      await new Promise((r) => setTimeout(r, 20));

      // Emit fromMe echo with existing externalId
      ev.emit('messages.upsert', {
        type: 'notify',
        messages: [
          {
            key: {
              remoteJid: '79998881122@s.whatsapp.net',
              id: 'baileys-out-999',
              fromMe: true,
            },
            message: {
              conversation: 'Эхо нашего ответа',
            },
          },
        ],
      });

      await new Promise((r) => setTimeout(r, 30));

      // Must be ignored - NOT treated as operator reply
      expect(prismaMock.message.create).not.toHaveBeenCalled();
      expect(prismaMock.dialog.update).not.toHaveBeenCalled();
    });
  });
  describe('Known chats come only from the history sent at linking', () => {
    const linkedAt = new Date('2026-10-29T07:22:00Z');
    const build = () => {
      const prismaMock: any = {
        whatsAppAuthKey: { aggregate: jest.fn().mockResolvedValue({ _min: { createdAt: linkedAt } }) },
        whatsAppKnownChat: { createMany: jest.fn().mockResolvedValue({ count: 0 }) },
      };
      const manager = new BaileysSessionManager({ get: jest.fn() } as any, prismaMock, {} as any, new InboundMessageBus());
      return { manager: manager as any, prismaMock };
    };

    it('stores chats active before linking and skips chats that started after it', async () => {
      const { manager, prismaMock } = build();
      const before = Math.floor(linkedAt.getTime() / 1000) - 3600;
      const after = Math.floor(linkedAt.getTime() / 1000) + 60;
      await manager.recordKnownChats('conn-1', [
        { id: '77011112233@s.whatsapp.net', conversationTimestamp: before },
        { id: '77022223344@s.whatsapp.net', conversationTimestamp: { toNumber: () => after } },
        { id: '120363000000000000@g.us', conversationTimestamp: before },
        { id: '77033334455@s.whatsapp.net' },
      ]);
      expect(prismaMock.whatsAppKnownChat.createMany).toHaveBeenCalledWith({
        data: [
          { connectionId: 'conn-1', phone: '+77011112233' },
          { connectionId: 'conn-1', phone: '+77033334455' },
        ],
        skipDuplicates: true,
      });
    });
  });
});
