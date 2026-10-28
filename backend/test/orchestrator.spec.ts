import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { BadGatewayException, ConflictException, BadRequestException, NotFoundException } from '@nestjs/common';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import * as crypto from 'crypto';
import { OrchestratorService } from '../src/modules/orchestrator/orchestrator.service';
import { PreSendValidatorService } from '../src/modules/orchestrator/pre-send-validator.service';
import { SplittingService } from '../src/modules/orchestrator/splitting.service';
import { BufferService, BufferedFragment } from '../src/modules/orchestrator/buffer.service';
import { LlmService, LlmConcurrencyLimitException } from '../src/modules/llm/llm.service';
import { WhatsAppService } from '../src/modules/whatsapp/whatsapp.service';
import { MockWhatsAppProvider } from '../src/modules/whatsapp/providers/mock-whatsapp.provider';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { CryptoService } from '../src/modules/crypto/crypto.service';
import { DialogsService } from '../src/modules/dialogs/dialogs.service';
import { CreateAgentDto, UpdateAgentDto, ContextConfigDto, SplittingConfigDto, PauseConfigDto, KeywordConfigDto } from '../src/modules/agents/dto/create-agent.dto';
import { OrchestratorQueueService } from '../src/modules/orchestrator/orchestrator-queue.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { JwtService } from '@nestjs/jwt';
import { FunctionsService } from '../src/modules/functions/functions.service';
import { CreateFunctionDto, UpdateFunctionDto } from '../src/modules/functions/dto/function.dto';

describe('NextBot MVP - Core Resilience & Logic Test Suite', () => {
  let cryptoService: CryptoService;
  let splittingService: SplittingService;

  beforeEach(() => {
    const configServiceMock = {
      get: jest.fn((key: string) => {
        if (key === 'APP_ENCRYPTION_KEY_HEX') {
          return '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
        }
        return null;
      }),
    } as unknown as ConfigService;
    cryptoService = new CryptoService(configServiceMock);
    splittingService = new SplittingService();
  });

  describe('TC-01: AES-256-GCM Secret Encryption', () => {
    it('should fail on startup if APP_ENCRYPTION_KEY_HEX is missing or not 64 hex characters', () => {
      const emptyConfig = { get: jest.fn(() => null) } as unknown as ConfigService;
      expect(() => new CryptoService(emptyConfig)).toThrow('APP_ENCRYPTION_KEY_HEX must be defined in environment');

      const shortConfig = { get: jest.fn(() => '0123456789abcdef') } as unknown as ConfigService;
      expect(() => new CryptoService(shortConfig)).toThrow('APP_ENCRYPTION_KEY_HEX must be exactly 32 bytes (64 hex characters)');

      const nonHexConfig = { get: jest.fn(() => 'g'.repeat(64)) } as unknown as ConfigService;
      expect(() => new CryptoService(nonHexConfig)).toThrow('APP_ENCRYPTION_KEY_HEX must be exactly 32 bytes (64 hex characters)');
    });

    it('should encrypt and decrypt secrets with auth tag verification', () => {
      const secret = 'sk-proj-super-secret-api-key-12345';
      const encrypted = cryptoService.encrypt(secret);

      expect(encrypted).not.toEqual(secret);
      expect(encrypted).toContain(':'); // iv:tag:ciphertext format

      const decrypted = cryptoService.decrypt(encrypted);
      expect(decrypted).toEqual(secret);
    });

    it('should fail decryption if ciphertext or tag is tampered', () => {
      const secret = 'baileys_session_credentials';
      const encrypted = cryptoService.encrypt(secret);
      const parts = encrypted.split(':');
      // Tamper ciphertext
      const tampered = `${parts[0]}:${parts[1]}:badpayload123`;

      expect(() => cryptoService.decrypt(tampered)).toThrow();
    });
  });

  describe('TC-02: Message Splitting & Human Latency Simulation', () => {
    it('should split long messages by double linebreaks and assign typing delays', () => {
      const longMessage = 'Здравствуйте!\n\nМы предлагаем автоматизацию WhatsApp.\n\nХотите подключить демо?';
      const parts = splittingService.splitResponse(longMessage, {
        enabled: true,
        minDelayMs: 1000,
        maxDelayMs: 3000,
      });

      expect(parts.length).toBe(3);
      expect(parts[0].content).toBe('Здравствуйте!');
      expect(parts[0].delayMs).toBe(0); // First message sent immediately

      expect(parts[1].content).toBe('Мы предлагаем автоматизацию WhatsApp.');
      expect(parts[1].delayMs).toBeGreaterThanOrEqual(1000);

      expect(parts[2].content).toBe('Хотите подключить демо?');
      expect(parts[2].delayMs).toBeGreaterThanOrEqual(1000);
    });

    it('should keep single paragraph as 1 part with 0 delay', () => {
      const single = 'Краткий ответ без абзацев';
      const parts = splittingService.splitResponse(single, { enabled: true });

      expect(parts.length).toBe(1);
      expect(parts[0].content).toBe(single);
      expect(parts[0].delayMs).toBe(0);
    });

    it('should support sentence, line, and custom delimiters with fixedDelaySeconds override', () => {
      const sentenceText = 'Первое предложение. Второе предложение! Третье предложение?';
      const sentenceParts = splittingService.splitResponse(sentenceText, {
        enabled: true,
        delimiter: 'sentence',
        fixedDelaySeconds: 2,
      });

      expect(sentenceParts.length).toBe(3);
      expect(sentenceParts[0].content).toBe('Первое предложение.');
      expect(sentenceParts[0].delayMs).toBe(0);
      expect(sentenceParts[1].content).toBe('Второе предложение!');
      expect(sentenceParts[1].delayMs).toBe(2000);
      expect(sentenceParts[2].content).toBe('Третье предложение?');
      expect(sentenceParts[2].delayMs).toBe(4000);

      const customText = 'Блок 1 ||| Блок 2 ||| Блок 3';
      const customParts = splittingService.splitResponse(customText, {
        enabled: true,
        delimiter: 'custom',
        customDelimiter: '|||',
        fixedDelaySeconds: 3,
      });

      expect(customParts.length).toBe(3);
      expect(customParts[0].content).toBe('Блок 1');
      expect(customParts[1].content).toBe('Блок 2');
      expect(customParts[1].delayMs).toBe(3000);
      expect(customParts[2].content).toBe('Блок 3');
      expect(customParts[2].delayMs).toBe(6000);
    });
  });

  describe('TC-03: Pre-Send Validation Logic', () => {
    it('should abort delivery if dialog is marked paused', async () => {
      const prismaMock = {
        dialog: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'dialog-1',
            isPaused: true,
            messages: [],
          }),
        },
      } as unknown as PrismaService;

      const validator = new PreSendValidatorService(prismaMock);
      const result = await validator.validateBeforeSend('dialog-1', new Date());

      expect(result.canSend).toBe(false);
      expect(result.reason).toBe('DIALOG_PAUSED');
    });

    it('should abort delivery if operator sent a message after job creation', async () => {
      const prismaMock = {
        dialog: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'dialog-1',
            isPaused: false,
            messages: [{ id: 'op-msg-1', senderType: 'OPERATOR' }],
          }),
        },
      } as unknown as PrismaService;

      const validator = new PreSendValidatorService(prismaMock);
      const result = await validator.validateBeforeSend('dialog-1', new Date(Date.now() - 5000));

      expect(result.canSend).toBe(false);
      expect(result.reason).toBe('OPERATOR_INTERVENED');
    });

    it('should allow delivery if dialog is active and operator did not intervene', async () => {
      const prismaMock = {
        dialog: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'dialog-1',
            isPaused: false,
            messages: [],
          }),
        },
      } as unknown as PrismaService;

      const validator = new PreSendValidatorService(prismaMock);
      const result = await validator.validateBeforeSend('dialog-1', new Date());

      expect(result.canSend).toBe(true);
      expect(result.reason).toBe('VALID');
    });

    it('should automatically resume paused dialog when autoResumeHours have passed', async () => {
      const updateMock = jest.fn();
      const threeHoursAgo = new Date(Date.now() - 3 * 3600 * 1000);

      const prismaMock = {
        dialog: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'dialog-paused-1',
            isPaused: true,
            pausedAt: threeHoursAgo,
            agent: {
              pauseConfig: { autoResumeHours: 2, userIntervention: true },
            },
            messages: [],
          }),
          update: updateMock,
        },
      } as unknown as PrismaService;

      const validator = new PreSendValidatorService(prismaMock);
      const result = await validator.validateBeforeSend('dialog-paused-1', new Date());

      expect(updateMock).toHaveBeenCalledWith({
        where: { id: 'dialog-paused-1' },
        data: {
          isPaused: false,
          pausedAt: null,
          pauseReason: null,
        },
      });
      expect(result.canSend).toBe(true);
      expect(result.reason).toBe('VALID');
    });
  });

  describe('TC-04: Tenant Concurrency Limiter', () => {
    it('should prevent excessive parallel LLM calls for a single organization', async () => {
      const configMock = {
        get: jest.fn((key: string, def?: any) => {
          if (key === 'MAX_CONCURRENT_LLM_PER_ORG') return 2;
          if (key === 'LLM_PROVIDER') return 'mock';
          return def;
        }),
      } as unknown as ConfigService;

      const mockLlmProvider = {
        generateResponse: jest.fn().mockImplementation(
          () => new Promise((res) => setTimeout(() => res('Mock reply'), 100)),
        ),
      };

      const llmService = new LlmService(
        configMock,
        mockLlmProvider as any,
        {} as any,
      );

      const orgId = 'org-test-123';

      // Launch 2 calls concurrently (should succeed)
      const p1 = llmService.generateReply(orgId, [{ role: 'user', content: 'test 1' }]);
      const p2 = llmService.generateReply(orgId, [{ role: 'user', content: 'test 2' }]);

      // Launch 3rd call immediately (exceeds limit 2)
      await expect(
        llmService.generateReply(orgId, [{ role: 'user', content: 'test 3' }]),
      ).rejects.toThrow('LLM concurrency limit of 2 exceeded');

      await Promise.all([p1, p2]);
    });
  });

  describe('TC-05: Sliding Buffer Debounce & Persistence', () => {
    it('should append fragments and update last_at timestamp for debounce', async () => {
      const storage: Record<string, string[]> = {};
      const strings: Record<string, string> = {};

      const redisMock = {
        get: jest.fn((key: string) => strings[key] || null),
        set: jest.fn((key: string, val: string) => {
          strings[key] = val;
          return 'OK';
        }),
        rpush: jest.fn((key: string, val: string) => {
          if (!storage[key]) storage[key] = [];
          storage[key].push(val);
          return storage[key].length;
        }),
        lrange: jest.fn((key: string) => storage[key] || []),
        del: jest.fn((key: string) => {
          delete storage[key];
          delete strings[key];
          return 1;
        }),
        expire: jest.fn().mockResolvedValue(1),
      };

      const bufferService = new BufferService(redisMock as any);

      // Append 1st fragment
      const res1 = await bufferService.appendFragment(
        'dialog-buf-1',
        {
          messageId: 'msg-1',
          senderPhone: '+79990001122',
          senderName: 'Ivan',
          text: 'Привет',
          timestamp: 1000,
        },
        5,
      );
      expect(res1.isFirstFragment).toBe(true);
      expect(res1.fragments.length).toBe(1);

      // Append 2nd fragment within sliding window
      const res2 = await bufferService.appendFragment(
        'dialog-buf-1',
        {
          messageId: 'msg-2',
          senderPhone: '+79990001122',
          senderName: 'Ivan',
          text: 'Я по поводу заказа',
          timestamp: 2000,
        },
        5,
      );
      expect(res2.isFirstFragment).toBe(false);
      expect(res2.fragments.length).toBe(2);

      // Read and clear
      const cleared = await bufferService.getAndClearBuffer('dialog-buf-1');
      expect(cleared.length).toBe(2);
      expect(cleared.map((f) => f.text)).toEqual(['Привет', 'Я по поводу заказа']);

      const empty = await bufferService.getAndClearBuffer('dialog-buf-1');
      expect(empty.length).toBe(0);
    });
  });

  describe('TC-06: Distributed Dialog Lock (SET NX PX)', () => {
    it('should acquire lock with token and safely release only with matching token via Lua', async () => {
      let lockKey: string | null = null;
      let lockVal: string | null = null;

      const redisMock = {
        set: jest.fn((key: string, token: string, mode: string, ttl: number, flag: string) => {
          if (flag === 'NX') {
            if (lockVal) return null; // Already locked!
            lockKey = key;
            lockVal = token;
            return 'OK';
          }
          return null;
        }),
        eval: jest.fn((script: string, numKeys: number, key: string, token: string) => {
          if (key === lockKey && token === lockVal) {
            lockKey = null;
            lockVal = null;
            return 1; // Released!
          }
          return 0; // Token mismatch or not locked
        }),
        get: jest.fn((key: string) => (key === lockKey ? lockVal : null)),
      };

      const bufferService = new BufferService(redisMock as any);

      // 1. First process acquires lock
      const token1 = await bufferService.acquireDialogLock('dialog-lock-test');
      expect(token1).toBeTruthy();

      // 2. Concurrent second process attempts to acquire lock -> blocked!
      const token2 = await bufferService.acquireDialogLock('dialog-lock-test');
      expect(token2).toBeNull();

      // 3. Releasing with incorrect token fails (safe Lua release)
      const releasedFake = await bufferService.releaseDialogLock('dialog-lock-test', 'wrong-token');
      expect(releasedFake).toBe(false);
      expect(await bufferService.isDialogLocked('dialog-lock-test')).toBe(true);

      // 4. Releasing with owner token succeeds
      const releasedReal = await bufferService.releaseDialogLock('dialog-lock-test', token1!);
      expect(releasedReal).toBe(true);
      expect(await bufferService.isDialogLocked('dialog-lock-test')).toBe(false);
    });
  });

  describe('TC-07: Operator Message Delivery Transaction & Pause State', () => {
    it('should record message as PENDING, transition to SENT upon provider success, and pause dialog', async () => {
      let messageStatus = 'PENDING';
      const prismaMock = {
        dialog: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'dialog-op-1',
            organizationId: 'org-1',
            agentId: 'agent-1',
            clientPhone: '+79991112233',
            isPaused: false,
            agent: { pauseConfig: { userIntervention: true } },
          }),
          update: jest.fn(),
        },
        message: {
          create: jest.fn().mockImplementation(({ data }) => ({
            id: 'msg-op-1',
            ...data,
          })),
          update: jest.fn().mockImplementation(({ data }) => {
            messageStatus = data.status;
            return { id: 'msg-op-1', status: data.status };
          }),
        },
        outboundJob: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
      } as unknown as PrismaService;

      const whatsappMock = {
        sendMessage: jest.fn().mockResolvedValue({ ok: true }),
      } as unknown as WhatsAppService;

      const queueMock = {
        scheduleResumeJob: jest.fn().mockResolvedValue(undefined),
        cancelResumeJob: jest.fn().mockResolvedValue(undefined),
      } as unknown as OrchestratorQueueService;

      const dialogsService = new DialogsService(prismaMock, whatsappMock, queueMock);

      const result = await dialogsService.sendOperatorMessage(
        'dialog-op-1',
        'org-1',
        'Привет, я оператор',
      );

      expect(result.status).toBe('SENT');
      expect(prismaMock.dialog.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'dialog-op-1' },
          data: expect.objectContaining({
            isPaused: true,
            pauseReason: 'OPERATOR_INTERVENTION',
          }),
        }),
      );
      expect(prismaMock.outboundJob.updateMany).toHaveBeenCalledWith({
        where: { dialogId: 'dialog-op-1', status: 'PENDING' },
        data: { status: 'CANCELLED' },
      });
    });

    it('should transition message status to FAILED and throw BadGatewayException (HTTP 502) if provider fails', async () => {
      let messageStatus = 'PENDING';
      const prismaMock = {
        dialog: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'dialog-op-2',
            organizationId: 'org-1',
            agentId: 'agent-1',
            clientPhone: '+79991112233',
            isPaused: false,
            agent: { pauseConfig: { userIntervention: false } },
          }),
          update: jest.fn(),
        },
        message: {
          create: jest.fn().mockImplementation(({ data }) => ({
            id: 'msg-op-2',
            ...data,
          })),
          update: jest.fn().mockImplementation(({ data }) => {
            messageStatus = data.status;
            return { id: 'msg-op-2', status: data.status };
          }),
        },
        outboundJob: {
          updateMany: jest.fn(),
        },
      } as unknown as PrismaService;

      const whatsappMock = {
        sendMessage: jest.fn().mockRejectedValue(new Error('WhatsApp service down')),
      } as unknown as WhatsAppService;

      const queueMock = {
        scheduleResumeJob: jest.fn().mockResolvedValue(undefined),
        cancelResumeJob: jest.fn().mockResolvedValue(undefined),
      } as unknown as OrchestratorQueueService;

      const dialogsService = new DialogsService(prismaMock, whatsappMock, queueMock);

      await expect(
        dialogsService.sendOperatorMessage('dialog-op-2', 'org-1', 'Сообщение в упавший канал'),
      ).rejects.toThrow(BadGatewayException);

      expect(messageStatus).toBe('FAILED');
    });
  });

  describe('TC-08: Partial UpdateAgentDto Validation', () => {
    it('should allow partial update with only isActive without requiring name or systemPrompt', async () => {
      const dto = plainToInstance(UpdateAgentDto, { isActive: false });
      const errors = await validate(dto);
      expect(errors.length).toBe(0);
    });

    it('should allow partial update with only bufferSeconds and splittingConfig', async () => {
      const dto = plainToInstance(UpdateAgentDto, {
        bufferSeconds: 10,
        splittingConfig: { enabled: true, delimiter: 'sentence' },
      });
      const errors = await validate(dto);
      expect(errors.length).toBe(0);
    });
  });

  describe('TC-09: Inbound Buffering & Single LLM Execution (Item 6a)', () => {
    it('should buffer 3 incoming messages at bufferSeconds=5 and execute LLM exactly 1 time with all texts', async () => {
      const messagesHistory: Array<{ senderType: string; content: string }> = [];
      const bufferList: BufferedFragment[] = [];

      const prismaMock = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'agent-buf-1',
            organizationId: 'org-1',
            isActive: true,
            systemPrompt: 'Системная инструкция',
            bufferSeconds: 5,
            model: 'gpt-4o-mini',
            temperature: 0.5,
          }),
        },
        inboundDeduplication: {
          findUnique: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({ id: 'dedup-1' }),
          update: jest.fn().mockResolvedValue({}),
        },
        outboundJob: {
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        functionCall: {
          create: jest.fn().mockResolvedValue({}),
        },
        dialog: {
          upsert: jest.fn().mockResolvedValue({
            id: 'dialog-buf-1',
            organizationId: 'org-1',
            agentId: 'agent-buf-1',
            clientPhone: '+79991112233',
            isPaused: false,
          }),
          update: jest.fn().mockResolvedValue({}),
          findUnique: jest.fn().mockResolvedValue({
            id: 'dialog-buf-1',
            organizationId: 'org-1',
            agentId: 'agent-buf-1',
            clientPhone: '+79991112233',
          }),
        },
        message: {
          create: jest.fn().mockImplementation(({ data }) => {
            messagesHistory.push({ senderType: data.senderType, content: data.content });
            return { id: `msg-${Date.now()}`, ...data };
          }),
          update: jest.fn().mockResolvedValue({}),
          findMany: jest.fn().mockImplementation(() => messagesHistory),
        },
      } as unknown as PrismaService;

      const bufferMock = {
        appendFragment: jest.fn().mockImplementation((dialogId, fragment, bufferSec) => {
          bufferList.push(fragment);
          return { fragments: [...bufferList], isFirstFragment: bufferList.length === 1 };
        }),
        takeBufferForProcessing: jest.fn().mockImplementation(() => {
          const items = [...bufferList];
          bufferList.length = 0;
          return items;
        }),
        commitProcessingBuffer: jest.fn().mockResolvedValue(undefined),
        rollbackProcessingBuffer: jest.fn().mockImplementation(() => bufferList.length),
        discardProcessingBuffer: jest.fn().mockImplementation(() => {
          bufferList.length = 0;
        }),
        getAndClearBuffer: jest.fn().mockImplementation(() => {
          const items = [...bufferList];
          bufferList.length = 0;
          return items;
        }),
        getLastFragmentTimestamp: jest.fn().mockResolvedValue(Date.now() - 5100),
        getBufferLength: jest.fn().mockImplementation(() => bufferList.length),
        acquireDialogLock: jest.fn().mockResolvedValue('token-abc'),
        releaseDialogLock: jest.fn().mockResolvedValue(true),
      } as unknown as BufferService;

      const queueMock = {
        scheduleBufferJob: jest.fn().mockResolvedValue(undefined),
        rescheduleBufferJob: jest.fn().mockResolvedValue(undefined),
        registerBufferHandler: jest.fn(),
        registerOutboundHandler: jest.fn(),
      } as unknown as OrchestratorQueueService;

      const llmMock = {
        generateReply: jest.fn().mockResolvedValue({ content: 'Ответ ИИ на 3 вопроса', toolCalls: [] }),
      } as unknown as LlmService;

      const whatsappMock = {
        sendMessage: jest.fn().mockResolvedValue({ ok: true }),
      } as unknown as WhatsAppService;

      const preSendMock = {
        validateBeforeSend: jest.fn().mockResolvedValue({ canSend: true, reason: 'VALID' }),
      } as unknown as PreSendValidatorService;

      const orchestrator = new OrchestratorService(
        prismaMock,
        bufferMock,
        preSendMock,
        splittingService,
        llmMock,
        whatsappMock,
        queueMock,
      );

      // 1. Send 3 inbound messages
      const r1 = await orchestrator.handleInboundMessage({
        agentId: 'agent-buf-1',
        senderPhone: '+79991112233',
        senderName: 'Client',
        text: 'Фрагмент 1',
        externalMessageId: 'm1',
      });
      const r2 = await orchestrator.handleInboundMessage({
        agentId: 'agent-buf-1',
        senderPhone: '+79991112233',
        senderName: 'Client',
        text: 'Фрагмент 2',
        externalMessageId: 'm2',
      });
      const r3 = await orchestrator.handleInboundMessage({
        agentId: 'agent-buf-1',
        senderPhone: '+79991112233',
        senderName: 'Client',
        text: 'Фрагмент 3',
        externalMessageId: 'm3',
      });

      expect(r1.status).toBe('BUFFERED');
      expect(r2.status).toBe('BUFFERED');
      expect(r3.status).toBe('BUFFERED');
      expect(queueMock.scheduleBufferJob).toHaveBeenCalledTimes(3);

      // 2. Worker executes handleBufferJob
      await orchestrator.handleBufferJob({
        dialogId: 'dialog-buf-1',
        agentId: 'agent-buf-1',
        bufferSeconds: 5,
      });

      // 3. Verify generateReply called exactly 1 time
      expect(llmMock.generateReply).toHaveBeenCalledTimes(1);

      // 4. Verify generateReply received all 3 messages in history
      const passedMessages = (llmMock.generateReply as jest.Mock).mock.calls[0][1];
      const userContents = passedMessages.filter((m: any) => m.role === 'user').map((m: any) => m.content);
      expect(userContents).toContain('Фрагмент 1');
      expect(userContents).toContain('Фрагмент 2');
      expect(userContents).toContain('Фрагмент 3');

      // 5. Verify assistant reply sent to WhatsApp
      expect(whatsappMock.sendMessage).toHaveBeenCalledWith(
        'agent-buf-1',
        '+79991112233',
        'Ответ ИИ на 3 вопроса',
      );
    });
  });

  describe('TC-10: Lock Contention between Parallel handleBufferJob (Item 6b)', () => {
    it('should only allow 1 worker to execute LLM when 2 handleBufferJob tasks run concurrently', async () => {
      let isLocked = false;
      const bufferList: BufferedFragment[] = [
        { messageId: 'm1', senderPhone: '+7999', senderName: 'C', text: 'Текст', timestamp: 1 },
      ];

      const bufferMock = {
        takeBufferForProcessing: jest.fn().mockImplementation(() => {
          const items = [...bufferList];
          bufferList.length = 0;
          return items;
        }),
        commitProcessingBuffer: jest.fn().mockResolvedValue(undefined),
        rollbackProcessingBuffer: jest.fn().mockImplementation(() => bufferList.length),
        discardProcessingBuffer: jest.fn().mockImplementation(() => {
          bufferList.length = 0;
        }),
        getAndClearBuffer: jest.fn().mockImplementation(() => {
          const items = [...bufferList];
          bufferList.length = 0;
          return items;
        }),
        getLastFragmentTimestamp: jest.fn().mockResolvedValue(Date.now() - 6000),
        getBufferLength: jest.fn().mockResolvedValue(0),
        acquireDialogLock: jest.fn().mockImplementation(() => {
          if (isLocked) return null; // Busy!
          isLocked = true;
          return 'token-active';
        }),
        releaseDialogLock: jest.fn().mockImplementation(() => {
          isLocked = false;
          return true;
        }),
      } as unknown as BufferService;

      const queueMock = {
        scheduleBufferJob: jest.fn().mockResolvedValue(undefined),
        rescheduleBufferJob: jest.fn().mockResolvedValue(undefined),
      } as unknown as OrchestratorQueueService;

      const llmMock = {
        generateReply: jest.fn().mockImplementation(() => new Promise((res) => setTimeout(() => res({ content: 'Reply', toolCalls: [] }), 50))),
      } as unknown as LlmService;

      const prismaMock = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'agent-1',
            organizationId: 'org-1',
            systemPrompt: 'System',
          }),
        },
        dialog: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'dialog-1',
            clientPhone: '+7999',
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        message: {
          create: jest.fn().mockResolvedValue({ id: 'msg-1' }),
          update: jest.fn().mockResolvedValue({}),
          findMany: jest.fn().mockResolvedValue([]),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        functionCall: {
          create: jest.fn().mockResolvedValue({}),
        },
      } as unknown as PrismaService;

      const preSendMock = {
        validateBeforeSend: jest.fn().mockResolvedValue({ canSend: true, reason: 'VALID' }),
      } as unknown as PreSendValidatorService;

      const whatsappMock = {
        sendMessage: jest.fn().mockResolvedValue({ ok: true }),
      } as unknown as WhatsAppService;

      const orchestrator = new OrchestratorService(
        prismaMock,
        bufferMock,
        preSendMock,
        splittingService,
        llmMock,
        whatsappMock,
        queueMock,
      );

      // Launch 2 parallel handleBufferJob calls
      const job1 = orchestrator.handleBufferJob({ dialogId: 'dialog-1', agentId: 'agent-1', bufferSeconds: 5 });
      const job2 = orchestrator.handleBufferJob({ dialogId: 'dialog-1', agentId: 'agent-1', bufferSeconds: 5 });

      await Promise.all([job1, job2]);

      // Exactly 1 LLM execution!
      expect(llmMock.generateReply).toHaveBeenCalledTimes(1);
      // The second job rescheduled for retry
      expect(queueMock.rescheduleBufferJob).toHaveBeenCalledWith('dialog-1', 'agent-1', 5, 1000);
    });
  });

  describe('TC-11: Outbound Job Cancellation (Item 6c)', () => {
    it('should not dispatch to WhatsApp if OutboundJob status is CANCELLED in DB', async () => {
      const prismaMock = {
        outboundJob: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'job-cancelled-1',
            status: 'CANCELLED',
          }),
          update: jest.fn(),
        },
      } as unknown as PrismaService;

      const whatsappMock = {
        sendMessage: jest.fn(),
      } as unknown as WhatsAppService;

      const orchestrator = new OrchestratorService(
        prismaMock,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        whatsappMock,
        {} as any,
      );

      await orchestrator.handleOutboundJob({
        outboundJobId: 'job-cancelled-1',
        dialogId: 'dialog-1',
        agentId: 'agent-1',
        clientPhone: '+79991112233',
        content: 'Вторая часть ответа',
        jobCreatedAt: new Date().toISOString(),
      });

      expect(whatsappMock.sendMessage).not.toHaveBeenCalled();
    });

    it('should cancel OutboundJob and abort send if preSendValidator indicates operator intervened or dialog paused', async () => {
      const updateMock = jest.fn();
      const prismaMock = {
        outboundJob: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'job-pending-1',
            status: 'PENDING',
          }),
          update: updateMock,
        },
      } as unknown as PrismaService;

      const preSendMock = {
        validateBeforeSend: jest.fn().mockResolvedValue({ canSend: false, reason: 'OPERATOR_INTERVENED' }),
      } as unknown as PreSendValidatorService;

      const whatsappMock = {
        sendMessage: jest.fn(),
      } as unknown as WhatsAppService;

      const orchestrator = new OrchestratorService(
        prismaMock,
        {} as any,
        preSendMock,
        {} as any,
        {} as any,
        whatsappMock,
        {} as any,
      );

      await orchestrator.handleOutboundJob({
        outboundJobId: 'job-pending-1',
        dialogId: 'dialog-1',
        agentId: 'agent-1',
        clientPhone: '+79991112233',
        content: 'Вторая часть ответа',
        jobCreatedAt: new Date().toISOString(),
      });

      expect(updateMock).toHaveBeenCalledWith({
        where: { id: 'job-pending-1' },
        data: { status: 'CANCELLED' },
      });
      expect(whatsappMock.sendMessage).not.toHaveBeenCalled();
    });
  });

  describe('TC-12: Fragment Arrives During Active Processing (Item 1)', () => {
    it('should detect new fragments arriving during active execution and schedule follow-up job so no fragment is lost', async () => {
      const bufferList: BufferedFragment[] = [
        { messageId: 'm1', senderPhone: '+7999', senderName: 'C', text: 'Первый вопрос', timestamp: 1 },
      ];

      const queueMock = {
        scheduleBufferJob: jest.fn().mockResolvedValue(undefined),
        rescheduleBufferJob: jest.fn().mockResolvedValue(undefined),
      } as unknown as OrchestratorQueueService;

      let lastTimestamp = Date.now() - 6000;

      const bufferMock = {
        takeBufferForProcessing: jest.fn().mockImplementation(() => {
          const items = [...bufferList];
          bufferList.length = 0;
          return items;
        }),
        commitProcessingBuffer: jest.fn().mockResolvedValue(undefined),
        rollbackProcessingBuffer: jest.fn().mockImplementation(() => bufferList.length),
        discardProcessingBuffer: jest.fn().mockImplementation(() => {
          bufferList.length = 0;
        }),
        getAndClearBuffer: jest.fn().mockImplementation(() => {
          const items = [...bufferList];
          bufferList.length = 0;
          return items;
        }),
        getLastFragmentTimestamp: jest.fn().mockImplementation(() => lastTimestamp),
        getBufferLength: jest.fn().mockImplementation(() => bufferList.length),
        acquireDialogLock: jest.fn().mockResolvedValue('token-active'),
        releaseDialogLock: jest.fn().mockResolvedValue(true),
      } as unknown as BufferService;

      let firstCall = true;
      const llmMock = {
        generateReply: jest.fn().mockImplementation(async () => {
          if (firstCall) {
            firstCall = false;
            // While 1st LLM call is running, client sends new fragment!
            bufferList.push({
              messageId: 'm2',
              senderPhone: '+7999',
              senderName: 'C',
              text: 'Второй вопрос во время генерации',
              timestamp: Date.now(),
            });
            lastTimestamp = Date.now() - 6000;
          }
          return { content: 'Ответ на вопрос', toolCalls: [] };
        }),
      } as unknown as LlmService;

      const prismaMock = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'agent-1',
            organizationId: 'org-1',
            systemPrompt: 'System',
          }),
        },
        dialog: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'dialog-1',
            clientPhone: '+7999',
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        message: {
          create: jest.fn().mockResolvedValue({ id: 'msg-1' }),
          update: jest.fn().mockResolvedValue({}),
          findMany: jest.fn().mockResolvedValue([]),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        functionCall: {
          create: jest.fn().mockResolvedValue({}),
        },
      } as unknown as PrismaService;

      const preSendMock = {
        validateBeforeSend: jest.fn().mockResolvedValue({ canSend: true, reason: 'VALID' }),
      } as unknown as PreSendValidatorService;

      const whatsappMock = {
        sendMessage: jest.fn().mockResolvedValue({ ok: true }),
      } as unknown as WhatsAppService;

      const orchestrator = new OrchestratorService(
        prismaMock,
        bufferMock,
        preSendMock,
        splittingService,
        llmMock,
        whatsappMock,
        queueMock,
      );

      // Run 1st buffer job
      await orchestrator.handleBufferJob({
        dialogId: 'dialog-1',
        agentId: 'agent-1',
        bufferSeconds: 5,
      });

      // Verify that in finally, queueService.scheduleBufferJob was called to process the arrived fragment!
      expect(queueMock.scheduleBufferJob).toHaveBeenCalledWith('dialog-1', 'agent-1', expect.any(Number));

      // Now run the follow-up job that was scheduled:
      await orchestrator.handleBufferJob({
        dialogId: 'dialog-1',
        agentId: 'agent-1',
        bufferSeconds: 5,
      });

      // LLM was called a second time to process the second fragment
      expect(llmMock.generateReply).toHaveBeenCalledTimes(2);
      expect(bufferList.length).toBe(0);
    });
  });

  describe('TC-13: Error Recovery: LLM throws error once, succeeds on 2nd attempt (Stage 3 Item a)', () => {
    it('should roll back fragments to buffer on 1st error and succeed on 2nd attempt with 0 fragments lost', async () => {
      const bufferList: BufferedFragment[] = [
        { messageId: 'm1', senderPhone: '+7999', senderName: 'C', text: 'Сообщение 1', timestamp: 1 },
      ];
      let processingList: BufferedFragment[] = [];

      const bufferMock = {
        takeBufferForProcessing: jest.fn().mockImplementation(() => {
          processingList = [...bufferList];
          bufferList.length = 0;
          return processingList;
        }),
        rollbackProcessingBuffer: jest.fn().mockImplementation(() => {
          bufferList.unshift(...processingList);
          const count = processingList.length;
          processingList = [];
          return count;
        }),
        commitProcessingBuffer: jest.fn().mockImplementation(() => {
          processingList = [];
        }),
        discardProcessingBuffer: jest.fn().mockImplementation(() => {
          processingList = [];
          bufferList.length = 0;
        }),
        getBufferLength: jest.fn().mockImplementation(() => bufferList.length),
        getLastFragmentTimestamp: jest.fn().mockResolvedValue(Date.now() - 6000),
        acquireDialogLock: jest.fn().mockResolvedValue('token-tc13'),
        releaseDialogLock: jest.fn().mockResolvedValue(true),
      } as unknown as BufferService;

      let callCount = 0;
      const llmMock = {
        generateReply: jest.fn().mockImplementation(async () => {
          callCount++;
          if (callCount === 1) {
            throw new Error('Temporary 503 Provider Error');
          }
          return { content: 'Успешный ответ LLM со 2-й попытки', toolCalls: [] };
        }),
      } as unknown as LlmService;

      const createdMessages: any[] = [];
      const prismaMock = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'agent-1',
            organizationId: 'org-1',
            systemPrompt: 'Sys',
          }),
        },
        dialog: {
          findUnique: jest.fn().mockResolvedValue({ id: 'dialog-1', clientPhone: '+7999' }),
          update: jest.fn().mockResolvedValue({}),
        },
        message: {
          create: jest.fn().mockImplementation(({ data }) => {
            const msg = { id: `msg-${Date.now()}`, ...data };
            createdMessages.push(msg);
            return msg;
          }),
          update: jest.fn().mockResolvedValue({}),
          findMany: jest.fn().mockResolvedValue([]),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        functionCall: {
          create: jest.fn().mockResolvedValue({}),
        },
      } as unknown as PrismaService;

      const queueMock = {
        scheduleBufferJob: jest.fn().mockResolvedValue(undefined),
        rescheduleBufferJob: jest.fn().mockResolvedValue(undefined),
      } as unknown as OrchestratorQueueService;

      const preSendMock = {
        validateBeforeSend: jest.fn().mockResolvedValue({ canSend: true, reason: 'VALID' }),
      } as unknown as PreSendValidatorService;

      const whatsappMock = {
        sendMessage: jest.fn().mockResolvedValue({ ok: true }),
      } as unknown as WhatsAppService;

      const orchestrator = new OrchestratorService(
        prismaMock,
        bufferMock,
        preSendMock,
        splittingService,
        llmMock,
        whatsappMock,
        queueMock,
      );

      // Attempt 1: BullMQ executes job (attemptsMade = 0)
      const job1 = { attemptsMade: 0, opts: { attempts: 3 } };
      await expect(
        orchestrator.handleBufferJob({ dialogId: 'dialog-1', agentId: 'agent-1', bufferSeconds: 5 }, job1),
      ).rejects.toThrow('Temporary 503 Provider Error');

      // Verify that rollback occurred and fragments are back in buffer!
      expect(bufferMock.rollbackProcessingBuffer).toHaveBeenCalledWith('dialog-1');
      expect(bufferList.length).toBe(1);
      expect(bufferList[0].text).toBe('Сообщение 1');
      expect(createdMessages.length).toBe(0);

      // Attempt 2: BullMQ retries job (attemptsMade = 1)
      const job2 = { attemptsMade: 1, opts: { attempts: 3 } };
      await orchestrator.handleBufferJob({ dialogId: 'dialog-1', agentId: 'agent-1', bufferSeconds: 5 }, job2);

      // Verify that 2nd attempt committed processing and created exactly 1 assistant response
      expect(bufferMock.commitProcessingBuffer).toHaveBeenCalledWith('dialog-1');
      expect(createdMessages.length).toBe(1);
      expect(createdMessages[0].content).toBe('Успешный ответ LLM со 2-й попытки');
      expect(whatsappMock.sendMessage).toHaveBeenCalledTimes(1);
    });
  });

  describe('TC-14: Error Recovery: LLM exhausts all 3 attempts (Stage 3 Item b)', () => {
    it('should discard buffer, update Dialog.lastError, and NOT create assistant message after 3 failures', async () => {
      const bufferList: BufferedFragment[] = [
        { messageId: 'm1', senderPhone: '+7999', senderName: 'C', text: 'Погибший вопрос', timestamp: 1 },
      ];
      let processingList: BufferedFragment[] = [];

      const bufferMock = {
        takeBufferForProcessing: jest.fn().mockImplementation(() => {
          processingList = [...bufferList];
          bufferList.length = 0;
          return processingList;
        }),
        rollbackProcessingBuffer: jest.fn().mockImplementation(() => {
          bufferList.unshift(...processingList);
          processingList = [];
          return bufferList.length;
        }),
        commitProcessingBuffer: jest.fn().mockImplementation(() => {
          processingList = [];
        }),
        discardProcessingBuffer: jest.fn().mockImplementation(() => {
          processingList = [];
          bufferList.length = 0;
        }),
        getBufferLength: jest.fn().mockImplementation(() => bufferList.length),
        getLastFragmentTimestamp: jest.fn().mockResolvedValue(Date.now() - 6000),
        acquireDialogLock: jest.fn().mockResolvedValue('token-tc14'),
        releaseDialogLock: jest.fn().mockResolvedValue(true),
      } as unknown as BufferService;

      const llmMock = {
        generateReply: jest.fn().mockRejectedValue(new Error('Persistent LLM Timeout 60s')),
      } as unknown as LlmService;

      const createdMessages: any[] = [];
      let updatedDialogData: any = null;
      const prismaMock = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({ id: 'agent-1', organizationId: 'org-1', systemPrompt: 'Sys' }),
        },
        dialog: {
          findUnique: jest.fn().mockResolvedValue({ id: 'dialog-1', clientPhone: '+7999' }),
          update: jest.fn().mockImplementation(({ where, data }) => {
            updatedDialogData = data;
            return { id: where.id, ...data };
          }),
        },
        message: {
          create: jest.fn().mockImplementation(({ data }) => {
            createdMessages.push(data);
            return { id: 'm', ...data };
          }),
          update: jest.fn().mockResolvedValue({}),
          findMany: jest.fn().mockResolvedValue([]),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        functionCall: {
          create: jest.fn().mockResolvedValue({}),
        },
      } as unknown as PrismaService;

      const queueMock = {
        scheduleBufferJob: jest.fn().mockResolvedValue(undefined),
        rescheduleBufferJob: jest.fn().mockResolvedValue(undefined),
      } as unknown as OrchestratorQueueService;

      const preSendMock = {
        validateBeforeSend: jest.fn().mockResolvedValue({ canSend: true, reason: 'VALID' }),
      } as unknown as PreSendValidatorService;

      const whatsappMock = {
        sendMessage: jest.fn().mockResolvedValue({ ok: true }),
      } as unknown as WhatsAppService;

      const orchestrator = new OrchestratorService(
        prismaMock,
        bufferMock,
        preSendMock,
        splittingService,
        llmMock,
        whatsappMock,
        queueMock,
      );

      // Attempt 1 (attemptsMade: 0)
      await expect(
        orchestrator.handleBufferJob(
          { dialogId: 'dialog-1', agentId: 'agent-1', bufferSeconds: 5 },
          { attemptsMade: 0, opts: { attempts: 3 } },
        ),
      ).rejects.toThrow('Persistent LLM Timeout 60s');
      expect(bufferMock.rollbackProcessingBuffer).toHaveBeenCalledTimes(1);

      // Attempt 2 (attemptsMade: 1)
      await expect(
        orchestrator.handleBufferJob(
          { dialogId: 'dialog-1', agentId: 'agent-1', bufferSeconds: 5 },
          { attemptsMade: 1, opts: { attempts: 3 } },
        ),
      ).rejects.toThrow('Persistent LLM Timeout 60s');
      expect(bufferMock.rollbackProcessingBuffer).toHaveBeenCalledTimes(2);

      // Attempt 3 (attemptsMade: 2) -> Final Attempt!
      await expect(
        orchestrator.handleBufferJob(
          { dialogId: 'dialog-1', agentId: 'agent-1', bufferSeconds: 5 },
          { attemptsMade: 2, opts: { attempts: 3 } },
        ),
      ).rejects.toThrow('Persistent LLM Timeout 60s');

      // Verify that after 3 attempts:
      // 1. Buffer was discarded and is empty
      expect(bufferMock.discardProcessingBuffer).toHaveBeenCalledWith('dialog-1');
      expect(bufferList.length).toBe(0);

      // 2. Dialog lastError and lastErrorAt are populated in DB
      expect(updatedDialogData).toBeDefined();
      expect(updatedDialogData.lastError).toBe('Persistent LLM Timeout 60s');
      expect(updatedDialogData.lastErrorAt).toBeInstanceOf(Date);

      // 3. No assistant message was ever created
      expect(createdMessages.length).toBe(0);
      expect(whatsappMock.sendMessage).not.toHaveBeenCalled();
    });
  });

  describe('TC-15: Concurrency Limit: Rescheduling without burning attempts (Stage 3 Item c)', () => {
    it('should roll back buffer and reschedule without throwing error or burning attempts', async () => {
      const bufferList: BufferedFragment[] = [
        { messageId: 'm1', senderPhone: '+7999', senderName: 'C', text: 'Текст', timestamp: 1 },
      ];
      let processingList: BufferedFragment[] = [];

      const bufferMock = {
        takeBufferForProcessing: jest.fn().mockImplementation(() => {
          processingList = [...bufferList];
          bufferList.length = 0;
          return processingList;
        }),
        rollbackProcessingBuffer: jest.fn().mockImplementation(() => {
          bufferList.unshift(...processingList);
          processingList = [];
          return bufferList.length;
        }),
        getBufferLength: jest.fn().mockImplementation(() => bufferList.length),
        getLastFragmentTimestamp: jest.fn().mockResolvedValue(Date.now() - 6000),
        acquireDialogLock: jest.fn().mockResolvedValue('token-tc15'),
        releaseDialogLock: jest.fn().mockResolvedValue(true),
      } as unknown as BufferService;

      const llmMock = {
        generateReply: jest.fn().mockRejectedValue(
          new LlmConcurrencyLimitException('LLM concurrency limit of 5 exceeded for organization.'),
        ),
      } as unknown as LlmService;

      const prismaMock = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({ id: 'agent-1', organizationId: 'org-1', systemPrompt: 'Sys' }),
        },
        dialog: {
          findUnique: jest.fn().mockResolvedValue({ id: 'dialog-1', clientPhone: '+7999' }),
          update: jest.fn().mockResolvedValue({}),
        },
        message: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        functionCall: {
          create: jest.fn().mockResolvedValue({}),
        },
      } as unknown as PrismaService;

      const queueMock = {
        rescheduleBufferJob: jest.fn().mockResolvedValue(undefined),
      } as unknown as OrchestratorQueueService;

      const preSendMock = {} as unknown as PreSendValidatorService;
      const whatsappMock = {} as unknown as WhatsAppService;

      const orchestrator = new OrchestratorService(
        prismaMock,
        bufferMock,
        preSendMock,
        splittingService,
        llmMock,
        whatsappMock,
        queueMock,
      );

      // Job runs (attemptsMade: 0)
      const job = { attemptsMade: 0, opts: { attempts: 3 } };

      // Crucial: Must NOT throw! (resolves normally so BullMQ doesn't increment attemptsMade)
      await expect(
        orchestrator.handleBufferJob({ dialogId: 'dialog-1', agentId: 'agent-1', bufferSeconds: 5 }, job),
      ).resolves.not.toThrow();

      // Buffer was rolled back
      expect(bufferMock.rollbackProcessingBuffer).toHaveBeenCalledWith('dialog-1');
      expect(bufferList.length).toBe(1);

      // Rescheduled with delay ~3000ms
      expect(queueMock.rescheduleBufferJob).toHaveBeenCalledWith('dialog-1', 'agent-1', 5, 3000);

      // Dialog lastError was NOT written
      expect(prismaMock.dialog.update).not.toHaveBeenCalled();
    });
  });

  describe('TC-16: Inbound Deduplication & Stalled Webhook Reprocessing (Stage 3 Item d)', () => {
    let prismaMock: any;
    let orchestrator: OrchestratorService;
    let bufferMock: any;
    let queueMock: any;
    let llmMock: any;
    let whatsappMock: any;

    beforeEach(() => {
      bufferMock = {
        appendFragment: jest.fn().mockResolvedValue({ fragments: [], isFirstFragment: true }),
        acquireDialogLock: jest.fn().mockResolvedValue('token-16'),
        releaseDialogLock: jest.fn().mockResolvedValue(true),
      };
      queueMock = {
        scheduleBufferJob: jest.fn().mockResolvedValue(undefined),
        rescheduleBufferJob: jest.fn().mockResolvedValue(undefined),
        registerBufferHandler: jest.fn(),
        registerOutboundHandler: jest.fn(),
      };
      llmMock = {
        generateReply: jest.fn().mockResolvedValue({ content: 'Ответ ИИ', toolCalls: [] }),
      };
      whatsappMock = {
        sendMessage: jest.fn().mockResolvedValue({ ok: true }),
      };
    });

    it('should ignore duplicate inbound message when duplicate arrived within 60s (status RECEIVED)', async () => {
      prismaMock = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({ id: 'agent-1', organizationId: 'org-1', isActive: true, bufferSeconds: 0 }),
        },
        inboundDeduplication: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'dedup-1',
            status: 'RECEIVED',
            receivedAt: new Date(Date.now() - 15000), // 15 seconds ago (<= 60s)
          }),
        },
        dialog: { upsert: jest.fn() },
        message: { create: jest.fn() },
      };

      orchestrator = new OrchestratorService(
        prismaMock,
        bufferMock,
        {} as any,
        splittingService,
        llmMock,
        whatsappMock,
        queueMock,
      );

      const res = await orchestrator.handleInboundMessage({
        agentId: 'agent-1',
        senderPhone: '+79991112233',
        senderName: 'Тест',
        text: 'Привет',
        externalMessageId: 'ext-dup-fresh',
      });

      expect(res).toEqual({ status: 'DUPLICATE_IGNORED' });
      expect(prismaMock.dialog.upsert).not.toHaveBeenCalled();
      expect(prismaMock.message.create).not.toHaveBeenCalled();
    });

    it('should ignore duplicate inbound message when status is PROCESSED', async () => {
      prismaMock = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({ id: 'agent-1', organizationId: 'org-1', isActive: true, bufferSeconds: 0 }),
        },
        inboundDeduplication: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'dedup-2',
            status: 'PROCESSED',
            receivedAt: new Date(Date.now() - 120000), // 2 mins ago
          }),
        },
        dialog: { upsert: jest.fn() },
      };

      orchestrator = new OrchestratorService(
        prismaMock,
        bufferMock,
        {} as any,
        splittingService,
        llmMock,
        whatsappMock,
        queueMock,
      );

      const res = await orchestrator.handleInboundMessage({
        agentId: 'agent-1',
        senderPhone: '+79991112233',
        senderName: 'Тест',
        text: 'Привет',
        externalMessageId: 'ext-dup-processed',
      });

      expect(res).toEqual({ status: 'DUPLICATE_IGNORED' });
      expect(prismaMock.dialog.upsert).not.toHaveBeenCalled();
    });

    it('should allow reprocessing of stalled inbound message when status is RECEIVED and age > 60s', async () => {
      prismaMock = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'agent-1',
            organizationId: 'org-1',
            isActive: true,
            bufferSeconds: 0,
            systemPrompt: 'Sys',
          }),
        },
        inboundDeduplication: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'dedup-stalled-1',
            status: 'RECEIVED',
            receivedAt: new Date(Date.now() - 75000), // 75 seconds ago (> 60s stalled!)
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        dialog: {
          upsert: jest.fn().mockResolvedValue({
            id: 'dialog-1',
            clientPhone: '+79991112233',
            isPaused: false,
          }),
          update: jest.fn().mockResolvedValue({}),
          findUnique: jest.fn().mockResolvedValue({ id: 'dialog-1', clientPhone: '+79991112233' }),
        },
        outboundJob: {
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        functionCall: {
          create: jest.fn().mockResolvedValue({}),
        },
        message: {
          create: jest.fn().mockResolvedValue({ id: 'msg-rec' }),
          update: jest.fn().mockResolvedValue({}),
          findMany: jest.fn().mockResolvedValue([]),
        },
      };

      const preSendMock = {
        validateBeforeSend: jest.fn().mockResolvedValue({ canSend: true, reason: 'VALID' }),
      } as unknown as PreSendValidatorService;

      orchestrator = new OrchestratorService(
        prismaMock,
        bufferMock,
        preSendMock,
        splittingService,
        llmMock,
        whatsappMock,
        queueMock,
      );

      const res = await orchestrator.handleInboundMessage({
        agentId: 'agent-1',
        senderPhone: '+79991112233',
        senderName: 'Тест',
        text: 'Повторный вебхук после рестарта сервера',
        externalMessageId: 'ext-stalled-retry',
      });

      expect(res.status).toBe('PROCESSED');
      expect(prismaMock.dialog.upsert).toHaveBeenCalled();
      expect(prismaMock.message.create).toHaveBeenCalled();
      expect(prismaMock.inboundDeduplication.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { status: 'PROCESSED' },
        }),
      );
    });
  });

  describe('TC-17: Immediate Path Resilience (bufferSeconds=0) (Stage 3 Item 2)', () => {
    it('should catch immediate LLM failure, buffer fragment, enqueue BullMQ retry, and return BUFFERED without 500', async () => {
      const bufferMock = {
        acquireDialogLock: jest.fn().mockResolvedValue('token-imm'),
        releaseDialogLock: jest.fn().mockResolvedValue(true),
        appendFragment: jest.fn().mockResolvedValue({ fragments: [], isFirstFragment: true }),
      } as unknown as BufferService;

      const queueMock = {
        rescheduleBufferJob: jest.fn().mockResolvedValue(undefined),
      } as unknown as OrchestratorQueueService;

      const llmMock = {
        generateReply: jest.fn().mockRejectedValue(new Error('OpenAI Connection Reset')),
      } as unknown as LlmService;

      const prismaMock = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'agent-1',
            organizationId: 'org-1',
            isActive: true,
            bufferSeconds: 0,
            systemPrompt: 'Sys',
          }),
        },
        inboundDeduplication: {
          findUnique: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({}),
          update: jest.fn().mockResolvedValue({}),
        },
        dialog: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'dialog-imm-fail',
            clientPhone: '+79991112233',
            isBanned: false,
          }),
          upsert: jest.fn().mockResolvedValue({
            id: 'dialog-imm-fail',
            clientPhone: '+79991112233',
            isPaused: false,
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        outboundJob: {
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        functionCall: {
          create: jest.fn().mockResolvedValue({}),
        },
        message: {
          create: jest.fn().mockResolvedValue({ id: 'msg-user' }),
          findMany: jest.fn().mockResolvedValue([]),
        },
      } as unknown as PrismaService;

      const orchestrator = new OrchestratorService(
        prismaMock,
        bufferMock,
        {} as any,
        splittingService,
        llmMock,
        {} as any,
        queueMock,
      );

      const res = await orchestrator.handleInboundMessage({
        agentId: 'agent-1',
        senderPhone: '+79991112233',
        senderName: 'Клиент',
        text: 'Тест сбоя немедленной генерации',
        externalMessageId: 'ext-imm-fail',
      });

      expect(res).toEqual({
        status: 'BUFFERED',
        dialogId: 'dialog-imm-fail',
      });

      expect(bufferMock.appendFragment).toHaveBeenCalledWith(
        'dialog-imm-fail',
        expect.objectContaining({ text: 'Тест сбоя немедленной генерации' }),
        5,
      );

      expect(queueMock.rescheduleBufferJob).toHaveBeenCalledWith('dialog-imm-fail', 'agent-1', 0, 2000);
      expect(bufferMock.releaseDialogLock).toHaveBeenCalledWith('dialog-imm-fail', 'token-imm');
    });
  });

  describe('TC-18: Safe LLM_TIMEOUT_MS parsing with default 60000 (Stage 3 Item 4)', () => {
    it('should use 60000ms default when LLM_TIMEOUT_MS is invalid, NaN, or missing', async () => {
      const configMock = {
        get: jest.fn((key: string, defaultValue?: any) => {
          if (key === 'LLM_PROVIDER') return 'mock';
          if (key === 'LLM_TIMEOUT_MS') return 'invalid-timeout-value';
          return defaultValue;
        }),
      } as unknown as ConfigService;

      const mockProvider = {
        generateResponse: jest.fn().mockResolvedValue('Mock reply'),
      };

      const llmService = new LlmService(configMock, mockProvider as any, {} as any);
      const reply = await llmService.generateReply('org-1', [{ role: 'user', content: 'test' }]);
      expect(reply).toBe('Mock reply');
    });
  });

  describe('TC-19: Buffer Preservation: New fragment in buffer during final attempt failure (Stage 4 Item 1)', () => {
    it('should keep newly arrived fragment in buffer and schedule fresh job when 3rd attempt fails', async () => {
      // m1 was in processing, m2 arrived during 14s retry window and sits in main buffer
      const bufferList: BufferedFragment[] = [
        { messageId: 'm2', senderPhone: '+7999', senderName: 'C', text: 'Новый вопрос во время сбоя', timestamp: Date.now() },
      ];
      let processingList: BufferedFragment[] = [
        { messageId: 'm1', senderPhone: '+7999', senderName: 'C', text: 'Старый сбойный вопрос', timestamp: 1 },
      ];

      const bufferMock = {
        takeBufferForProcessing: jest.fn().mockImplementation(() => {
          const items = [...processingList];
          processingList = [];
          return items;
        }),
        rollbackProcessingBuffer: jest.fn().mockImplementation(() => {
          bufferList.unshift(...processingList);
          processingList = [];
          return bufferList.length;
        }),
        discardProcessingBuffer: jest.fn().mockImplementation(() => {
          // Stage 4 Item 1: Discards ONLY processing key!
          processingList = [];
        }),
        getBufferLength: jest.fn().mockImplementation(() => bufferList.length),
        getLastFragmentTimestamp: jest.fn().mockResolvedValue(Date.now() - 5000),
        acquireDialogLock: jest.fn().mockResolvedValue('token-tc19'),
        releaseDialogLock: jest.fn().mockResolvedValue(true),
      } as unknown as BufferService;

      const llmMock = {
        generateReply: jest.fn().mockRejectedValue(new Error('3rd attempt permanent failure')),
      } as unknown as LlmService;

      const prismaMock = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({ id: 'agent-1', organizationId: 'org-1', systemPrompt: 'Sys' }),
        },
        dialog: {
          findUnique: jest.fn().mockResolvedValue({ id: 'dialog-1', clientPhone: '+7999' }),
          update: jest.fn().mockResolvedValue({}),
        },
        message: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        functionCall: {
          create: jest.fn().mockResolvedValue({}),
        },
      } as unknown as PrismaService;

      const queueMock = {
        scheduleBufferJob: jest.fn().mockResolvedValue(undefined),
        rescheduleBufferJob: jest.fn().mockResolvedValue(undefined),
      } as unknown as OrchestratorQueueService;

      const orchestrator = new OrchestratorService(
        prismaMock,
        bufferMock,
        {} as any,
        splittingService,
        llmMock,
        {} as any,
        queueMock,
      );

      // Attempt 3: Final attempt (attemptsMade: 2, opts.attempts: 3)
      await expect(
        orchestrator.handleBufferJob(
          { dialogId: 'dialog-1', agentId: 'agent-1', bufferSeconds: 5 },
          { attemptsMade: 2, opts: { attempts: 3 } },
        ),
      ).rejects.toThrow('3rd attempt permanent failure');

      // 1. Processing buffer was discarded
      expect(bufferMock.discardProcessingBuffer).toHaveBeenCalledWith('dialog-1');

      // 2. Main buffer STILL HAS m2! (not deleted!)
      expect(bufferList.length).toBe(1);
      expect(bufferList[0].text).toBe('Новый вопрос во время сбоя');

      // 3. A fresh buffer job was scheduled for m2!
      expect(queueMock.scheduleBufferJob).toHaveBeenCalledWith('dialog-1', 'agent-1', expect.any(Number));
    });
  });

  describe('TC-20: Retry Deduplication Boundary: Failures before vs after Part 0 delivery (Stage 4 Item 2)', () => {
    it('should throw and trigger retry if error occurs BEFORE/DURING Part 0 send', async () => {
      const bufferMock = {
        takeBufferForProcessing: jest.fn().mockResolvedValue([
          { messageId: 'm1', senderPhone: '+7999', senderName: 'C', text: 'Вопрос', timestamp: 1 },
        ]),
        commitProcessingBuffer: jest.fn(),
        rollbackProcessingBuffer: jest.fn(),
        acquireDialogLock: jest.fn().mockResolvedValue('token-tc20a'),
        releaseDialogLock: jest.fn().mockResolvedValue(true),
        getBufferLength: jest.fn().mockResolvedValue(0),
        getLastFragmentTimestamp: jest.fn().mockResolvedValue(Date.now() - 6000),
      } as unknown as BufferService;

      const llmMock = {
        generateReply: jest.fn().mockResolvedValue({ content: 'Первая часть\n\nВторая часть', toolCalls: [] }),
      } as unknown as LlmService;

      const whatsappMock = {
        // WhatsApp fails on sending part 0!
        sendMessage: jest.fn().mockRejectedValue(new Error('WhatsApp Socket Disconnected')),
      } as unknown as WhatsAppService;

      const prismaMock = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'agent-1',
            organizationId: 'org-1',
            systemPrompt: 'Sys',
            splittingConfig: { enabled: true, delimiter: 'double_newline' },
          }),
        },
        dialog: {
          findUnique: jest.fn().mockResolvedValue({ id: 'dialog-1', clientPhone: '+7999' }),
          update: jest.fn().mockResolvedValue({}),
        },
        message: {
          create: jest.fn().mockResolvedValue({ id: 'msg-assist' }),
          update: jest.fn().mockResolvedValue({}),
          findMany: jest.fn().mockResolvedValue([]),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        functionCall: {
          create: jest.fn().mockResolvedValue({}),
        },
      } as unknown as PrismaService;

      const queueMock = {
        scheduleBufferJob: jest.fn(),
        scheduleOutboundPartJob: jest.fn(),
      } as unknown as OrchestratorQueueService;

      const preSendMock = {
        validateBeforeSend: jest.fn().mockResolvedValue({ canSend: true, reason: 'VALID' }),
      } as unknown as PreSendValidatorService;

      const orchestrator = new OrchestratorService(
        prismaMock,
        bufferMock,
        preSendMock,
        splittingService,
        llmMock,
        whatsappMock,
        queueMock,
      );

      // Attempt 1: should throw because Part 0 was NOT delivered
      await expect(
        orchestrator.handleBufferJob(
          { dialogId: 'dialog-1', agentId: 'agent-1', bufferSeconds: 0 },
          { attemptsMade: 0, opts: { attempts: 3 } },
        ),
      ).rejects.toThrow('WhatsApp Socket Disconnected');

      // Processing buffer was rolled back for retry
      expect(bufferMock.rollbackProcessingBuffer).toHaveBeenCalledWith('dialog-1');
      // No outbound parts were scheduled
      expect(queueMock.scheduleOutboundPartJob).not.toHaveBeenCalled();
    });

    it('should NOT throw and consider task successful if error occurs AFTER Part 0 is sent (preventing duplicates)', async () => {
      const bufferMock = {
        takeBufferForProcessing: jest.fn().mockResolvedValue([
          { messageId: 'm1', senderPhone: '+7999', senderName: 'C', text: 'Вопрос', timestamp: 1 },
        ]),
        commitProcessingBuffer: jest.fn().mockResolvedValue(undefined),
        rollbackProcessingBuffer: jest.fn(),
        acquireDialogLock: jest.fn().mockResolvedValue('token-tc20b'),
        releaseDialogLock: jest.fn().mockResolvedValue(true),
        getBufferLength: jest.fn().mockResolvedValue(0),
        getLastFragmentTimestamp: jest.fn().mockResolvedValue(Date.now() - 6000),
      } as unknown as BufferService;

      const llmMock = {
        generateReply: jest.fn().mockResolvedValue({ content: 'Первая часть\n\nВторая часть', toolCalls: [] }),
      } as unknown as LlmService;

      const whatsappMock = {
        // WhatsApp successfully delivers part 0!
        sendMessage: jest.fn().mockResolvedValue({ ok: true }),
      } as unknown as WhatsAppService;

      const prismaMock = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'agent-1',
            organizationId: 'org-1',
            systemPrompt: 'Sys',
            splittingConfig: { enabled: true, delimiter: 'double_newline' },
          }),
        },
        dialog: {
          findUnique: jest.fn().mockResolvedValue({ id: 'dialog-1', clientPhone: '+7999' }),
          update: jest.fn().mockResolvedValue({}),
        },
        message: {
          create: jest.fn().mockResolvedValue({ id: 'msg-assist' }),
          update: jest.fn().mockResolvedValue({}),
          findMany: jest.fn().mockResolvedValue([]),
        },
        // DB error on creating outbound job for Part 1!
        outboundJob: {
          create: jest.fn().mockRejectedValue(new Error('PostgreSQL Connection Drop on OutboundJob')),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        functionCall: {
          create: jest.fn().mockResolvedValue({}),
        },
      } as unknown as PrismaService;

      const queueMock = {
        scheduleBufferJob: jest.fn(),
        scheduleOutboundPartJob: jest.fn(),
      } as unknown as OrchestratorQueueService;

      const preSendMock = {
        validateBeforeSend: jest.fn().mockResolvedValue({ canSend: true, reason: 'VALID' }),
      } as unknown as PreSendValidatorService;

      const orchestrator = new OrchestratorService(
        prismaMock,
        bufferMock,
        preSendMock,
        splittingService,
        llmMock,
        whatsappMock,
        queueMock,
      );

      // Should RESOLVE without throwing, even though outboundJob.create failed!
      await expect(
        orchestrator.handleBufferJob(
          { dialogId: 'dialog-1', agentId: 'agent-1', bufferSeconds: 0 },
          { attemptsMade: 0, opts: { attempts: 3 } },
        ),
      ).resolves.not.toThrow();

      // Part 0 was sent to WhatsApp exactly once
      expect(whatsappMock.sendMessage).toHaveBeenCalledTimes(1);
      // Processing buffer was committed (NOT rolled back!)
      expect(bufferMock.commitProcessingBuffer).toHaveBeenCalledWith('dialog-1');
      expect(bufferMock.rollbackProcessingBuffer).not.toHaveBeenCalled();
    });
  });

  describe('TC-21: AbortSignal in LLM Provider & Concurrency Slot Lifecycle (Stage 4 Item 3)', () => {
    it('should pass AbortSignal to provider and abort on timeout, releasing concurrency slot only after finish', async () => {
      const configMock = {
        get: jest.fn((key: string, def?: any) => {
          if (key === 'LLM_PROVIDER') return 'mock';
          if (key === 'LLM_TIMEOUT_MS') return 50; // 50ms timeout
          if (key === 'MAX_CONCURRENT_LLM_PER_ORG') return 1;
          return def;
        }),
      } as unknown as ConfigService;

      let receivedSignal: AbortSignal | undefined;
      const mockProvider = {
        generateResponse: jest.fn().mockImplementation(async (messages, options, signal?: AbortSignal) => {
          receivedSignal = signal;
          // Simulate slow request that honors signal
          return new Promise<string>((resolve, reject) => {
            const timer = setTimeout(() => resolve('Too late'), 500);
            if (signal) {
              signal.addEventListener('abort', () => {
                clearTimeout(timer);
                reject(new Error('Provider aborted by signal'));
              }, { once: true });
            }
          });
        }),
      };

      const llmService = new LlmService(configMock, mockProvider as any, {} as any);

      // Call should timeout and reject
      await expect(
        llmService.generateReply('org-abort-test', [{ role: 'user', content: 'test' }]),
      ).rejects.toThrow();

      // Verify that provider received an AbortSignal that was aborted
      expect(receivedSignal).toBeDefined();
      expect(receivedSignal?.aborted).toBe(true);

      // Verify that after abort, concurrency slot was properly freed and a new call can succeed
      mockProvider.generateResponse.mockResolvedValueOnce('Success on 2nd call');
      const secondCall = await llmService.generateReply('org-abort-test', [{ role: 'user', content: 'test 2' }]);
      expect(secondCall).toBe('Success on 2nd call');
    });
  });

  describe('TC-22: Auto-Resume Job Without Incoming Message (Stage 4 Item 4)', () => {
    it('should schedule resume job on operator pause with autoResumeHours and cancel on manual unpause', async () => {
      const queueMock = {
        scheduleResumeJob: jest.fn().mockResolvedValue(undefined),
        cancelResumeJob: jest.fn().mockResolvedValue(undefined),
      } as unknown as OrchestratorQueueService;

      const prismaMock = {
        dialog: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'dialog-pause-1',
            organizationId: 'org-1',
            agentId: 'agent-1',
            clientPhone: '+7999',
            isPaused: false,
            agent: {
              pauseConfig: { autoResumeHours: 2 },
            },
          }),
          update: jest.fn().mockImplementation(({ data }) => ({ id: 'dialog-pause-1', ...data })),
        },
        message: {
          create: jest.fn().mockResolvedValue({ id: 'msg-op' }),
          update: jest.fn().mockResolvedValue({}),
        },
        outboundJob: {
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        functionCall: {
          create: jest.fn().mockResolvedValue({}),
        },
      } as unknown as PrismaService;

      const whatsappMock = {
        sendMessage: jest.fn().mockResolvedValue({ ok: true }),
      } as unknown as WhatsAppService;

      const dialogsService = new DialogsService(prismaMock, whatsappMock, queueMock);

      // 1. Operator sends message with pauseAi: true
      await dialogsService.sendOperatorMessage('dialog-pause-1', 'org-1', 'Оператор вмешался', true);

      // Verify resume job was scheduled for 2 hours (7200000 ms)
      expect(queueMock.scheduleResumeJob).toHaveBeenCalledWith(
        'dialog-pause-1',
        expect.any(Date),
        7200000,
      );

      // 2. Operator manually unpauses via setPauseStatus
      await dialogsService.setPauseStatus('dialog-pause-1', 'org-1', false);

      // Verify resume job was cancelled
      expect(queueMock.cancelResumeJob).toHaveBeenCalledWith('dialog-pause-1');
    });

    it('should unpause dialog if pausedAt matches, and skip if pausedAt changed', async () => {
      const initialPausedAt = new Date('2026-10-28T12:00:00Z');
      let currentDbPausedAt: Date | null = initialPausedAt;
      let currentDbIsPaused = true;

      const prismaMock = {
        dialog: {
          findUnique: jest.fn().mockImplementation(() => ({
            id: 'dialog-resume-test',
            isPaused: currentDbIsPaused,
            pausedAt: currentDbPausedAt,
          })),
          update: jest.fn().mockImplementation(({ data }) => {
            currentDbIsPaused = data.isPaused;
            currentDbPausedAt = data.pausedAt;
            return { id: 'dialog-resume-test', ...data };
          }),
        },
      } as unknown as PrismaService;

      const queueMock = {
        registerBufferHandler: jest.fn(),
        registerOutboundHandler: jest.fn(),
        registerResumeHandler: jest.fn(),
      } as unknown as OrchestratorQueueService;

      const orchestrator = new OrchestratorService(
        prismaMock,
        {} as any,
        {} as any,
        splittingService,
        {} as any,
        {} as any,
        queueMock,
      );

      // Case A: pausedAt changed (e.g. operator re-paused at 13:00)
      await orchestrator.handleResumeJob({
        dialogId: 'dialog-resume-test',
        pausedAt: '2026-10-28T11:00:00Z', // Mismatched!
      });

      // Dialog should still be paused
      expect(currentDbIsPaused).toBe(true);

      // Case B: pausedAt matches exactly
      await orchestrator.handleResumeJob({
        dialogId: 'dialog-resume-test',
        pausedAt: initialPausedAt.toISOString(), // Matches!
      });

      // Dialog should now be unpaused
      expect(currentDbIsPaused).toBe(false);
      expect(currentDbPausedAt).toBeNull();
    });
  });

  describe('TC-23: WhatsApp getStatus after mockScan (DB as Source of Truth)', () => {
    it('should return CONNECTED without qrCodeBase64 after mockScan and persist across provider restarts', async () => {
      let dbConn: any = {
        id: 'conn-tc23',
        organizationId: 'org-tc23',
        agentId: 'agent-tc23',
        providerType: 'MOCK',
        status: 'DISCONNECTED',
        phoneNumber: null,
        connectedAt: null,
      };

      const prismaMock = {
        agent: {
          findFirst: jest.fn().mockResolvedValue({ id: 'agent-tc23', organizationId: 'org-tc23' }),
        },
        whatsAppConnection: {
          findFirst: jest.fn().mockImplementation(() => Promise.resolve(dbConn)),
          create: jest.fn().mockImplementation(({ data }) => {
            dbConn = { id: 'conn-tc23', ...data };
            return Promise.resolve(dbConn);
          }),
          update: jest.fn().mockImplementation(({ data }) => {
            dbConn = { ...dbConn, ...data };
            return Promise.resolve(dbConn);
          }),
        },
      } as unknown as PrismaService;

      const configMock = {
        get: jest.fn((key: string, def?: any) => {
          if (key === 'WHATSAPP_PROVIDER') return 'mock';
          return def;
        }),
      } as unknown as ConfigService;

      const mockProvider = new MockWhatsAppProvider();
      const whatsappService = new WhatsAppService(
        prismaMock,
        mockProvider,
        {} as any,
        configMock,
      );

      // 1. Initial connect -> returns QR_READY + qrCodeBase64
      const connectResult = await whatsappService.connect('org-tc23', 'agent-tc23');
      expect(connectResult.status).toBe('QR_READY');
      expect(connectResult.qrCodeBase64).toBeDefined();

      // 2. Mock scan -> updates mockProvider in-memory and DB
      const scanResult = await whatsappService.mockScan('org-tc23', 'agent-tc23');
      expect(scanResult.status).toBe('CONNECTED');
      expect(scanResult.phoneNumber).toBe('+79991234567');

      // 3. getStatus after mockScan -> returns CONNECTED and NO qrCodeBase64
      const statusAfterScan = await whatsappService.getStatus('org-tc23', 'agent-tc23');
      expect(statusAfterScan.status).toBe('CONNECTED');
      expect(statusAfterScan.phoneNumber).toBe('+79991234567');
      expect((statusAfterScan as any).qrCodeBase64).toBeUndefined();

      // 4. Server restart simulation: fresh provider with empty memory
      const freshMockProvider = new MockWhatsAppProvider();
      const restartedWhatsappService = new WhatsAppService(
        prismaMock,
        freshMockProvider,
        {} as any,
        configMock,
      );

      // getStatus still returns CONNECTED from DB as source of truth
      const statusAfterRestart = await restartedWhatsappService.getStatus('org-tc23', 'agent-tc23');
      expect(statusAfterRestart.status).toBe('CONNECTED');
      expect(statusAfterRestart.phoneNumber).toBe('+79991234567');
      expect((statusAfterRestart as any).qrCodeBase64).toBeUndefined();
    });
  });

  describe('TC-24: WhatsApp getStatus without Connection Record', () => {
    it('should return DISCONNECTED and not create a connection record in DB', async () => {
      const createSpy = jest.fn();
      const prismaMock = {
        whatsAppConnection: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: createSpy,
        },
      } as unknown as PrismaService;

      const configMock = {
        get: jest.fn((key: string, def?: any) => {
          if (key === 'WHATSAPP_PROVIDER') return 'mock';
          return def;
        }),
      } as unknown as ConfigService;

      const mockProvider = new MockWhatsAppProvider();
      const whatsappService = new WhatsAppService(
        prismaMock,
        mockProvider,
        {} as any,
        configMock,
      );

      const status = await whatsappService.getStatus('org-tc24', 'agent-tc24');
      expect(status).toEqual({ status: 'DISCONNECTED' });
      expect(createSpy).not.toHaveBeenCalled();
    });
  });

  describe('TC-25: Dialog Client Name Preservation on Inbound', () => {
    it('should set default clientName on create, preserve existing clientName on second inbound without senderName, and update only when senderName is explicitly provided', async () => {
      let savedDialog: any = null;

      const prismaMock = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'agent-tc25',
            organizationId: 'org-tc25',
            isActive: true,
            bufferSeconds: 5,
          }),
        },
        dialog: {
          findUnique: jest.fn().mockImplementation(() => Promise.resolve(savedDialog)),
          upsert: jest.fn().mockImplementation(({ where, create, update }) => {
            if (!savedDialog) {
              savedDialog = {
                id: 'dialog-tc25',
                ...create,
              };
            } else {
              savedDialog = {
                ...savedDialog,
                ...update,
              };
            }
            return Promise.resolve(savedDialog);
          }),
          update: jest.fn().mockImplementation(({ data }) => {
            if (savedDialog) {
              savedDialog = { ...savedDialog, ...data };
            }
            return Promise.resolve(savedDialog);
          }),
        },
        outboundJob: {
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        functionCall: {
          create: jest.fn().mockResolvedValue({}),
        },
        message: {
          create: jest.fn().mockResolvedValue({ id: 'msg-tc25' }),
        },
        inboundDeduplication: {
          findUnique: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({}),
          update: jest.fn().mockResolvedValue({}),
        },
      } as unknown as PrismaService;

      const bufferMock = {
        appendFragment: jest.fn().mockResolvedValue(1),
      } as unknown as BufferService;

      const queueMock = {
        registerBufferHandler: jest.fn(),
        registerOutboundHandler: jest.fn(),
        registerResumeHandler: jest.fn(),
        scheduleBufferJob: jest.fn().mockResolvedValue(undefined),
      } as unknown as OrchestratorQueueService;

      const orchestrator = new OrchestratorService(
        prismaMock,
        bufferMock,
        {} as any,
        splittingService,
        {} as any,
        {} as any,
        queueMock,
      );

      // Inbound 1: First message from client with explicit name "Анна"
      await orchestrator.handleInboundMessage({
        agentId: 'agent-tc25',
        senderPhone: '+79998887766',
        senderName: 'Анна',
        text: 'Здравствуйте!',
        externalMessageId: 'msg-1',
      });
      expect(savedDialog.clientName).toBe('Анна');

      // Inbound 2: Second message without senderName (undefined)
      await orchestrator.handleInboundMessage({
        agentId: 'agent-tc25',
        senderPhone: '+79998887766',
        text: 'У меня вопрос по заказу',
        externalMessageId: 'msg-2',
      });
      // clientName MUST NOT be overwritten!
      expect(savedDialog.clientName).toBe('Анна');

      // Inbound 3: Third message with empty string senderName
      await orchestrator.handleInboundMessage({
        agentId: 'agent-tc25',
        senderPhone: '+79998887766',
        senderName: '   ',
        text: 'И еще один вопрос',
        externalMessageId: 'msg-3',
      });
      // clientName MUST still remain 'Анна'
      expect(savedDialog.clientName).toBe('Анна');

      // Inbound 4: Fourth message with explicit new senderName "Анна Смирнова"
      await orchestrator.handleInboundMessage({
        agentId: 'agent-tc25',
        senderPhone: '+79998887766',
        senderName: 'Анна Смирнова',
        text: 'Забыла представиться',
        externalMessageId: 'msg-4',
      });
      // clientName is explicitly updated
      expect(savedDialog.clientName).toBe('Анна Смирнова');

      // Inbound 5: New dialog without senderName gets default 'WhatsApp User'
      savedDialog = null; // reset for a new client
      await orchestrator.handleInboundMessage({
        agentId: 'agent-tc25',
        senderPhone: '+79990000000',
        text: 'Первое сообщение без имени',
        externalMessageId: 'msg-5',
      });
      expect(savedDialog.clientName).toBe('WhatsApp User');
    });
  });

  describe('TC-26: History Truncation (Stage 5 Item 1)', () => {
    it('should select only SENT messages, take latest maxMessages, and feed them to LLM in chronological order', async () => {
      // 50 SENT messages in DB
      const messagesDb: any[] = [];
      const baseTime = Date.now() - 100000;
      for (let i = 1; i <= 50; i++) {
        messagesDb.push({
          id: `msg-${i}`,
          dialogId: 'dialog-tc26',
          direction: i % 2 === 1 ? 'INBOUND' : 'OUTBOUND',
          senderType: i % 2 === 1 ? 'CLIENT' : 'AGENT',
          content: `Message ${i}`,
          status: 'SENT',
          createdAt: new Date(baseTime + i * 1000),
        });
      }
      // Add 2 FAILED messages and 2 PENDING messages that should be filtered out
      messagesDb.push({
        id: 'msg-failed',
        dialogId: 'dialog-tc26',
        direction: 'OUTBOUND',
        senderType: 'AGENT',
        content: 'Failed message',
        status: 'FAILED',
        createdAt: new Date(),
      });
      messagesDb.push({
        id: 'msg-pending',
        dialogId: 'dialog-tc26',
        direction: 'OUTBOUND',
        senderType: 'AGENT',
        content: 'Pending message',
        status: 'PENDING',
        createdAt: new Date(),
      });

      let findManyArgs: any = null;
      let llmReceivedMessages: any[] = [];

      const prismaMock = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'agent-tc26',
            organizationId: 'org-tc26',
            systemPrompt: 'System',
            contextConfig: { maxMessages: 30, maxAgeHours: 0 },
            splittingConfig: { enabled: false },
          }),
        },
        dialog: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'dialog-tc26',
            clientPhone: '+79991234567',
            clientName: 'Клиент 26',
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        message: {
          findMany: jest.fn().mockImplementation((args) => {
            findManyArgs = args;
            // Filter by status === 'SENT' and dialogId
            const filtered = messagesDb.filter(
              (m) => m.dialogId === args.where.dialogId && m.status === args.where.status,
            );
            // Sort desc as requested by findMany orderBy: { createdAt: 'desc' }
            filtered.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
            // Take requested take amount
            const taken = filtered.slice(0, args.take);
            return Promise.resolve(taken);
          }),
          create: jest.fn().mockResolvedValue({ id: 'msg-assist-26' }),
          update: jest.fn().mockResolvedValue({}),
        },
        outboundJob: {
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        functionCall: {
          create: jest.fn().mockResolvedValue({}),
        },
      } as unknown as PrismaService;

      const llmMock = {
        generateReply: jest.fn().mockImplementation((orgId, messages) => {
          llmReceivedMessages = messages;
          return Promise.resolve({ content: 'AI Reply', toolCalls: [] });
        }),
      } as unknown as LlmService;

      const bufferMock = {
        takeBufferForProcessing: jest.fn().mockResolvedValue([
          { messageId: 'm1', senderPhone: '+7999', text: 'Новый вопрос', timestamp: Date.now() },
        ]),
        commitProcessingBuffer: jest.fn().mockResolvedValue(undefined),
        rollbackProcessingBuffer: jest.fn(),
        acquireDialogLock: jest.fn().mockResolvedValue('token-tc26'),
        releaseDialogLock: jest.fn().mockResolvedValue(true),
        getBufferLength: jest.fn().mockResolvedValue(0),
        getLastFragmentTimestamp: jest.fn().mockResolvedValue(0),
      } as unknown as BufferService;

      const whatsappMock = {
        sendMessage: jest.fn().mockResolvedValue({ ok: true }),
      } as unknown as WhatsAppService;

      const preSendMock = {
        validateBeforeSend: jest.fn().mockResolvedValue({ canSend: true, reason: 'VALID' }),
      } as unknown as PreSendValidatorService;

      const orchestrator = new OrchestratorService(
        prismaMock,
        bufferMock,
        preSendMock,
        splittingService,
        llmMock,
        whatsappMock,
        {} as any,
      );

      await orchestrator.handleBufferJob(
        { dialogId: 'dialog-tc26', agentId: 'agent-tc26', bufferSeconds: 0 },
        { attemptsMade: 0, opts: { attempts: 3 } },
      );

      // Verify query params: only SENT messages, take 30, desc order
      expect(findManyArgs.where.status).toBe('SENT');
      expect(findManyArgs.take).toBe(30);
      expect(findManyArgs.orderBy).toEqual({ createdAt: 'desc' });

      // In LLM, first message is system prompt, followed by 30 messages in chronological order (Message 21 to Message 50)
      expect(llmReceivedMessages.length).toBe(31);
      expect(llmReceivedMessages[0].role).toBe('system');
      expect(llmReceivedMessages[1].content).toBe('Message 21');
      expect(llmReceivedMessages[30].content).toBe('Message 50');
    });
  });

  describe('TC-27: Interruption of Outbound Parts on Client Inbound (Stage 5 Item 2)', () => {
    it('should cancel all PENDING OutboundJobs when client sends an inbound message before buffering', async () => {
      const cancelSpy = jest.fn().mockResolvedValue({ count: 2 });
      const prismaMock = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'agent-tc27',
            organizationId: 'org-tc27',
            isActive: true,
            bufferSeconds: 5,
          }),
        },
        dialog: {
          findUnique: jest.fn().mockResolvedValue(null),
          upsert: jest.fn().mockResolvedValue({
            id: 'dialog-tc27',
            organizationId: 'org-tc27',
            agentId: 'agent-tc27',
            isBanned: false,
            isPaused: false,
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        outboundJob: {
          updateMany: cancelSpy,
        },
        message: {
          create: jest.fn().mockResolvedValue({ id: 'msg-tc27' }),
        },
        inboundDeduplication: {
          findUnique: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({}),
          update: jest.fn().mockResolvedValue({}),
        },
      } as unknown as PrismaService;

      const bufferMock = {
        appendFragment: jest.fn().mockResolvedValue(1),
      } as unknown as BufferService;

      const queueMock = {
        registerBufferHandler: jest.fn(),
        registerOutboundHandler: jest.fn(),
        registerResumeHandler: jest.fn(),
        scheduleBufferJob: jest.fn().mockResolvedValue(undefined),
      } as unknown as OrchestratorQueueService;

      const orchestrator = new OrchestratorService(
        prismaMock,
        bufferMock,
        {} as any,
        splittingService,
        {} as any,
        {} as any,
        queueMock,
      );

      await orchestrator.handleInboundMessage({
        agentId: 'agent-tc27',
        senderPhone: '+79991234567',
        text: 'Перебиваю бота',
        externalMessageId: 'm-interrupt-1',
      });

      expect(cancelSpy).toHaveBeenCalledWith({
        where: {
          dialogId: 'dialog-tc27',
          status: 'PENDING',
        },
        data: {
          status: 'CANCELLED',
        },
      });
    });
  });

  describe('TC-28: System Prompt Variable Interpolation (Stage 5 Item 3)', () => {
    it('should substitute {{client_name}}, {{client_phone}}, {{current_date}}, {{current_time}} in timezone and keep unknown {{...}}', () => {
      const orchestrator = new OrchestratorService({} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
      const template = 'Здравствуйте, {{client_name}}! Ваш номер {{client_phone}}. Сегодня {{current_date}} в {{current_time}}. Ссылка: {{unknown_link}}.';
      const rendered = orchestrator.renderPromptVariables(
        template,
        'Иван',
        '+79998887766',
        'Europe/Moscow',
      );

      expect(rendered).toContain('Здравствуйте, Иван!');
      expect(rendered).toContain('Ваш номер +79998887766');
      expect(rendered).toMatch(/Сегодня \d{2}\.\d{2}\.\d{4} в \d{2}:\d{2}\./);
      expect(rendered).toContain('Ссылка: {{unknown_link}}.');
    });
  });

  describe('TC-29: Operator Pause: ignoreFirstMessage & exemptionPhrases (Stage 5 Item 4)', () => {
    it('should NOT pause on first message if ignoreFirstMessage is true', async () => {
      let isPausedInDb = false;
      const prismaMock = {
        dialog: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'dialog-p1',
            organizationId: 'org-1',
            agentId: 'agent-1',
            clientPhone: '+7999',
            isPaused: false,
            lastOperatorMessageAt: null, // First message!
            agent: {
              pauseConfig: { userIntervention: true, ignoreFirstMessage: true, exemptionPhrases: [] },
            },
          }),
          update: jest.fn().mockImplementation(({ data }) => {
            isPausedInDb = data.isPaused;
            return Promise.resolve({ id: 'dialog-p1', ...data });
          }),
        },
        message: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({ id: 'm-1' }),
          update: jest.fn().mockResolvedValue({}),
        },
      } as unknown as PrismaService;

      const whatsappMock = { sendMessage: jest.fn().mockResolvedValue({ ok: true }) } as unknown as WhatsAppService;
      const dialogsService = new DialogsService(prismaMock, whatsappMock, {} as any);

      await dialogsService.sendOperatorMessage('dialog-p1', 'org-1', 'Привет, я оператор');
      expect(isPausedInDb).toBe(false);
    });

    it('should NOT pause if operator text contains an exemption phrase (case-insensitive)', async () => {
      let isPausedInDb = false;
      const prismaMock = {
        dialog: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'dialog-p2',
            organizationId: 'org-1',
            agentId: 'agent-1',
            clientPhone: '+7999',
            isPaused: false,
            lastOperatorMessageAt: new Date(), // Not first message
            agent: {
              pauseConfig: { userIntervention: true, ignoreFirstMessage: false, exemptionPhrases: ['skip pause', 'служебное сообщение'] },
            },
          }),
          update: jest.fn().mockImplementation(({ data }) => {
            isPausedInDb = data.isPaused;
            return Promise.resolve({ id: 'dialog-p2', ...data });
          }),
        },
        message: {
          create: jest.fn().mockResolvedValue({ id: 'm-2' }),
          update: jest.fn().mockResolvedValue({}),
        },
      } as unknown as PrismaService;

      const whatsappMock = { sendMessage: jest.fn().mockResolvedValue({ ok: true }) } as unknown as WhatsAppService;
      const dialogsService = new DialogsService(prismaMock, whatsappMock, {} as any);

      await dialogsService.sendOperatorMessage('dialog-p2', 'org-1', 'Это СЛУЖЕБНОЕ СООБЩЕНИЕ для клиента');
      expect(isPausedInDb).toBe(false);
    });

    it('should pause ALWAYS when pauseAi is explicitly true, bypassing ignoreFirstMessage and exemptionPhrases', async () => {
      let isPausedInDb = false;
      const prismaMock = {
        dialog: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'dialog-p3',
            organizationId: 'org-1',
            agentId: 'agent-1',
            clientPhone: '+7999',
            isPaused: false,
            lastOperatorMessageAt: null, // First message!
            agent: {
              pauseConfig: { userIntervention: true, ignoreFirstMessage: true, exemptionPhrases: ['служебное'] },
            },
          }),
          update: jest.fn().mockImplementation(({ data }) => {
            isPausedInDb = data.isPaused;
            return Promise.resolve({ id: 'dialog-p3', ...data });
          }),
        },
        message: {
          create: jest.fn().mockResolvedValue({ id: 'm-3' }),
          update: jest.fn().mockResolvedValue({}),
        },
        outboundJob: {
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        functionCall: {
          create: jest.fn().mockResolvedValue({}),
        },
      } as unknown as PrismaService;

      const whatsappMock = { sendMessage: jest.fn().mockResolvedValue({ ok: true }) } as unknown as WhatsAppService;
      const dialogsService = new DialogsService(prismaMock, whatsappMock, {} as any);

      // Sending message on first message containing exemption phrase, but with explicit pauseAi: true
      await dialogsService.sendOperatorMessage('dialog-p3', 'org-1', 'Это служебное сообщение', true);
      expect(isPausedInDb).toBe(true);
    });

    it('should NOT pause when pauseAi is explicitly false, even if userIntervention is true', async () => {
      let isPausedInDb = false;
      const prismaMock = {
        dialog: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'dialog-p4',
            organizationId: 'org-1',
            agentId: 'agent-1',
            clientPhone: '+7999',
            isPaused: false,
            lastOperatorMessageAt: new Date(),
            agent: {
              pauseConfig: { userIntervention: true, ignoreFirstMessage: false, exemptionPhrases: [] },
            },
          }),
          update: jest.fn().mockImplementation(({ data }) => {
            isPausedInDb = data.isPaused;
            return Promise.resolve({ id: 'dialog-p4', ...data });
          }),
        },
        message: {
          create: jest.fn().mockResolvedValue({ id: 'm-4' }),
          update: jest.fn().mockResolvedValue({}),
        },
      } as unknown as PrismaService;

      const whatsappMock = { sendMessage: jest.fn().mockResolvedValue({ ok: true }) } as unknown as WhatsAppService;
      const dialogsService = new DialogsService(prismaMock, whatsappMock, {} as any);

      await dialogsService.sendOperatorMessage('dialog-p4', 'org-1', 'Обычное сообщение оператора', false);
      expect(isPausedInDb).toBe(false);
    });
  });

  describe('TC-30: Keyword Phrases: stopPhrases (Client) & resumePhrases (Operator) (Stage 5 Item 5)', () => {
    it('should pause dialog with STOP_PHRASE and not reply when client message contains stopPhrase', async () => {
      let updatedDialogData: any = null;
      const prismaMock = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'agent-tc30',
            organizationId: 'org-tc30',
            isActive: true,
            bufferSeconds: 5,
            keywordConfig: { stopPhrases: ['стоп', 'хватит'], resumePhrases: ['продолжаем'] },
          }),
        },
        dialog: {
          findUnique: jest.fn().mockResolvedValue(null),
          upsert: jest.fn().mockResolvedValue({
            id: 'dialog-tc30',
            organizationId: 'org-tc30',
            agentId: 'agent-tc30',
            isBanned: false,
            isPaused: false,
          }),
          update: jest.fn().mockImplementation(({ data }) => {
            updatedDialogData = data;
            return Promise.resolve({ id: 'dialog-tc30', ...data });
          }),
        },
        message: {
          create: jest.fn().mockResolvedValue({ id: 'msg-tc30' }),
        },
        outboundJob: {
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        functionCall: {
          create: jest.fn().mockResolvedValue({}),
        },
        inboundDeduplication: {
          findUnique: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({}),
          update: jest.fn().mockResolvedValue({}),
        },
      } as unknown as PrismaService;

      const bufferMock = {
        appendFragment: jest.fn(),
      } as unknown as BufferService;

      const orchestrator = new OrchestratorService(
        prismaMock,
        bufferMock,
        {} as any,
        splittingService,
        {} as any,
        {} as any,
        {} as any,
      );

      const res = await orchestrator.handleInboundMessage({
        agentId: 'agent-tc30',
        senderPhone: '+79991234567',
        text: 'Пожалуйста, СТОП, больше не пишите мне!',
        externalMessageId: 'm-stop-1',
      });

      expect(res.status).toBe('DIALOG_PAUSED');
      expect(updatedDialogData.isPaused).toBe(true);
      expect(updatedDialogData.pauseReason).toBe('STOP_PHRASE');
      // Buffer was NOT appended
      expect(bufferMock.appendFragment).not.toHaveBeenCalled();
    });

    it('should unpause dialog when operator sends message containing resumePhrase', async () => {
      let updatedDialogData: any = null;
      const queueMock = {
        cancelResumeJob: jest.fn().mockResolvedValue(undefined),
      } as unknown as OrchestratorQueueService;

      const prismaMock = {
        dialog: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'dialog-tc30b',
            organizationId: 'org-tc30',
            agentId: 'agent-tc30',
            clientPhone: '+7999',
            isPaused: true,
            pausedAt: new Date(),
            pauseReason: 'STOP_PHRASE',
            agent: {
              pauseConfig: { userIntervention: true },
              keywordConfig: { stopPhrases: ['стоп'], resumePhrases: ['возобновить', 'продолжаем'] },
            },
          }),
          update: jest.fn().mockImplementation(({ data }) => {
            updatedDialogData = data;
            return Promise.resolve({ id: 'dialog-tc30b', ...data });
          }),
        },
        message: {
          create: jest.fn().mockResolvedValue({ id: 'm-op' }),
          update: jest.fn().mockResolvedValue({}),
        },
      } as unknown as PrismaService;

      const whatsappMock = { sendMessage: jest.fn().mockResolvedValue({ ok: true }) } as unknown as WhatsAppService;
      const dialogsService = new DialogsService(prismaMock, whatsappMock, queueMock);

      await dialogsService.sendOperatorMessage('dialog-tc30b', 'org-tc30', 'Мы разобрались, продолжаем диалог');

      expect(updatedDialogData.isPaused).toBe(false);
      expect(updatedDialogData.pausedAt).toBeNull();
      expect(updatedDialogData.pauseReason).toBeNull();
      expect(queueMock.cancelResumeJob).toHaveBeenCalledWith('dialog-tc30b');
    });
  });

  describe('TC-31: Dialog Ban & Inbound Blocking (Stage 5 Item 6)', () => {
    it('should reject inbound message without saving to Message or updating Dialog if dialog is banned', async () => {
      const messageCreateSpy = jest.fn();
      const upsertSpy = jest.fn();
      const prismaMock = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'agent-tc31',
            organizationId: 'org-tc31',
            isActive: true,
          }),
        },
        dialog: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'dialog-tc31',
            isBanned: true, // Dialog is banned!
          }),
          upsert: upsertSpy,
        },
        message: {
          create: messageCreateSpy,
        },
        outboundJob: {
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        functionCall: {
          create: jest.fn().mockResolvedValue({}),
        },
        inboundDeduplication: {
          findUnique: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({}),
          update: jest.fn().mockResolvedValue({}),
        },
      } as unknown as PrismaService;

      const orchestrator = new OrchestratorService(prismaMock, {} as any, {} as any, splittingService, {} as any, {} as any, {} as any);

      const res = await orchestrator.handleInboundMessage({
        agentId: 'agent-tc31',
        senderPhone: '+79991234567',
        text: 'Привет от забаненного',
        externalMessageId: 'm-ban-1',
      });

      expect(res.status).toBe('DIALOG_BANNED');
      expect(upsertSpy).not.toHaveBeenCalled();
      expect(messageCreateSpy).not.toHaveBeenCalled();
      expect(prismaMock.inboundDeduplication.update).toHaveBeenCalled();
    });

    it('should reject operator message with 409 Conflict when dialog is banned', async () => {
      const prismaMock = {
        dialog: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'dialog-ban-op',
            organizationId: 'org-1',
            agentId: 'agent-1',
            clientPhone: '+7999',
            isBanned: true,
          }),
        },
        message: {
          create: jest.fn(),
        },
      } as unknown as PrismaService;

      const whatsappMock = { sendMessage: jest.fn() } as unknown as WhatsAppService;
      const dialogsService = new DialogsService(prismaMock, whatsappMock, {} as any);

      await expect(
        dialogsService.sendOperatorMessage('dialog-ban-op', 'org-1', 'Сообщение забаненному'),
      ).rejects.toThrow('Клиент заблокирован');
      expect(prismaMock.message.create).not.toHaveBeenCalled();
      expect(whatsappMock.sendMessage).not.toHaveBeenCalled();
    });

    it('should set isBanned and cancel all PENDING OutboundJobs in setBanStatus', async () => {
      const cancelSpy = jest.fn().mockResolvedValue({ count: 3 });
      let savedBan = false;

      const prismaMock = {
        dialog: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'dialog-ban-test',
            organizationId: 'org-1',
          }),
          update: jest.fn().mockImplementation(({ data }) => {
            savedBan = data.isBanned;
            return Promise.resolve({ id: 'dialog-ban-test', ...data });
          }),
        },
        outboundJob: {
          updateMany: cancelSpy,
        },
      } as unknown as PrismaService;

      const dialogsService = new DialogsService(prismaMock, {} as any, {} as any);
      await dialogsService.setBanStatus('dialog-ban-test', 'org-1', true);

      expect(savedBan).toBe(true);
      expect(cancelSpy).toHaveBeenCalledWith({
        where: { dialogId: 'dialog-ban-test', status: 'PENDING' },
        data: { status: 'CANCELLED' },
      });
    });
  });

  describe('TC-32: Sentence Splitting & Delay Modes (Stage 5 Item 7)', () => {
    it('should split on . ! ? … followed by space and uppercase letter without breaking on abbreviations like т.е.', () => {
      const text = 'Первое предложение. Второе предложение! Третье? И еще т.е. четвертое… Пятое.';
      const parts = splittingService.splitResponse(text, {
        enabled: true,
        delimiter: 'sentence',
      });

      expect(parts.length).toBe(5);
      expect(parts[0].content).toBe('Первое предложение.');
      expect(parts[1].content).toBe('Второе предложение!');
      expect(parts[2].content).toBe('Третье?');
      expect(parts[3].content).toBe('И еще т.е. четвертое…');
      expect(parts[4].content).toBe('Пятое.');
    });

    it('should compute delays in random mode uniformly between randomMinSeconds and randomMaxSeconds', () => {
      const text = 'Часть 1.\n\nЧасть 2.\n\nЧасть 3.';
      const parts = splittingService.splitResponse(text, {
        enabled: true,
        delimiter: 'double_newline',
        delayMode: 'random',
        randomMinSeconds: 3,
        randomMaxSeconds: 7,
      });

      expect(parts.length).toBe(3);
      expect(parts[0].delayMs).toBe(0);
      expect(parts[1].delayMs).toBeGreaterThanOrEqual(3000);
      expect(parts[1].delayMs).toBeLessThanOrEqual(7000);
      expect(parts[2].delayMs).toBeGreaterThanOrEqual(parts[1].delayMs + 3000);
    });
  });

  describe('TC-33: Refresh Token Lifecycle, Reuse Detection & Logout (Stage 5 Item 8)', () => {
    it('should rotate refresh token, reject reused old tokens, and revoke chain on reuse detection', async () => {
      const dbTokens: any[] = [];
      const prismaMock = {
        refreshToken: {
          create: jest.fn().mockImplementation(({ data }) => {
            const row = { id: `rf-${dbTokens.length + 1}`, ...data, revokedAt: null, replacedById: null };
            dbTokens.push(row);
            return Promise.resolve(row);
          }),
          findUnique: jest.fn().mockImplementation(({ where }) => {
            const found = dbTokens.find((r) =>
              where.tokenHash ? r.tokenHash === where.tokenHash : r.id === where.id,
            );
            if (!found) return Promise.resolve(null);
            return Promise.resolve({
              ...found,
              user: {
                id: found.userId,
                email: 'test@example.com',
                memberships: [{ organizationId: 'org-1', role: 'OWNER' }],
              },
            });
          }),
          update: jest.fn().mockImplementation(({ where, data }) => {
            const found = dbTokens.find((r) => r.id === where.id);
            if (found) Object.assign(found, data);
            return Promise.resolve(found);
          }),
          updateMany: jest.fn().mockImplementation(({ where, data }) => {
            let count = 0;
            for (const r of dbTokens) {
              const idMatches = where.id ? r.id === where.id : true;
              const userMatches = where.userId ? r.userId === where.userId : true;
              const hashMatches = where.tokenHash ? r.tokenHash === where.tokenHash : true;
              const revokedMatches =
                'revokedAt' in where
                  ? where.revokedAt === null
                    ? r.revokedAt === null
                    : r.revokedAt !== null
                  : true;
              if (idMatches && userMatches && hashMatches && revokedMatches) {
                Object.assign(r, data);
                count++;
              }
            }
            return Promise.resolve({ count });
          }),
        },
      } as unknown as PrismaService;

      const jwtMock = {
        sign: jest.fn().mockReturnValue('mock-jwt-token'),
      } as unknown as JwtService;

      const authService = new AuthService(prismaMock, jwtMock);

      // Helper mock res
      let cookieToken = '';
      const resMock = {
        cookie: jest.fn((name, val) => { cookieToken = val; }),
        clearCookie: jest.fn(() => { cookieToken = ''; }),
      } as any;

      // 1. Issue token via private createRefreshToken / register
      const rawToken1 = await (authService as any).createRefreshToken('user-1');
      resMock.cookie('refresh_token', rawToken1);

      // 2. Tab 1 refresh with valid token -> success, returns new accessToken and rotates to rawToken2
      const refreshResult1 = await authService.refresh(rawToken1, resMock);
      expect(refreshResult1.accessToken).toBe('mock-jwt-token');
      const rawToken2 = cookieToken;
      expect(rawToken2).not.toBe(rawToken1);

      // Old token 1 is now revoked in DB with replacedById pointing to token 2
      const token1Record = dbTokens.find((r) => r.id === 'rf-1');
      expect(token1Record.revokedAt).not.toBeNull();
      expect(token1Record.replacedById).toBe('rf-2');

      // 3. Tab Race Grace Window (< 30s): Tab 2 sends rawToken1 within 30 seconds
      // Both tabs succeed (200), chain intact, cookie not overwritten
      const refreshResult2 = await authService.refresh(rawToken1, resMock);
      expect(refreshResult2.accessToken).toBe('mock-jwt-token');
      expect(cookieToken).toBe(rawToken2); // cookie remains rawToken2
      const token2Record = dbTokens.find((r) => r.id === 'rf-2');
      expect(token2Record.revokedAt).toBeNull(); // Successor is still active!

      // 4. Attack / Stale Replay: client tries to use rawToken1 after 31s
      token1Record.revokedAt = new Date(Date.now() - 31000); // 31 seconds ago
      await expect(authService.refresh(rawToken1, resMock)).rejects.toThrow('reuse detected');

      // Reuse detection triggers: revokes entire chain
      for (const t of dbTokens) {
        expect(t.revokedAt).not.toBeNull();
      }

      // 5. Subsequent attempt to use rawToken2 fails because chain was revoked
      await expect(authService.refresh(rawToken2, resMock)).rejects.toThrow('reuse detected');

      // 6. Logout revokes token
      const rawToken3 = await (authService as any).createRefreshToken('user-1');
      await authService.logout(rawToken3, resMock);
      const token3Record = dbTokens[dbTokens.length - 1];
      expect(token3Record.revokedAt).not.toBeNull();
    });
  });

  describe('TC-34: DTO Validation & Nested Agent Config Defaults (Stage 5 Item 9)', () => {
    it('should reject invalid values in contextConfig, splittingConfig, pauseConfig and keywordConfig', async () => {
      const dto = plainToInstance(CreateAgentDto, {
        name: 'Test Agent',
        systemPrompt: 'Prompt',
        contextConfig: { maxMessages: 150 }, // Max is 100!
        splittingConfig: { delimiter: 'unsupported_delimiter' },
        pauseConfig: { exemptionPhrases: ['a'.repeat(101)] }, // Max length is 100!
      });

      const errors = await validate(dto);
      expect(errors.length).toBeGreaterThanOrEqual(1);

      const validDto = plainToInstance(CreateAgentDto, {
        name: 'Valid Agent',
        systemPrompt: 'Prompt',
        contextConfig: { maxMessages: 50, maxAgeHours: 24 },
        splittingConfig: { enabled: true, delimiter: 'sentence', delayMode: 'random', randomMinSeconds: 2, randomMaxSeconds: 5 },
        pauseConfig: { userIntervention: true, autoResumeHours: 2, ignoreFirstMessage: true, exemptionPhrases: ['skip'] },
        keywordConfig: { stopPhrases: ['стоп'], resumePhrases: ['старт'] },
        timezone: 'Europe/Moscow',
      });

      const validErrors = await validate(validDto);
      expect(validErrors.length).toBe(0);
    });
  });

  describe('TC-35: Stage 6 - Tool Calling: AI Cycle (Tool -> Result -> Text Reply)', () => {
    it('should execute tool, pass result back to LLM, and send final assistant reply with cumulative tokens', async () => {
      const activeFunction = {
        id: 'fn-check-order',
        agentId: 'agent-tc35',
        name: 'check_order',
        description: 'Проверка статуса заказа',
        parameters: [{ name: 'order_id', type: 'string', description: 'ID заказа', required: true }],
        responseMode: 'ai',
        isActive: true,
        afterAction: 'continue',
        saveToVariables: false,
        webhook: null,
      };

      const functionCallCreates: any[] = [];
      const messagesCreated: any[] = [];
      const whatsappSent: any[] = [];

      const prismaMock = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'agent-tc35',
            organizationId: 'org-tc35',
            systemPrompt: 'Вы бот магазина',
            model: 'gpt-4o-mini',
            temperature: 0.7,
            toolCallsLimit: 10,
          }),
        },
        dialog: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'dialog-tc35',
            clientPhone: '+79990000001',
            clientName: 'Клиент 1',
            variables: {},
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        message: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'm1', senderType: 'CLIENT', content: 'Где мой заказ ORD-999?', createdAt: new Date() },
          ]),
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockImplementation(({ data }) => {
            const row = { id: `msg-${Date.now()}`, ...data };
            messagesCreated.push(row);
            return Promise.resolve(row);
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([activeFunction]),
        },
        functionCall: {
          create: jest.fn().mockImplementation(({ data }) => {
            functionCallCreates.push(data);
            return Promise.resolve({ id: `fc-${Date.now()}`, ...data });
          }),
        },
      } as unknown as PrismaService;

      let callCount = 0;
      let lastMessagesToLlm: any[] = [];
      const llmMock = {
        generateReply: jest.fn().mockImplementation((orgId, messages, options) => {
          callCount++;
          lastMessagesToLlm = messages;
          if (callCount === 1) {
            // First iteration: model calls tool
            return Promise.resolve({
              content: null,
              toolCalls: [
                {
                  id: 'call_ord_1',
                  name: 'check_order',
                  arguments: JSON.stringify({ order_id: 'ORD-999' }),
                },
              ],
              usage: { promptTokens: 12, completionTokens: 6 },
            });
          }
          // Second iteration: model sees tool result and answers user
          return Promise.resolve({
            content: 'Заказ ORD-999 находится в пути.',
            toolCalls: [],
            usage: { promptTokens: 20, completionTokens: 10 },
          });
        }),
      } as unknown as LlmService;

      const bufferMock = {
        takeBufferForProcessing: jest.fn().mockResolvedValue([
          { messageId: 'm1', senderPhone: '+79990000001', text: 'Где мой заказ ORD-999?', timestamp: Date.now() },
        ]),
        commitProcessingBuffer: jest.fn().mockResolvedValue(undefined),
        acquireDialogLock: jest.fn().mockResolvedValue('lock-tc35'),
        releaseDialogLock: jest.fn().mockResolvedValue(true),
        getBufferLength: jest.fn().mockResolvedValue(0),
        getLastFragmentTimestamp: jest.fn().mockResolvedValue(0),
      } as unknown as BufferService;

      const whatsappMock = {
        sendMessage: jest.fn().mockImplementation((agentId, phone, text) => {
          whatsappSent.push({ agentId, phone, text });
          return Promise.resolve({ ok: true });
        }),
      } as unknown as WhatsAppService;

      const preSendMock = {
        validateBeforeSend: jest.fn().mockResolvedValue({ canSend: true, reason: 'VALID' }),
      } as unknown as PreSendValidatorService;

      const queueMock = {
        scheduleResumeJob: jest.fn(),
        scheduleOutboundPartJob: jest.fn(),
      } as unknown as OrchestratorQueueService;

      const orchestrator = new OrchestratorService(
        prismaMock,
        bufferMock,
        preSendMock,
        splittingService,
        llmMock,
        whatsappMock,
        queueMock,
      );

      await orchestrator.handleBufferJob(
        { dialogId: 'dialog-tc35', agentId: 'agent-tc35', bufferSeconds: 0 },
        { attemptsMade: 0, opts: { attempts: 3 } },
      );

      // Verify function call execution
      expect(functionCallCreates.length).toBe(1);
      expect(functionCallCreates[0].name).toBe('check_order');
      expect(functionCallCreates[0].status).toBe('OK');
      expect(functionCallCreates[0].arguments).toEqual({ order_id: 'ORD-999' });
      expect(functionCallCreates[0].durationMs).toBeGreaterThanOrEqual(0);

      // Verify LLM calls
      expect(llmMock.generateReply).toHaveBeenCalledTimes(2);
      const toolMsg = lastMessagesToLlm.find((m) => m.role === 'tool');
      expect(toolMsg).toBeDefined();
      expect(toolMsg.content).toContain('ORD-999');

      // Verify WhatsApp delivery & tokens cumulative summation
      expect(whatsappSent.length).toBe(1);
      expect(whatsappSent[0].text).toBe('Заказ ORD-999 находится в пути.');

      const outboundMsg = messagesCreated.find((m) => m.direction === 'OUTBOUND');
      expect(outboundMsg).toBeDefined();
      expect(outboundMsg.tokensUsed).toBe(48); // (12 + 6) + (20 + 10)
    });
  });

  describe('TC-36: Stage 6 - Tool Calling: Template Mode with Substitution', () => {
    it('should substitute {{param}} in templateText, send to client, and exit loop without 2nd LLM call', async () => {
      const templateFunction = {
        id: 'fn-template',
        agentId: 'agent-tc36',
        name: 'save_lead',
        description: 'Сохранение лида',
        parameters: [
          { name: 'name', type: 'string', required: true },
          { name: 'phone', type: 'string', required: true },
        ],
        responseMode: 'template',
        templateText: 'Спасибо, {{name}}! Мы перезвоним на {{phone}}. Заявка #{{unknown_code}}.',
        isActive: true,
        afterAction: 'continue',
        saveToVariables: false,
        webhook: null,
      };

      const whatsappSent: any[] = [];
      const prismaMock = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'agent-tc36',
            organizationId: 'org-tc36',
            systemPrompt: 'Prompt',
            toolCallsLimit: 5,
          }),
        },
        dialog: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'dialog-tc36',
            clientPhone: '+79991234567',
            clientName: 'Клиент',
            variables: {},
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        message: {
          findMany: jest.fn().mockResolvedValue([]),
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({ id: 'msg-out-36' }),
          update: jest.fn().mockResolvedValue({}),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([templateFunction]),
        },
        functionCall: {
          create: jest.fn().mockResolvedValue({}),
        },
      } as unknown as PrismaService;

      const llmMock = {
        generateReply: jest.fn().mockResolvedValue({
          content: null,
          toolCalls: [
            {
              id: 'call-lead-1',
              name: 'save_lead',
              arguments: JSON.stringify({ name: 'Иван', phone: '+79001112233' }),
            },
          ],
        }),
      } as unknown as LlmService;

      const bufferMock = {
        takeBufferForProcessing: jest.fn().mockResolvedValue([
          { messageId: 'm1', senderPhone: '+79991234567', text: 'Запишите меня: Иван, +79001112233', timestamp: Date.now() },
        ]),
        commitProcessingBuffer: jest.fn().mockResolvedValue(undefined),
        acquireDialogLock: jest.fn().mockResolvedValue('lock-tc36'),
        releaseDialogLock: jest.fn().mockResolvedValue(true),
        getBufferLength: jest.fn().mockResolvedValue(0),
        getLastFragmentTimestamp: jest.fn().mockResolvedValue(0),
      } as unknown as BufferService;

      const whatsappMock = {
        sendMessage: jest.fn().mockImplementation((agentId, phone, text) => {
          whatsappSent.push({ agentId, phone, text });
          return Promise.resolve({ ok: true });
        }),
      } as unknown as WhatsAppService;

      const preSendMock = {
        validateBeforeSend: jest.fn().mockResolvedValue({ canSend: true, reason: 'VALID' }),
      } as unknown as PreSendValidatorService;

      const orchestrator = new OrchestratorService(
        prismaMock,
        bufferMock,
        preSendMock,
        splittingService,
        llmMock,
        whatsappMock,
        {} as any,
      );

      await orchestrator.handleBufferJob(
        { dialogId: 'dialog-tc36', agentId: 'agent-tc36', bufferSeconds: 0 },
        { attemptsMade: 0, opts: { attempts: 3 } },
      );

      // LLM only called once!
      expect(llmMock.generateReply).toHaveBeenCalledTimes(1);

      // Template text substituted, unknown {{unknown_code}} kept as-is
      expect(whatsappSent.length).toBe(1);
      expect(whatsappSent[0].text).toBe('Спасибо, Иван! Мы перезвоним на +79001112233. Заявка #{{unknown_code}}.');
    });
  });

  describe('TC-37: Stage 6 - Tool Calling: Silent Mode Without Sending', () => {
    it('should execute function and terminate loop without dispatching messages to client', async () => {
      const silentFunction = {
        id: 'fn-silent',
        agentId: 'agent-tc37',
        name: 'log_analytics',
        description: 'Логирование',
        parameters: [{ name: 'event', type: 'string', required: true }],
        responseMode: 'silent',
        isActive: true,
        afterAction: 'continue',
        saveToVariables: false,
        webhook: null,
      };

      const functionCallCreates: any[] = [];
      const whatsappMock = {
        sendMessage: jest.fn(),
      } as unknown as WhatsAppService;

      const prismaMock = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'agent-tc37',
            organizationId: 'org-tc37',
            systemPrompt: 'Prompt',
            toolCallsLimit: 5,
          }),
        },
        dialog: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'dialog-tc37',
            clientPhone: '+79991234567',
            clientName: 'Клиент',
            variables: {},
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        message: {
          findMany: jest.fn().mockResolvedValue([]),
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn(),
          update: jest.fn().mockResolvedValue({}),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([silentFunction]),
        },
        functionCall: {
          create: jest.fn().mockImplementation(({ data }) => {
            functionCallCreates.push(data);
            return Promise.resolve(data);
          }),
        },
      } as unknown as PrismaService;

      const llmMock = {
        generateReply: jest.fn().mockResolvedValue({
          content: null,
          toolCalls: [
            {
              id: 'call-silent-1',
              name: 'log_analytics',
              arguments: JSON.stringify({ event: 'button_clicked' }),
            },
          ],
        }),
      } as unknown as LlmService;

      const bufferMock = {
        takeBufferForProcessing: jest.fn().mockResolvedValue([
          { messageId: 'm1', senderPhone: '+79991234567', text: 'Клик', timestamp: Date.now() },
        ]),
        commitProcessingBuffer: jest.fn().mockResolvedValue(undefined),
        acquireDialogLock: jest.fn().mockResolvedValue('lock-tc37'),
        releaseDialogLock: jest.fn().mockResolvedValue(true),
        getBufferLength: jest.fn().mockResolvedValue(0),
        getLastFragmentTimestamp: jest.fn().mockResolvedValue(0),
      } as unknown as BufferService;

      const preSendMock = {
        validateBeforeSend: jest.fn().mockResolvedValue({ canSend: true, reason: 'VALID' }),
      } as unknown as PreSendValidatorService;

      const orchestrator = new OrchestratorService(
        prismaMock,
        bufferMock,
        preSendMock,
        splittingService,
        llmMock,
        whatsappMock,
        {} as any,
      );

      await orchestrator.handleBufferJob(
        { dialogId: 'dialog-tc37', agentId: 'agent-tc37', bufferSeconds: 0 },
        { attemptsMade: 0, opts: { attempts: 3 } },
      );

      expect(functionCallCreates.length).toBe(1);
      expect(functionCallCreates[0].name).toBe('log_analytics');
      expect(functionCallCreates[0].status).toBe('OK');
      expect(whatsappMock.sendMessage).not.toHaveBeenCalled();
      expect(prismaMock.message.create).not.toHaveBeenCalled();
    });
  });

  describe('TC-38: Stage 6 - Tool Calling: afterAction Pause (FUNCTION Reason)', () => {
    it('should pause dialog with FUNCTION reason and schedule auto-resume if autoResumeHours > 0', async () => {
      const pauseFunction = {
        id: 'fn-pause',
        agentId: 'agent-tc38',
        name: 'escalate_to_human',
        description: 'Передать оператору',
        parameters: [],
        responseMode: 'template',
        templateText: 'Передано живому оператору.',
        isActive: true,
        afterAction: 'pause',
        saveToVariables: false,
        webhook: null,
      };

      const dialogUpdates: any[] = [];
      const prismaMock = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'agent-tc38',
            organizationId: 'org-tc38',
            systemPrompt: 'Prompt',
            pauseConfig: { autoResumeHours: 3 },
            toolCallsLimit: 5,
          }),
        },
        dialog: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'dialog-tc38',
            clientPhone: '+79991234567',
            clientName: 'Клиент',
            variables: {},
          }),
          update: jest.fn().mockImplementation(({ data }) => {
            dialogUpdates.push(data);
            return Promise.resolve(data);
          }),
        },
        message: {
          findMany: jest.fn().mockResolvedValue([]),
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({ id: 'msg-out-38' }),
          update: jest.fn().mockResolvedValue({}),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([pauseFunction]),
        },
        functionCall: {
          create: jest.fn().mockResolvedValue({}),
        },
      } as unknown as PrismaService;

      const llmMock = {
        generateReply: jest.fn().mockResolvedValue({
          content: null,
          toolCalls: [{ id: 'c-pause', name: 'escalate_to_human', arguments: '{}' }],
        }),
      } as unknown as LlmService;

      const bufferMock = {
        takeBufferForProcessing: jest.fn().mockResolvedValue([
          { messageId: 'm1', senderPhone: '+79991234567', text: 'Позови человека', timestamp: Date.now() },
        ]),
        commitProcessingBuffer: jest.fn().mockResolvedValue(undefined),
        acquireDialogLock: jest.fn().mockResolvedValue('lock-tc38'),
        releaseDialogLock: jest.fn().mockResolvedValue(true),
        getBufferLength: jest.fn().mockResolvedValue(0),
        getLastFragmentTimestamp: jest.fn().mockResolvedValue(0),
      } as unknown as BufferService;

      const whatsappMock = {
        sendMessage: jest.fn().mockResolvedValue({ ok: true }),
      } as unknown as WhatsAppService;

      const preSendMock = {
        validateBeforeSend: jest.fn().mockResolvedValue({ canSend: true, reason: 'VALID' }),
      } as unknown as PreSendValidatorService;

      const queueMock = {
        scheduleResumeJob: jest.fn().mockResolvedValue('resume-job-38'),
      } as unknown as OrchestratorQueueService;

      const orchestrator = new OrchestratorService(
        prismaMock,
        bufferMock,
        preSendMock,
        splittingService,
        llmMock,
        whatsappMock,
        queueMock,
      );

      await orchestrator.handleBufferJob(
        { dialogId: 'dialog-tc38', agentId: 'agent-tc38', bufferSeconds: 0 },
        { attemptsMade: 0, opts: { attempts: 3 } },
      );

      // Verify dialog pause update
      const pauseUpdate = dialogUpdates.find((d) => d.isPaused === true);
      expect(pauseUpdate).toBeDefined();
      expect(pauseUpdate.pauseReason).toBe('FUNCTION');
      expect(pauseUpdate.pausedAt).toBeInstanceOf(Date);

      // Verify scheduleResumeJob called with 3 hours (10800000 ms)
      expect(queueMock.scheduleResumeJob).toHaveBeenCalledWith(
        'dialog-tc38',
        expect.any(Date),
        3 * 3600000,
      );
    });
  });

  describe('TC-39: Stage 6 - Tool Calling: INVALID_ARGS with Self-Correction on 2nd Iteration', () => {
    it('should return INVALID_ARGS for incorrect parameter types, allow model to correct itself, and succeed', async () => {
      const budgetFunction = {
        id: 'fn-budget',
        agentId: 'agent-tc39',
        name: 'set_budget',
        description: 'Установить бюджет',
        parameters: [{ name: 'amount', type: 'number', required: true }],
        responseMode: 'ai',
        isActive: true,
        afterAction: 'continue',
        saveToVariables: false,
        webhook: null,
      };

      const functionCallCreates: any[] = [];
      const prismaMock = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'agent-tc39',
            organizationId: 'org-tc39',
            systemPrompt: 'Prompt',
            toolCallsLimit: 5,
          }),
        },
        dialog: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'dialog-tc39',
            clientPhone: '+79991234567',
            clientName: 'Клиент',
            variables: {},
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        message: {
          findMany: jest.fn().mockResolvedValue([]),
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({ id: 'msg-out-39' }),
          update: jest.fn().mockResolvedValue({}),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([budgetFunction]),
        },
        functionCall: {
          create: jest.fn().mockImplementation(({ data }) => {
            functionCallCreates.push(data);
            return Promise.resolve(data);
          }),
        },
      } as unknown as PrismaService;

      let callIndex = 0;
      const llmMock = {
        generateReply: jest.fn().mockImplementation(() => {
          callIndex++;
          if (callIndex === 1) {
            // Iteration 1: invalid argument type
            return Promise.resolve({
              content: null,
              toolCalls: [{ id: 'tc-bad', name: 'set_budget', arguments: '{"amount":"не число"}' }],
            });
          }
          if (callIndex === 2) {
            // Iteration 2: model corrects itself (passing stringified number "5000" which orchestrator coerces)
            return Promise.resolve({
              content: null,
              toolCalls: [{ id: 'tc-good', name: 'set_budget', arguments: '{"amount":"5000"}' }],
            });
          }
          // Iteration 3: final answer
          return Promise.resolve({
            content: 'Бюджет 5000 успешно установлен.',
            toolCalls: [],
          });
        }),
      } as unknown as LlmService;

      const bufferMock = {
        takeBufferForProcessing: jest.fn().mockResolvedValue([
          { messageId: 'm1', senderPhone: '+79991234567', text: 'Поставь бюджет', timestamp: Date.now() },
        ]),
        commitProcessingBuffer: jest.fn().mockResolvedValue(undefined),
        acquireDialogLock: jest.fn().mockResolvedValue('lock-tc39'),
        releaseDialogLock: jest.fn().mockResolvedValue(true),
        getBufferLength: jest.fn().mockResolvedValue(0),
        getLastFragmentTimestamp: jest.fn().mockResolvedValue(0),
      } as unknown as BufferService;

      const whatsappMock = {
        sendMessage: jest.fn().mockResolvedValue({ ok: true }),
      } as unknown as WhatsAppService;

      const preSendMock = {
        validateBeforeSend: jest.fn().mockResolvedValue({ canSend: true, reason: 'VALID' }),
      } as unknown as PreSendValidatorService;

      const orchestrator = new OrchestratorService(
        prismaMock,
        bufferMock,
        preSendMock,
        splittingService,
        llmMock,
        whatsappMock,
        {} as any,
      );

      await orchestrator.handleBufferJob(
        { dialogId: 'dialog-tc39', agentId: 'agent-tc39', bufferSeconds: 0 },
        { attemptsMade: 0, opts: { attempts: 3 } },
      );

      expect(functionCallCreates.length).toBe(2);
      expect(functionCallCreates[0].status).toBe('INVALID_ARGS');
      expect(functionCallCreates[0].result).toContain('Ошибка аргументов');

      expect(functionCallCreates[1].status).toBe('OK');
      expect(functionCallCreates[1].arguments).toEqual({ amount: 5000 });

      expect(whatsappMock.sendMessage).toHaveBeenCalledWith(
        'agent-tc39',
        '+79991234567',
        'Бюджет 5000 успешно установлен.',
      );
    });
  });

  describe('TC-40: Stage 6 - Tool Calling: Iteration Limit (toolCallsLimit)', () => {
    it('should terminate loop after toolCallsLimit iterations, log warning, and record lastError', async () => {
      const loopFunction = {
        id: 'fn-loop',
        agentId: 'agent-tc40',
        name: 'endless_tool',
        description: 'Бесконечный вызов',
        parameters: [],
        responseMode: 'ai',
        isActive: true,
        afterAction: 'continue',
        saveToVariables: false,
        webhook: null,
      };

      const dialogUpdates: any[] = [];
      const prismaMock = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'agent-tc40',
            organizationId: 'org-tc40',
            systemPrompt: 'Prompt',
            toolCallsLimit: 3,
          }),
        },
        dialog: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'dialog-tc40',
            clientPhone: '+79991234567',
            clientName: 'Клиент',
            variables: {},
          }),
          update: jest.fn().mockImplementation(({ data }) => {
            dialogUpdates.push(data);
            return Promise.resolve(data);
          }),
        },
        message: {
          findMany: jest.fn().mockResolvedValue([]),
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn(),
          update: jest.fn().mockResolvedValue({}),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([loopFunction]),
        },
        functionCall: {
          create: jest.fn().mockResolvedValue({}),
        },
      } as unknown as PrismaService;

      const llmMock = {
        generateReply: jest.fn().mockResolvedValue({
          content: null,
          toolCalls: [{ id: 'tc-loop', name: 'endless_tool', arguments: '{}' }],
        }),
      } as unknown as LlmService;

      const bufferMock = {
        takeBufferForProcessing: jest.fn().mockResolvedValue([
          { messageId: 'm1', senderPhone: '+79991234567', text: 'Loop', timestamp: Date.now() },
        ]),
        commitProcessingBuffer: jest.fn().mockResolvedValue(undefined),
        acquireDialogLock: jest.fn().mockResolvedValue('lock-tc40'),
        releaseDialogLock: jest.fn().mockResolvedValue(true),
        getBufferLength: jest.fn().mockResolvedValue(0),
        getLastFragmentTimestamp: jest.fn().mockResolvedValue(0),
      } as unknown as BufferService;

      const whatsappMock = {
        sendMessage: jest.fn(),
      } as unknown as WhatsAppService;

      const preSendMock = {
        validateBeforeSend: jest.fn().mockResolvedValue({ canSend: true, reason: 'VALID' }),
      } as unknown as PreSendValidatorService;

      const orchestrator = new OrchestratorService(
        prismaMock,
        bufferMock,
        preSendMock,
        splittingService,
        llmMock,
        whatsappMock,
        {} as any,
      );

      await orchestrator.handleBufferJob(
        { dialogId: 'dialog-tc40', agentId: 'agent-tc40', bufferSeconds: 0 },
        { attemptsMade: 0, opts: { attempts: 3 } },
      );

      // Loop ran exactly 3 times (toolCallsLimit = 3)
      expect(llmMock.generateReply).toHaveBeenCalledTimes(3);

      // Error recorded in dialog
      const errorUpdate = dialogUpdates.find((d) => d.lastError === 'Превышен лимит вызовов функций');
      expect(errorUpdate).toBeDefined();
      expect(errorUpdate.lastErrorAt).toBeInstanceOf(Date);

      // No message sent to client
      expect(whatsappMock.sendMessage).not.toHaveBeenCalled();
    });
  });

  describe('TC-41: Stage 6 - Tool Calling: SSRF Protection', () => {
    it('should block webhooks targeting 127.0.0.1 and 10.0.0.5 and record ERROR in FunctionCall', async () => {
      const ssrfFunction127 = {
        id: 'fn-ssrf-127',
        agentId: 'agent-tc41',
        name: 'call_loopback',
        description: 'Loopback test',
        parameters: [],
        responseMode: 'ai',
        isActive: true,
        afterAction: 'continue',
        saveToVariables: false,
        webhook: { url: 'http://127.0.0.1:8080/secret' },
      };

      const functionCallCreates: any[] = [];
      const prismaMock = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'agent-tc41',
            organizationId: 'org-tc41',
            systemPrompt: 'Prompt',
            toolCallsLimit: 2,
          }),
        },
        dialog: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'dialog-tc41',
            clientPhone: '+79991234567',
            clientName: 'Клиент',
            variables: {},
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        message: {
          findMany: jest.fn().mockResolvedValue([]),
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({ id: 'msg-41' }),
          update: jest.fn().mockResolvedValue({}),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([ssrfFunction127]),
        },
        functionCall: {
          create: jest.fn().mockImplementation(({ data }) => {
            functionCallCreates.push(data);
            return Promise.resolve(data);
          }),
        },
      } as unknown as PrismaService;

      let iter = 0;
      const llmMock = {
        generateReply: jest.fn().mockImplementation(() => {
          iter++;
          if (iter === 1) {
            return Promise.resolve({
              content: null,
              toolCalls: [{ id: 'tc-ssrf-1', name: 'call_loopback', arguments: '{}' }],
            });
          }
          return Promise.resolve({ content: 'Вебхук отклонен', toolCalls: [] });
        }),
      } as unknown as LlmService;

      const bufferMock = {
        takeBufferForProcessing: jest.fn().mockResolvedValue([
          { messageId: 'm1', senderPhone: '+79991234567', text: 'SSRF', timestamp: Date.now() },
        ]),
        commitProcessingBuffer: jest.fn().mockResolvedValue(undefined),
        acquireDialogLock: jest.fn().mockResolvedValue('lock-tc41'),
        releaseDialogLock: jest.fn().mockResolvedValue(true),
        getBufferLength: jest.fn().mockResolvedValue(0),
        getLastFragmentTimestamp: jest.fn().mockResolvedValue(0),
      } as unknown as BufferService;

      const preSendMock = {
        validateBeforeSend: jest.fn().mockResolvedValue({ canSend: true, reason: 'VALID' }),
      } as unknown as PreSendValidatorService;

      const orchestrator = new OrchestratorService(
        prismaMock,
        bufferMock,
        preSendMock,
        splittingService,
        llmMock,
        { sendMessage: jest.fn().mockResolvedValue({}) } as any,
        {} as any,
      );

      await orchestrator.handleBufferJob(
        { dialogId: 'dialog-tc41', agentId: 'agent-tc41', bufferSeconds: 0 },
        { attemptsMade: 0, opts: { attempts: 3 } },
      );

      expect(functionCallCreates.length).toBe(1);
      expect(functionCallCreates[0].status).toBe('ERROR');
      expect(functionCallCreates[0].result).toContain('SSRF blocked');
      expect(functionCallCreates[0].result).toContain('127.0.0.1');

      // Also verify 10.0.0.5 is blocked via checkSsrf directly
      await expect((orchestrator as any).checkSsrf('http://10.0.0.5:9000/internal')).rejects.toThrow(
        /SSRF blocked: 10\.0\.0\.5 resolves to private\/loopback IP 10\.0\.0\.5/,
      );
    });
  });

  describe('TC-42: Stage 6 - Tool Calling: Webhook Idempotency-Key Header Consistency on Retries', () => {
    it('should calculate sha256(dialogId + lastInboundClientMessageId + name + callIndexInTurn) and maintain it across retries', async () => {
      const webhookFunction = {
        id: 'fn-webhook',
        agentId: 'agent-tc42',
        name: 'sync_lead',
        description: 'Webhook lead sync',
        parameters: [{ name: 'lead_id', type: 'string', required: true }],
        responseMode: 'ai',
        isActive: true,
        afterAction: 'continue',
        saveToVariables: false,
        webhook: {
          url: 'https://example.com/api/sync',
          headers: { 'X-Custom-Auth': 'secret-token-123' },
        },
      };

      const capturedHeaders: any[] = [];
      const originalFetch = global.fetch;
      global.fetch = jest.fn().mockImplementation((url, opts) => {
        capturedHeaders.push(opts.headers);
        return Promise.resolve({
          ok: true,
          status: 200,
          text: () => Promise.resolve('{"synced":true}'),
        });
      });

      const prismaMock = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'agent-tc42',
            organizationId: 'org-tc42',
            systemPrompt: 'Prompt',
            toolCallsLimit: 5,
          }),
        },
        dialog: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'dialog-tc42',
            clientPhone: '+79991234567',
            clientName: 'Клиент',
            variables: {},
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        message: {
          findMany: jest.fn().mockResolvedValue([]),
          findFirst: jest.fn().mockResolvedValue({ id: 'msg-inbound-client-999' }),
          create: jest.fn().mockResolvedValue({ id: 'msg-out-42' }),
          update: jest.fn().mockResolvedValue({}),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([webhookFunction]),
        },
        functionCall: {
          create: jest.fn().mockResolvedValue({}),
        },
      } as unknown as PrismaService;

      const llmMock = {
        generateReply: jest.fn().mockResolvedValueOnce({
          content: null,
          toolCalls: [{ id: 'tc-wh-1', name: 'sync_lead', arguments: '{"lead_id":"L-1"}' }],
        }).mockResolvedValueOnce({
          content: 'Готово',
          toolCalls: [],
        }),
      } as unknown as LlmService;

      const bufferMock = {
        takeBufferForProcessing: jest.fn().mockResolvedValue([
          { messageId: 'msg-inbound-client-999', senderPhone: '+79991234567', text: 'Sync lead', timestamp: Date.now() },
        ]),
        commitProcessingBuffer: jest.fn().mockResolvedValue(undefined),
        acquireDialogLock: jest.fn().mockResolvedValue('lock-tc42'),
        releaseDialogLock: jest.fn().mockResolvedValue(true),
        getBufferLength: jest.fn().mockResolvedValue(0),
        getLastFragmentTimestamp: jest.fn().mockResolvedValue(0),
      } as unknown as BufferService;

      const preSendMock = {
        validateBeforeSend: jest.fn().mockResolvedValue({ canSend: true, reason: 'VALID' }),
      } as unknown as PreSendValidatorService;

      const orchestrator = new OrchestratorService(
        prismaMock,
        bufferMock,
        preSendMock,
        splittingService,
        llmMock,
        { sendMessage: jest.fn().mockResolvedValue({}) } as any,
        {} as any,
      );

      try {
        await orchestrator.handleBufferJob(
          { dialogId: 'dialog-tc42', agentId: 'agent-tc42', bufferSeconds: 0 },
          { attemptsMade: 0, opts: { attempts: 3 } },
        );

        const expectedIdempotencyKey = crypto
          .createHash('sha256')
          .update('dialog-tc42' + 'msg-inbound-client-999' + 'sync_lead' + '1')
          .digest('hex');

        expect(capturedHeaders.length).toBe(1);
        expect(capturedHeaders[0]['Idempotency-Key']).toBe(expectedIdempotencyKey);
        expect(capturedHeaders[0]['X-Custom-Auth']).toBe('secret-token-123');
        expect(capturedHeaders[0]['Content-Type']).toBe('application/json');
      } finally {
        global.fetch = originalFetch;
      }
    });
  });

  describe('TC-43: Stage 6 - Tool Calling: Variables Merging (saveToVariables: true)', () => {
    it('should merge parsed arguments into Dialog.variables in DB', async () => {
      const varFunction = {
        id: 'fn-vars',
        agentId: 'agent-tc43',
        name: 'set_profile',
        description: 'Сохранить профиль',
        parameters: [
          { name: 'city', type: 'string', required: false },
          { name: 'age', type: 'number', required: false },
        ],
        responseMode: 'ai',
        isActive: true,
        afterAction: 'continue',
        saveToVariables: true,
        webhook: null,
      };

      const updatedDialogs: any[] = [];
      const prismaMock = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'agent-tc43',
            organizationId: 'org-tc43',
            systemPrompt: 'Prompt',
            toolCallsLimit: 5,
          }),
        },
        dialog: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'dialog-tc43',
            clientPhone: '+79991234567',
            clientName: 'Клиент',
            variables: { existing_pref: 'dark_mode', age: 20 },
          }),
          update: jest.fn().mockImplementation(({ where, data }) => {
            updatedDialogs.push(data);
            return Promise.resolve(data);
          }),
        },
        message: {
          findMany: jest.fn().mockResolvedValue([]),
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({ id: 'msg-43' }),
          update: jest.fn().mockResolvedValue({}),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([varFunction]),
        },
        functionCall: {
          create: jest.fn().mockResolvedValue({}),
        },
      } as unknown as PrismaService;

      const llmMock = {
        generateReply: jest.fn().mockResolvedValueOnce({
          content: null,
          toolCalls: [
            {
              id: 'tc-var-1',
              name: 'set_profile',
              arguments: JSON.stringify({ city: 'Алматы', age: '25' }),
            },
          ],
        }).mockResolvedValueOnce({
          content: 'Профиль сохранен',
          toolCalls: [],
        }),
      } as unknown as LlmService;

      const bufferMock = {
        takeBufferForProcessing: jest.fn().mockResolvedValue([
          { messageId: 'm1', senderPhone: '+79991234567', text: 'Мой город Алматы, возраст 25', timestamp: Date.now() },
        ]),
        commitProcessingBuffer: jest.fn().mockResolvedValue(undefined),
        acquireDialogLock: jest.fn().mockResolvedValue('lock-tc43'),
        releaseDialogLock: jest.fn().mockResolvedValue(true),
        getBufferLength: jest.fn().mockResolvedValue(0),
        getLastFragmentTimestamp: jest.fn().mockResolvedValue(0),
      } as unknown as BufferService;

      const orchestrator = new OrchestratorService(
        prismaMock,
        bufferMock,
        { validateBeforeSend: jest.fn().mockResolvedValue({ canSend: true, reason: 'VALID' }) } as any,
        splittingService,
        llmMock,
        { sendMessage: jest.fn().mockResolvedValue({}) } as any,
        {} as any,
      );

      await orchestrator.handleBufferJob(
        { dialogId: 'dialog-tc43', agentId: 'agent-tc43', bufferSeconds: 0 },
        { attemptsMade: 0, opts: { attempts: 3 } },
      );

      const varUpdate = updatedDialogs.find((d) => d.variables !== undefined);
      expect(varUpdate).toBeDefined();
      expect(varUpdate.variables).toEqual({
        existing_pref: 'dark_mode',
        age: 25,
        city: 'Алматы',
      });
    });
  });

  describe('TC-44: Stage 6 - Tool Calling: CRUD Validation & Rules', () => {
    it('should enforce name uniqueness (409), templateText requirement (400), unique parameter names (400), and valid URLs', async () => {
      const prismaMock = {
        agent: {
          findFirst: jest.fn().mockResolvedValue({ id: 'agent-crud-1', organizationId: 'org-1' }),
        },
        agentFunction: {
          findUnique: jest.fn().mockImplementation(({ where }) => {
            if (where.agentId_name && where.agentId_name.name === 'existing_func') {
              return Promise.resolve({ id: 'fn-existing', name: 'existing_func' });
            }
            return Promise.resolve(null);
          }),
          create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'fn-new', ...data })),
        },
      } as unknown as PrismaService;

      const service = new FunctionsService(prismaMock);

      // 1. Duplicate name throws 409 ConflictException
      await expect(
        service.create('org-1', 'agent-crud-1', {
          name: 'existing_func',
          description: 'Desc',
          parameters: [],
        } as any),
      ).rejects.toThrow(ConflictException);

      // 2. responseMode: 'template' without templateText throws 400 BadRequestException
      await expect(
        service.create('org-1', 'agent-crud-1', {
          name: 'test_func',
          description: 'Desc',
          parameters: [],
          responseMode: 'template',
          templateText: '',
        } as any),
      ).rejects.toThrow(BadRequestException);

      // 3. Duplicate parameter names throws 400 BadRequestException
      await expect(
        service.create('org-1', 'agent-crud-1', {
          name: 'test_func_2',
          description: 'Desc',
          parameters: [
            { name: 'param1', type: 'string', description: 'p1', required: true },
            { name: 'param1', type: 'number', description: 'p1 duplicate', required: false },
          ],
        } as any),
      ).rejects.toThrow(BadRequestException);

      // 4. Invalid webhook protocol throws 400 BadRequestException
      await expect(
        service.create('org-1', 'agent-crud-1', {
          name: 'test_func_3',
          description: 'Desc',
          parameters: [],
          webhook: { url: 'ftp://files.example.com/hook' },
        } as any),
      ).rejects.toThrow(BadRequestException);

      // 5. DTO regex validation
      const invalidNameDto1 = plainToInstance(CreateFunctionDto, {
        name: '123_starts_with_digit',
        description: 'Valid description',
        parameters: [],
      });
      const errors1 = await validate(invalidNameDto1);
      expect(errors1.length).toBeGreaterThanOrEqual(1);

      const invalidNameDto2 = plainToInstance(CreateFunctionDto, {
        name: 'UpperCaseName',
        description: 'Valid description',
        parameters: [],
      });
      const errors2 = await validate(invalidNameDto2);
      expect(errors2.length).toBeGreaterThanOrEqual(1);

      const validDto = plainToInstance(CreateFunctionDto, {
        name: 'valid_func_name_123',
        description: 'Valid description',
        parameters: [{ name: 'param_a', type: 'string', description: 'valid param', required: true }],
        responseMode: 'template',
        templateText: 'Valid template {{param_a}}',
      });
      const errorsValid = await validate(validDto);
      expect(errorsValid.length).toBe(0);
    });
  });

  describe('Stage 6b: Functions Review Fixes (SSRF, Iteration Limit, Pause Preservation)', () => {
    it('should reject webhook redirect 302 with ERROR without making second request', async () => {
      const redirectFunction = {
        id: 'fn-redirect',
        agentId: 'agent-6b-1',
        name: 'redirect_webhook',
        description: 'Test redirect',
        parameters: [],
        responseMode: 'ai',
        isActive: true,
        afterAction: 'continue',
        saveToVariables: false,
        webhook: { url: 'https://example.com/redirect' },
      };

      const functionCallCreates: any[] = [];
      const originalFetch = global.fetch;
      const fetchSpy = jest.fn().mockResolvedValue({
        status: 302,
        ok: false,
        headers: { get: () => 'https://evil.com/target' },
      });
      global.fetch = fetchSpy;

      const prismaMock = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'agent-6b-1',
            organizationId: 'org-6b-1',
            systemPrompt: 'Prompt',
            toolCallsLimit: 2,
          }),
        },
        dialog: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'dialog-6b-1',
            clientPhone: '+79991234567',
            clientName: 'Клиент',
            variables: {},
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        message: {
          findMany: jest.fn().mockResolvedValue([]),
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({ id: 'msg-6b-1' }),
          update: jest.fn().mockResolvedValue({}),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([redirectFunction]),
        },
        functionCall: {
          create: jest.fn().mockImplementation(({ data }) => {
            functionCallCreates.push(data);
            return Promise.resolve(data);
          }),
        },
      } as unknown as PrismaService;

      let callIdx = 0;
      const llmMock = {
        generateReply: jest.fn().mockImplementation(() => {
          callIdx++;
          if (callIdx === 1) {
            return Promise.resolve({
              content: null,
              toolCalls: [{ id: 'tc-redir', name: 'redirect_webhook', arguments: '{}' }],
            });
          }
          return Promise.resolve({ content: 'Понял, ошибка', toolCalls: [] });
        }),
      } as unknown as LlmService;

      const bufferMock = {
        takeBufferForProcessing: jest.fn().mockResolvedValue([
          { messageId: 'm1', senderPhone: '+79991234567', text: 'Test', timestamp: Date.now() },
        ]),
        commitProcessingBuffer: jest.fn().mockResolvedValue(undefined),
        acquireDialogLock: jest.fn().mockResolvedValue('lock-6b-1'),
        releaseDialogLock: jest.fn().mockResolvedValue(true),
        getBufferLength: jest.fn().mockResolvedValue(0),
        getLastFragmentTimestamp: jest.fn().mockResolvedValue(0),
      } as unknown as BufferService;

      const orchestrator = new OrchestratorService(
        prismaMock,
        bufferMock,
        { validateBeforeSend: jest.fn().mockResolvedValue({ canSend: true, reason: 'VALID' }) } as any,
        splittingService,
        llmMock,
        { sendMessage: jest.fn().mockResolvedValue({}) } as any,
        {} as any,
      );

      try {
        await orchestrator.handleBufferJob(
          { dialogId: 'dialog-6b-1', agentId: 'agent-6b-1', bufferSeconds: 0 },
          { attemptsMade: 0, opts: { attempts: 3 } },
        );

        // Fetch must be called with redirect: 'manual' and ONLY 1 time (no following redirects)
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        expect(fetchSpy.mock.calls[0][1].redirect).toBe('manual');

        // FunctionCall record status: 'ERROR', message: 'Вебхук вернул редирект — запрещено'
        expect(functionCallCreates.length).toBe(1);
        expect(functionCallCreates[0].status).toBe('ERROR');
        expect(functionCallCreates[0].result).toBe('Вебхук вернул редирект — запрещено');
      } finally {
        global.fetch = originalFetch;
      }
    });

    it('should block IPv4-mapped IPv6 (::ffff:127.0.0.1, ::ffff:7f00:1) and Carrier-grade NAT (100.64.1.1)', async () => {
      const orchestrator = new OrchestratorService(
        {} as any,
        {} as any,
        {} as any,
        splittingService,
        {} as any,
        {} as any,
        {} as any,
      );

      // Unit check on isPrivateOrLoopbackIp
      expect((orchestrator as any).isPrivateOrLoopbackIp('::ffff:127.0.0.1')).toBe(true);
      expect((orchestrator as any).isPrivateOrLoopbackIp('::ffff:7f00:1')).toBe(true);
      expect((orchestrator as any).isPrivateOrLoopbackIp('::ffff:7f00:0001')).toBe(true);
      expect((orchestrator as any).isPrivateOrLoopbackIp('::ffff:10.0.0.1')).toBe(true);
      expect((orchestrator as any).isPrivateOrLoopbackIp('100.64.1.1')).toBe(true);
      expect((orchestrator as any).isPrivateOrLoopbackIp('100.127.255.254')).toBe(true);
      expect((orchestrator as any).isPrivateOrLoopbackIp('100.128.0.1')).toBe(false);
      expect((orchestrator as any).isPrivateOrLoopbackIp('8.8.8.8')).toBe(false);

      // checkSsrf blocks URL resolving to 100.64.1.1
      await expect((orchestrator as any).checkSsrf('http://100.64.1.1:8080/hook')).rejects.toThrow(
        /SSRF blocked: 100\.64\.1\.1 resolves to private\/loopback IP 100\.64\.1\.1/,
      );
    });

    it('should stream-read at most 4000 characters from webhook response body', async () => {
      const largeContent = 'A'.repeat(6000);
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(largeContent));
          controller.close();
        },
      });
      const mockResponse = new Response(stream, { status: 200 });

      const orchestrator = new OrchestratorService(
        {} as any,
        {} as any,
        {} as any,
        splittingService,
        {} as any,
        {} as any,
        {} as any,
      );

      const result = await (orchestrator as any).readResponseBodyMaxChars(mockResponse, 4000);
      expect(result.length).toBe(4000);
      expect(result).toBe('A'.repeat(4000));
    });

    it('should NOT set lastError when silent mode triggers on the final iteration', async () => {
      const silentFn = {
        id: 'fn-silent-last',
        agentId: 'agent-6b-last',
        name: 'silent_final',
        description: 'Silent final tool',
        parameters: [],
        responseMode: 'silent',
        isActive: true,
        afterAction: 'continue',
        saveToVariables: false,
        webhook: null,
      };

      const dialogUpdates: any[] = [];
      const prismaMock = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'agent-6b-last',
            organizationId: 'org-6b',
            systemPrompt: 'Prompt',
            toolCallsLimit: 1, // Only 1 iteration allowed!
          }),
        },
        dialog: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'dialog-6b-last',
            clientPhone: '+79991234567',
            clientName: 'Клиент',
            variables: {},
          }),
          update: jest.fn().mockImplementation(({ data }) => {
            dialogUpdates.push(data);
            return Promise.resolve(data);
          }),
        },
        message: {
          findMany: jest.fn().mockResolvedValue([]),
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn(),
          update: jest.fn().mockResolvedValue({}),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([silentFn]),
        },
        functionCall: {
          create: jest.fn().mockResolvedValue({}),
        },
      } as unknown as PrismaService;

      const llmMock = {
        generateReply: jest.fn().mockResolvedValue({
          content: null,
          toolCalls: [{ id: 'tc-silent-last', name: 'silent_final', arguments: '{}' }],
        }),
      } as unknown as LlmService;

      const bufferMock = {
        takeBufferForProcessing: jest.fn().mockResolvedValue([
          { messageId: 'm1', senderPhone: '+79991234567', text: 'Silent run', timestamp: Date.now() },
        ]),
        commitProcessingBuffer: jest.fn().mockResolvedValue(undefined),
        acquireDialogLock: jest.fn().mockResolvedValue('lock-6b-last'),
        releaseDialogLock: jest.fn().mockResolvedValue(true),
        getBufferLength: jest.fn().mockResolvedValue(0),
        getLastFragmentTimestamp: jest.fn().mockResolvedValue(0),
      } as unknown as BufferService;

      const orchestrator = new OrchestratorService(
        prismaMock,
        bufferMock,
        { validateBeforeSend: jest.fn().mockResolvedValue({ canSend: true, reason: 'VALID' }) } as any,
        splittingService,
        llmMock,
        { sendMessage: jest.fn() } as any,
        {} as any,
      );

      await orchestrator.handleBufferJob(
        { dialogId: 'dialog-6b-last', agentId: 'agent-6b-last', bufferSeconds: 0 },
        { attemptsMade: 0, opts: { attempts: 3 } },
      );

      // Verify that lastError was NOT set to limit exceeded even though iteration === toolCallsLimit (1 === 1)
      const limitExceededUpdate = dialogUpdates.find((d) => d.lastError === 'Превышен лимит вызовов функций');
      expect(limitExceededUpdate).toBeUndefined();
    });

    it('should preserve OPERATOR_INTERVENTION and not overwrite with FUNCTION if dialog is already paused', async () => {
      const pauseFn = {
        id: 'fn-pause-check',
        agentId: 'agent-6b-pause',
        name: 'pause_tool',
        description: 'Tool with pause after',
        parameters: [],
        responseMode: 'template',
        templateText: 'Готово',
        isActive: true,
        afterAction: 'pause',
        saveToVariables: false,
        webhook: null,
      };

      const dialogUpdates: any[] = [];
      const pausedAtOriginal = new Date('2026-10-28T12:00:00Z');

      const prismaMock = {
        agent: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'agent-6b-pause',
            organizationId: 'org-6b',
            systemPrompt: 'Prompt',
            pauseConfig: { autoResumeHours: 2 },
            toolCallsLimit: 2,
          }),
        },
        dialog: {
          findUnique: jest.fn().mockImplementation(({ select }) => {
            // Operator intervened in dialog during generation
            return Promise.resolve({
              id: 'dialog-6b-pause',
              clientPhone: '+79991234567',
              clientName: 'Клиент',
              variables: {},
              isPaused: true,
              pauseReason: 'OPERATOR_INTERVENTION',
              pausedAt: pausedAtOriginal,
            });
          }),
          update: jest.fn().mockImplementation(({ data }) => {
            dialogUpdates.push(data);
            return Promise.resolve(data);
          }),
        },
        message: {
          findMany: jest.fn().mockResolvedValue([]),
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({ id: 'msg-out-6b' }),
          update: jest.fn().mockResolvedValue({}),
        },
        agentFunction: {
          findMany: jest.fn().mockResolvedValue([pauseFn]),
        },
        functionCall: {
          create: jest.fn().mockResolvedValue({}),
        },
      } as unknown as PrismaService;

      const llmMock = {
        generateReply: jest.fn().mockResolvedValue({
          content: null,
          toolCalls: [{ id: 'tc-pause-1', name: 'pause_tool', arguments: '{}' }],
        }),
      } as unknown as LlmService;

      const bufferMock = {
        takeBufferForProcessing: jest.fn().mockResolvedValue([
          { messageId: 'm1', senderPhone: '+79991234567', text: 'Do pause', timestamp: Date.now() },
        ]),
        commitProcessingBuffer: jest.fn().mockResolvedValue(undefined),
        acquireDialogLock: jest.fn().mockResolvedValue('lock-6b-pause'),
        releaseDialogLock: jest.fn().mockResolvedValue(true),
        getBufferLength: jest.fn().mockResolvedValue(0),
        getLastFragmentTimestamp: jest.fn().mockResolvedValue(0),
      } as unknown as BufferService;

      const queueMock = {
        scheduleResumeJob: jest.fn(),
      } as unknown as OrchestratorQueueService;

      const orchestrator = new OrchestratorService(
        prismaMock,
        bufferMock,
        { validateBeforeSend: jest.fn().mockResolvedValue({ canSend: true, reason: 'VALID' }) } as any,
        splittingService,
        llmMock,
        { sendMessage: jest.fn().mockResolvedValue({}) } as any,
        queueMock,
      );

      await orchestrator.handleBufferJob(
        { dialogId: 'dialog-6b-pause', agentId: 'agent-6b-pause', bufferSeconds: 0 },
        { attemptsMade: 0, opts: { attempts: 3 } },
      );

      // Dialog pause must NOT be overwritten to 'FUNCTION'
      const functionPauseUpdate = dialogUpdates.find((d) => d.pauseReason === 'FUNCTION');
      expect(functionPauseUpdate).toBeUndefined();

      // scheduleResumeJob must NOT be called
      expect(queueMock.scheduleResumeJob).not.toHaveBeenCalled();
    });
  });
});
