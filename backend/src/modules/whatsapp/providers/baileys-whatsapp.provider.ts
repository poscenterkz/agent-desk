import { Injectable, Logger } from '@nestjs/common';
import {
  IWhatsAppProvider,
  QrCodeResult,
  PairingCodeResult,
  SendMessageResult,
  ConnectionStatusResult,
} from '../interfaces/whatsapp-provider.interface';
import { PrismaService } from '../../prisma/prisma.service';
import { BaileysSessionManager } from '../baileys/baileys-session-manager.service';

@Injectable()
export class BaileysWhatsAppProvider implements IWhatsAppProvider {
  private readonly logger = new Logger(BaileysWhatsAppProvider.name);

  constructor(
    private readonly sessionManager: BaileysSessionManager,
    private readonly prisma: PrismaService,
  ) {}

  async initialize(connectionId: string): Promise<void> {
    const conn = await this.prisma.whatsAppConnection.findUnique({ where: { id: connectionId } });
    if (conn) {
      await this.sessionManager.start(connectionId, conn.agentId);
    }
  }

  async getQrCode(connectionId: string): Promise<QrCodeResult> {
    const qrBase64 = this.sessionManager.getQr(connectionId) || '';
    return {
      qrBase64,
      status: qrBase64 ? 'QR_READY' : 'DISCONNECTED',
    };
  }

  async getPairingCode(connectionId: string, phoneNumber: string): Promise<PairingCodeResult> {
    const code = await this.sessionManager.requestPairingCode(connectionId, phoneNumber);
    return { code };
  }

  async getStatus(connectionId: string): Promise<ConnectionStatusResult> {
    const conn = await this.prisma.whatsAppConnection.findUnique({ where: { id: connectionId } });
    const qr = this.sessionManager.getQr(connectionId);
    return {
      status: conn?.status || 'DISCONNECTED',
      phoneNumber: conn?.phoneNumber || undefined,
      qrBase64: qr || undefined,
    };
  }

  async sendTextMessage(connectionId: string, chatId: string, text: string): Promise<SendMessageResult> {
    const messageId = await this.sessionManager.sendTextMessage(connectionId, chatId, text);
    return {
      messageId,
      timestamp: new Date(),
    };
  }

  async disconnect(connectionId: string): Promise<void> {
    await this.sessionManager.logout(connectionId);
  }
}
