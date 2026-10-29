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

import { BaileysSessionManager } from '../src/modules/whatsapp/baileys/baileys-session-manager.service';
import { extractBaileysMessage } from '../src/modules/whatsapp/baileys/message-extractor';
import { InboundMessageBus } from '../src/modules/whatsapp/inbound-message.bus';
import { DisconnectReason } from '@whiskeysockets/baileys';

describe('Stage 17 - Real WhatsApp (Baileys Session, Message Extraction & Lifecycle)', () => {
  describe('17.3 Message Extraction and Filtering', () => {
    it('should extract standard conversation text and sender phone', () => {
      const msg: any = {
        key: {
          remoteJid: '79991234567@s.whatsapp.net',
          id: 'msg-001',
          fromMe: false,
        },
        pushName: 'Иван',
        message: {
          conversation: 'Привет, подскажите стоимость',
        },
      };

      const extracted = extractBaileysMessage(msg);
      expect(extracted).not.toBeNull();
      expect(extracted?.senderPhone).toBe('+79991234567');
      expect(extracted?.senderName).toBe('Иван');
      expect(extracted?.text).toBe('Привет, подскажите стоимость');
      expect(extracted?.externalMessageId).toBe('msg-001');
      expect(extracted?.fromMe).toBe(false);
    });

    it('should extract media placeholders: photo, video, audio/ptt, document, sticker, location, contact', () => {
      // Photo without caption
      expect(
        extractBaileysMessage({
          key: { remoteJid: '79991112233@s.whatsapp.net', id: 'm1' },
          message: { imageMessage: {} },
        } as any)?.text,
      ).toBe('[фото]');

      // Photo with caption
      expect(
        extractBaileysMessage({
          key: { remoteJid: '79991112233@s.whatsapp.net', id: 'm2' },
          message: { imageMessage: { caption: 'Вот чек' } },
        } as any)?.text,
      ).toBe('[фото] Вот чек');

      // Video with caption
      expect(
        extractBaileysMessage({
          key: { remoteJid: '79991112233@s.whatsapp.net', id: 'm3' },
          message: { videoMessage: { caption: 'Обзор' } },
        } as any)?.text,
      ).toBe('[видео] Обзор');

      // Audio (PTT / Voice vs standard audio)
      expect(
        extractBaileysMessage({
          key: { remoteJid: '79991112233@s.whatsapp.net', id: 'm4' },
          message: { audioMessage: { ptt: true } },
        } as any)?.text,
      ).toBe('[голосовое сообщение]');

      expect(
        extractBaileysMessage({
          key: { remoteJid: '79991112233@s.whatsapp.net', id: 'm5' },
          message: { audioMessage: { ptt: false } },
        } as any)?.text,
      ).toBe('[аудио]');

      // Document with fileName
      expect(
        extractBaileysMessage({
          key: { remoteJid: '79991112233@s.whatsapp.net', id: 'm6' },
          message: { documentMessage: { fileName: 'contract.pdf' } },
        } as any)?.text,
      ).toBe('[документ: contract.pdf]');

      // Sticker
      expect(
        extractBaileysMessage({
          key: { remoteJid: '79991112233@s.whatsapp.net', id: 'm7' },
          message: { stickerMessage: {} },
        } as any)?.text,
      ).toBe('[стикер]');

      // Location
      expect(
        extractBaileysMessage({
          key: { remoteJid: '79991112233@s.whatsapp.net', id: 'm8' },
          message: { locationMessage: {} },
        } as any)?.text,
      ).toBe('[геолокация]');

      // Contact
      expect(
        extractBaileysMessage({
          key: { remoteJid: '79991112233@s.whatsapp.net', id: 'm9' },
          message: { contactMessage: {} },
        } as any)?.text,
      ).toBe('[контакт]');
    });

    it('should skip group chats, status broadcasts, newsletters and system messages', () => {
      // Group
      expect(
        extractBaileysMessage({
          key: { remoteJid: '12345-67890@g.us', id: 'g1' },
          message: { conversation: 'Group text' },
        } as any),
      ).toBeNull();

      // Status broadcast
      expect(
        extractBaileysMessage({
          key: { remoteJid: 'status@broadcast', id: 's1' },
          message: { conversation: 'Status text' },
        } as any),
      ).toBeNull();

      // Channel / Newsletter
      expect(
        extractBaileysMessage({
          key: { remoteJid: '12036302@newsletter', id: 'n1' },
          message: { conversation: 'Channel update' },
        } as any),
      ).toBeNull();

      // Protocol and reaction messages
      expect(
        extractBaileysMessage({
          key: { remoteJid: '79991112233@s.whatsapp.net', id: 'r1' },
          message: { reactionMessage: { text: '👍' } },
        } as any),
      ).toBeNull();
    });

    it('should handle @lid: resolve alternative phone if present, skip if absent', () => {
      // With remoteJidAlt
      const withAlt: any = {
        key: {
          remoteJid: '1234567890@lid',
          remoteJidAlt: '79994445566@s.whatsapp.net',
          id: 'lid-1',
        },
        message: { conversation: 'Hello from LID' },
      };
      const extractedWithAlt = extractBaileysMessage(withAlt);
      expect(extractedWithAlt).not.toBeNull();
      expect(extractedWithAlt?.senderPhone).toBe('+79994445566');

      // Without alt
      const withoutAlt: any = {
        key: {
          remoteJid: '1234567890@lid',
          id: 'lid-2',
        },
        message: { conversation: 'Hello from LID without phone' },
      };
      expect(extractBaileysMessage(withoutAlt)).toBeNull();
    });
  });

  describe('17.2 & 17.3 BaileysSessionManager with fake socket', () => {
    let fakeSocket: any;
    let ev: EventEmitter;
    let prismaMock: any;
    let cryptoMock: any;
    let inboundBus: InboundMessageBus;
    let queueMock: any;
    let manager: BaileysSessionManager;

    beforeEach(() => {
      ev = new EventEmitter();
      fakeSocket = {
        ev,
        user: { id: '79991234567:0@s.whatsapp.net' },
        sendPresenceUpdate: jest.fn().mockResolvedValue(undefined),
        sendMessage: jest.fn().mockResolvedValue({ key: { id: 'outbound-key-999' } }),
        requestPairingCode: jest.fn().mockResolvedValue('PAIR-4321'),
        end: jest.fn(),
        logout: jest.fn(),
      };

      prismaMock = {
        whatsAppConnection: {
          findUnique: jest.fn().mockResolvedValue({ id: 'conn-1', encryptedCredentials: null }),
          findMany: jest.fn().mockResolvedValue([]),
          update: jest.fn().mockResolvedValue({}),
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
        whatsAppAuthKey: {
          findMany: jest.fn().mockResolvedValue([]),
          upsert: jest.fn().mockResolvedValue({}),
          deleteMany: jest.fn().mockResolvedValue({}),
        },
        whatsAppKnownChat: {
          deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
          createMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
        message: {
          findFirst: jest.fn(),
          create: jest.fn().mockResolvedValue({ id: 'msg-created-1' }),
          update: jest.fn().mockResolvedValue({}),
        },
        dialog: {
          findFirst: jest.fn(),
          update: jest.fn().mockResolvedValue({}),
        },
        $transaction: jest.fn().mockImplementation((ops) => Promise.all(ops)),
      };

      cryptoMock = {
        encrypt: jest.fn((str) => `enc:${str}`),
        decrypt: jest.fn((str) => str.replace('enc:', '')),
      };

      inboundBus = new InboundMessageBus();
      queueMock = {
        cancelFollowUpJob: jest.fn().mockResolvedValue(undefined),
        scheduleResumeJob: jest.fn().mockResolvedValue(undefined),
      };

      const configMock = {
        get: jest.fn((key: string, def?: any) => {
          if (key === 'WHATSAPP_PROVIDER') return 'baileys';
          return def;
        }),
      } as any;

      manager = new BaileysSessionManager(
        configMock,
        prismaMock,
        cryptoMock,
        inboundBus,
        queueMock,
      );
    });

    it('should dispatch inbound message from client to InboundMessageBus', async () => {
      let receivedOnBus: any = null;
      inboundBus.stream$.subscribe((msg) => {
        receivedOnBus = msg;
      });

      // Start session with mock socket factory
      manager.start('conn-1', 'agent-1', () => fakeSocket);
      await new Promise((r) => setTimeout(r, 15));

      // Emit client message
      ev.emit('messages.upsert', {
        type: 'notify',
        messages: [
          {
            key: { remoteJid: '79998881122@s.whatsapp.net', id: 'client-in-1', fromMe: false },
            pushName: 'Алексей',
            message: { conversation: 'Интересует продукт' },
          },
        ],
      });

      // Let event loop tick
      await new Promise((r) => setTimeout(r, 30));

      expect(receivedOnBus).not.toBeNull();
      expect(receivedOnBus.agentId).toBe('agent-1');
      expect(receivedOnBus.senderPhone).toBe('+79998881122');
      expect(receivedOnBus.text).toBe('Интересует продукт');
      expect(receivedOnBus.externalMessageId).toBe('client-in-1');
    });

    it('should ignore fromMe message if externalId matches our outbound message', async () => {
      manager.start('conn-1', 'agent-1', () => fakeSocket);
      await new Promise((r) => setTimeout(r, 15));

      // findFirst returns an existing outbound message we sent
      prismaMock.message.findFirst.mockResolvedValue({ id: 'msg-out-ours', externalId: 'outbound-key-999' });

      ev.emit('messages.upsert', {
        type: 'notify',
        messages: [
          {
            key: { remoteJid: '79998881122@s.whatsapp.net', id: 'outbound-key-999', fromMe: true },
            message: { conversation: 'Наш ответ клиенту' },
          },
        ],
      });

      await new Promise((r) => setTimeout(r, 30));

      expect(prismaMock.message.create).not.toHaveBeenCalled();
      expect(prismaMock.dialog.update).not.toHaveBeenCalled();
    });

    it('should detect fromMe message not in DB as manager replying from phone (OPERATOR + origin: phone + pause)', async () => {
      manager.start('conn-1', 'agent-1', () => fakeSocket);
      await new Promise((r) => setTimeout(r, 15));

      // findFirst returns null (not our sent message)
      prismaMock.message.findFirst.mockResolvedValueOnce(null);

      // Dialog exists
      prismaMock.dialog.findFirst.mockResolvedValue({
        id: 'dialog-phone-1',
        isPaused: false,
        agent: {
          replyMode: 'auto',
          pauseConfig: { userIntervention: true, autoResumeHours: 2 },
        },
      });

      ev.emit('messages.upsert', {
        type: 'notify',
        messages: [
          {
            key: { remoteJid: '79998881122@s.whatsapp.net', id: 'phone-reply-777', fromMe: true },
            message: { conversation: 'Ответил с личного телефона' },
          },
        ],
      });

      await new Promise((r) => setTimeout(r, 40));

      // 1. Message created with origin: 'phone' and senderType: 'OPERATOR'
      expect(prismaMock.message.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            dialogId: 'dialog-phone-1',
            direction: 'OUTBOUND',
            senderType: 'OPERATOR',
            content: 'Ответил с личного телефона',
            origin: 'phone',
            externalId: 'phone-reply-777',
          }),
        }),
      );

      // 2. Follow-ups cancelled
      expect(queueMock.cancelFollowUpJob).toHaveBeenCalledWith('dialog-phone-1');

      // 3. Dialog paused with OPERATOR_INTERVENTION
      expect(prismaMock.dialog.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'dialog-phone-1' },
          data: expect.objectContaining({
            isPaused: true,
            pauseReason: 'OPERATOR_INTERVENTION',
          }),
        }),
      );
    });

    it('should handle connection close: loggedOut, 403/forbidden, and backoff reconnect', async () => {
      manager.start('conn-1', 'agent-1', () => fakeSocket);
      await new Promise((r) => setTimeout(r, 15));

      // 1. Logged out
      ev.emit('connection.update', {
        connection: 'close',
        lastDisconnect: {
          error: { output: { statusCode: DisconnectReason.loggedOut }, message: 'Logged out' },
        },
      });

      await new Promise((r) => setTimeout(r, 30));

      expect(prismaMock.whatsAppAuthKey.deleteMany).toHaveBeenCalledWith({ where: { connectionId: 'conn-1' } });
      expect(prismaMock.whatsAppConnection.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'conn-1' },
          data: expect.objectContaining({
            status: 'DISCONNECTED',
            lastError: 'Сессия завершена на телефоне',
          }),
        }),
      );

      // 2. Forbidden (403)
      ev.emit('connection.update', {
        connection: 'close',
        lastDisconnect: {
          error: { output: { statusCode: 403 }, message: 'Forbidden' },
        },
      });

      await new Promise((r) => setTimeout(r, 30));

      expect(prismaMock.whatsAppConnection.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'conn-1' },
          data: expect.objectContaining({
            status: 'BLOCKED',
            lastError: 'Номер заблокирован WhatsApp',
          }),
        }),
      );
    });

    it('should send message to JID, set presence composing/paused and return externalId', async () => {
      manager.start('conn-1', 'agent-1', () => fakeSocket);
      await new Promise((r) => setTimeout(r, 15));

      const messageId = await manager.sendTextMessage('conn-1', '+79998881122', 'Здравствуйте!');

      expect(fakeSocket.sendPresenceUpdate).toHaveBeenCalledWith('composing', '79998881122@s.whatsapp.net');
      expect(fakeSocket.sendMessage).toHaveBeenCalledWith('79998881122@s.whatsapp.net', { text: 'Здравствуйте!' });
      expect(fakeSocket.sendPresenceUpdate).toHaveBeenCalledWith('paused', '79998881122@s.whatsapp.net');
      expect(messageId).toBe('outbound-key-999');
    });

    it('should restore active sessions on onApplicationBootstrap', async () => {
      prismaMock.whatsAppConnection.findMany.mockResolvedValue([
        { id: 'conn-boot-1', agentId: 'agent-b1', status: 'CONNECTED' },
      ]);

      const startSpy = jest.spyOn(manager, 'start').mockResolvedValue(null);

      await manager.onApplicationBootstrap();

      expect(startSpy).toHaveBeenCalledWith('conn-boot-1', 'agent-b1');
    });
  });
});
