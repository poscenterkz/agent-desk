import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import makeWASocket, {
  DisconnectReason,
  WASocket,
  proto,
} from '@whiskeysockets/baileys';
import * as pino from 'pino';
import * as qrcode from 'qrcode';
import { Boom } from '@hapi/boom';
import { PrismaService } from '../../prisma/prisma.service';
import { CryptoService } from '../../crypto/crypto.service';
import { InboundMessageBus } from '../inbound-message.bus';
import { OrchestratorQueueService } from '../../orchestrator/orchestrator-queue.service';
import { useDbAuthState } from './db-auth-state';
import { extractBaileysMessage } from './message-extractor';
import { jidToPhone, normalizePhone, phoneToJid } from '../../../common/utils/phone';

@Injectable()
export class BaileysSessionManager implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(BaileysSessionManager.name);
  private readonly sockets = new Map<string, WASocket>();
  private readonly qrCodes = new Map<string, string>();
  private readonly reconnectAttempts = new Map<string, number>();
  private readonly reconnectTimers = new Map<string, NodeJS.Timeout>();
  private readonly reconnectDelays = [2000, 5000, 15000, 30000, 60000];

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly inboundBus: InboundMessageBus,
    @Optional() private readonly queueService?: OrchestratorQueueService,
  ) {}

  async onApplicationBootstrap() {
    const provider = (this.config.get<string>('WHATSAPP_PROVIDER', 'mock') || 'mock').toLowerCase();
    if (provider !== 'baileys') {
      return;
    }

    this.logger.log('Bootstrapping Baileys WhatsApp sessions...');
    // QR sockets live only in memory, so a QR from before the restart can no longer be scanned
    await this.prisma.whatsAppConnection.updateMany({
      where: { status: 'QR_READY' },
      data: { status: 'DISCONNECTED' },
    });
    const activeConnections = await this.prisma.whatsAppConnection.findMany({
      where: {
        status: 'CONNECTED',
      },
    });

    for (const conn of activeConnections) {
      this.logger.log(`Restoring Baileys session for connection ${conn.id} (agent: ${conn.agentId})`);
      this.start(conn.id, conn.agentId).catch((err) => {
        this.logger.error(`Failed to restore session for ${conn.id}: ${err.message}`);
      });
    }
  }

  async onModuleDestroy() {
    this.logger.log('Shutting down Baileys sessions...');
    for (const [connId, timer] of this.reconnectTimers.entries()) {
      clearTimeout(timer);
    }
    this.reconnectTimers.clear();

    for (const [connId, sock] of this.sockets.entries()) {
      try {
        sock.end(undefined);
      } catch (err: any) {
        this.logger.warn(`Error closing socket ${connId}: ${err?.message}`);
      }
    }
    this.sockets.clear();
  }

  getQr(connectionId: string): string | null {
    return this.qrCodes.get(connectionId) || null;
  }

  async start(connectionId: string, agentId: string, factory?: any): Promise<string | null> {
    // If socket already active, return current QR
    if (this.sockets.has(connectionId)) {
      return this.qrCodes.get(connectionId) || null;
    }

    const { state, saveCreds } = await useDbAuthState(connectionId, this.prisma, this.crypto);

    const socketFactory = factory || makeWASocket;
    const sock: WASocket = socketFactory({
      auth: state,
      printQRInTerminal: false,
      logger: (pino as any)({ level: 'silent' }),
    });

    this.sockets.set(connectionId, sock);

    return new Promise<string | null>((resolve) => {
      let resolved = false;

      // Timeout for first QR (10s)
      const qrTimeout = setTimeout(() => {
        if (!resolved) {
          resolved = true;
          resolve(this.qrCodes.get(connectionId) || null);
        }
      }, 10000);
      if (qrTimeout.unref) {
        qrTimeout.unref();
      }

      sock.ev.on('creds.update', async () => {
        await saveCreds();
      });

      sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          try {
            const qrDataUrl = await qrcode.toDataURL(qr);
            this.qrCodes.set(connectionId, qrDataUrl);

            await this.prisma.whatsAppConnection.update({
              where: { id: connectionId },
              data: { status: 'QR_READY' },
            });

            if (!resolved) {
              resolved = true;
              clearTimeout(qrTimeout);
              resolve(qrDataUrl);
            }
          } catch (err: any) {
            this.logger.error(`Failed to generate QR data URL: ${err?.message}`);
          }
        }

        if (connection === 'open') {
          clearTimeout(qrTimeout);
          this.qrCodes.delete(connectionId);
          this.reconnectAttempts.set(connectionId, 0);

          const userId = sock.user?.id;
          const phone = userId ? jidToPhone(userId) : null;

          await this.prisma.whatsAppConnection.update({
            where: { id: connectionId },
            data: {
              status: 'CONNECTED',
              phoneNumber: phone,
              connectedAt: new Date(),
              lastError: null,
            },
          });

          this.logger.log(`Baileys connection ${connectionId} connected successfully for phone ${phone}`);

          if (!resolved) {
            resolved = true;
            resolve(null);
          }
        }

        if (connection === 'close') {
          clearTimeout(qrTimeout);
          this.sockets.delete(connectionId);
          this.qrCodes.delete(connectionId);

          const error = lastDisconnect?.error as Boom | Error | undefined;
          const statusCode = (error as Boom)?.output?.statusCode;
          const isLoggedOut = statusCode === DisconnectReason.loggedOut;
          const isForbidden = statusCode === 403 || error?.message?.toLowerCase().includes('forbidden');
          const isRestartRequired = statusCode === DisconnectReason.restartRequired;

          this.logger.warn(
            `Baileys connection ${connectionId} closed. StatusCode: ${statusCode}, reason: ${error?.message}`,
          );

          if (isLoggedOut) {
            // Delete creds and auth keys
            await this.prisma.whatsAppAuthKey.deleteMany({ where: { connectionId } });
            await this.prisma.whatsAppConnection.update({
              where: { id: connectionId },
              data: {
                status: 'DISCONNECTED',
                encryptedCredentials: null,
                lastError: 'Сессия завершена на телефоне',
              },
            });
          } else if (isForbidden) {
            await this.prisma.whatsAppConnection.update({
              where: { id: connectionId },
              data: {
                status: 'BLOCKED',
                lastError: 'Номер заблокирован WhatsApp',
              },
            });
          } else if (isRestartRequired) {
            this.start(connectionId, agentId, factory).catch(() => {});
          } else {
            // Reconnect with backoff
            const attempt = this.reconnectAttempts.get(connectionId) || 0;
            if (attempt >= 5) {
              const errMsg = `Не удалось переподключиться: ${error?.message || 'Превышен лимит попыток'}`;
              await this.prisma.whatsAppConnection.update({
                where: { id: connectionId },
                data: {
                  status: 'DISCONNECTED',
                  lastError: errMsg,
                },
              });
            } else {
              const delay = this.reconnectDelays[attempt] || 60000;
              this.reconnectAttempts.set(connectionId, attempt + 1);
              this.logger.log(`Scheduling reconnect attempt ${attempt + 1}/5 for ${connectionId} in ${delay}ms`);

              const timer = setTimeout(() => {
                this.start(connectionId, agentId, factory).catch(() => {});
              }, delay);
              if (timer.unref) {
                timer.unref();
              }
              this.reconnectTimers.set(connectionId, timer);
            }
          }

          if (!resolved) {
            resolved = true;
            resolve(null);
          }
        }
      });

      // Handle inbound messages
      sock.ev.on('messages.upsert', async ({ messages, type }) => {
        if (type !== 'notify' || !messages || messages.length === 0) {
          return;
        }

        for (const rawMsg of messages) {
          try {
            const extracted = extractBaileysMessage(rawMsg);
            if (!extracted) {
              continue;
            }

            if (extracted.fromMe) {
              // Check if this is our outbound message or manager replying from phone
              const existingOutbound = await this.prisma.message.findFirst({
                where: { externalId: extracted.externalMessageId },
              });

              if (existingOutbound) {
                // Sent by our backend, ignore
                continue;
              }

              // Manager replied directly from phone!
              const dialog = await this.prisma.dialog.findFirst({
                where: {
                  agentId,
                  clientPhone: extracted.senderPhone,
                },
                include: { agent: true },
              });

              if (!dialog) {
                // Dialog does not exist; do not create
                continue;
              }

              const now = new Date();
              await this.prisma.message.create({
                data: {
                  dialogId: dialog.id,
                  direction: 'OUTBOUND',
                  senderType: 'OPERATOR',
                  content: extracted.text,
                  origin: 'phone',
                  status: 'SENT',
                  externalId: extracted.externalMessageId,
                  kind: 'normal',
                },
              });

              // Cancel follow-ups
              if (this.queueService && typeof (this.queueService as any).cancelFollowUpJob === 'function') {
                await this.queueService.cancelFollowUpJob(dialog.id).catch(() => {});
              }

              // Apply operator pause rules (unless agent is in copilot mode)
              if (dialog.agent.replyMode !== 'copilot') {
                const pauseConfig = dialog.agent.pauseConfig as any;
                const userIntervention = pauseConfig?.userIntervention ?? true;

                if (userIntervention && !dialog.isPaused) {
                  await this.prisma.dialog.update({
                    where: { id: dialog.id },
                    data: {
                      lastMessageAt: now,
                      lastOperatorMessageAt: now,
                      isPaused: true,
                      pauseReason: 'OPERATOR_INTERVENTION',
                      pausedAt: now,
                      followUpStep: 0,
                      followUpAt: null,
                    },
                  });

                  const autoResumeHours = Number(pauseConfig?.autoResumeHours ?? 0);
                  if (autoResumeHours > 0 && this.queueService) {
                    const delayMs = Math.round(autoResumeHours * 3600000);
                    await this.queueService.scheduleResumeJob(dialog.id, now, delayMs);
                  }
                } else {
                  await this.prisma.dialog.update({
                    where: { id: dialog.id },
                    data: {
                      lastMessageAt: now,
                      lastOperatorMessageAt: now,
                      followUpStep: 0,
                      followUpAt: null,
                    },
                  });
                }
              }
            } else {
              // Inbound message from client -> dispatch to InboundMessageBus
              this.inboundBus.publish({
                agentId,
                senderPhone: extracted.senderPhone,
                senderName: extracted.senderName,
                text: extracted.text,
                externalMessageId: extracted.externalMessageId,
              });
            }
          } catch (err: any) {
            this.logger.error(`Error processing message.upsert item: ${err?.message}`);
          }
        }
      });
    });
  }

  async stop(connectionId: string): Promise<void> {
    const timer = this.reconnectTimers.get(connectionId);
    if (timer) {
      clearTimeout(timer);
      this.reconnectTimers.delete(connectionId);
    }

    const sock = this.sockets.get(connectionId);
    if (sock) {
      try {
        sock.end(undefined);
      } catch {}
      this.sockets.delete(connectionId);
    }
    this.qrCodes.delete(connectionId);
  }

  async logout(connectionId: string): Promise<void> {
    const timer = this.reconnectTimers.get(connectionId);
    if (timer) {
      clearTimeout(timer);
      this.reconnectTimers.delete(connectionId);
    }

    const sock = this.sockets.get(connectionId);
    if (sock) {
      try {
        await sock.logout();
      } catch {}
      this.sockets.delete(connectionId);
    }
    this.qrCodes.delete(connectionId);

    await this.prisma.whatsAppAuthKey.deleteMany({ where: { connectionId } });
    await this.prisma.whatsAppConnection.update({
      where: { id: connectionId },
      data: {
        status: 'DISCONNECTED',
        encryptedCredentials: null,
        lastError: null,
      },
    });
  }

  async sendTextMessage(connectionId: string, clientPhone: string, text: string): Promise<string> {
    const sock = this.sockets.get(connectionId);
    if (!sock) {
      throw new Error('WhatsApp не подключён');
    }

    const jid = phoneToJid(clientPhone);

    try {
      await sock.sendPresenceUpdate('composing', jid);
      const sent = await sock.sendMessage(jid, { text });
      await sock.sendPresenceUpdate('paused', jid);

      const messageId = sent?.key?.id || `baileys_${Date.now()}`;
      return messageId;
    } catch (err: any) {
      this.logger.error(`Failed to send WhatsApp message via Baileys: ${err.message}`);
      throw err;
    }
  }

  async requestPairingCode(connectionId: string, phone: string): Promise<string> {
    const sock = this.sockets.get(connectionId);
    if (!sock) {
      throw new Error('Сессия WhatsApp не инициализирована');
    }

    const canonical = normalizePhone(phone);
    if (!canonical) {
      throw new Error('Неверный номер телефона');
    }

    const cleanDigits = canonical.replace(/\D/g, '');
    const code = await sock.requestPairingCode(cleanDigits);
    return code;
  }
}
