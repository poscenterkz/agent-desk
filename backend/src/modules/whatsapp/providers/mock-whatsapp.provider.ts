import { Injectable, Logger } from '@nestjs/common';
import { IWhatsAppProvider, QrCodeResult, PairingCodeResult, SendMessageResult, ConnectionStatusResult } from '../interfaces/whatsapp-provider.interface';
import * as QRCode from 'qrcode';

@Injectable()
export class MockWhatsAppProvider implements IWhatsAppProvider {
  private readonly logger = new Logger(MockWhatsAppProvider.name);
  private connections = new Map<string, { status: 'DISCONNECTED' | 'QR_READY' | 'CONNECTED' | 'BLOCKED'; phone?: string; qr?: string }>();

  async initialize(connectionId: string): Promise<void> {
    this.logger.log(`[MockWhatsApp] Initializing connection: ${connectionId}`);
    this.connections.set(connectionId, { status: 'QR_READY' });
  }

  async getQrCode(connectionId: string): Promise<QrCodeResult> {
    const mockPayload = `mock-whatsapp-session-${connectionId}-${Date.now()}`;
    const qrBase64 = await QRCode.toDataURL(mockPayload);
    
    this.connections.set(connectionId, {
      status: 'QR_READY',
      qr: qrBase64,
    });

    this.logger.log(`[MockWhatsApp] Generated mock QR for: ${connectionId}`);
    return {
      qrBase64,
      status: 'QR_READY',
    };
  }

  async getPairingCode(connectionId: string, phoneNumber: string): Promise<PairingCodeResult> {
    const code = Math.random().toString(36).substring(2, 6).toUpperCase() + '-' + Math.random().toString(36).substring(2, 6).toUpperCase();
    this.connections.set(connectionId, {
      status: 'QR_READY',
      phone: phoneNumber,
    });
    this.logger.log(`[MockWhatsApp] Generated pairing code ${code} for ${phoneNumber}`);
    return { code };
  }

  async getStatus(connectionId: string): Promise<ConnectionStatusResult> {
    const conn = this.connections.get(connectionId);
    if (!conn) {
      return { status: 'DISCONNECTED' };
    }
    return {
      status: conn.status,
      phoneNumber: conn.phone,
      qrBase64: conn.status === 'QR_READY' ? conn.qr : undefined,
    };
  }

  async sendTextMessage(connectionId: string, chatId: string, text: string): Promise<SendMessageResult> {
    const msgId = `MOCK_OUT_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
    this.logger.log(`[MockWhatsApp] Sent message to ${chatId}: "${text.substring(0, 50)}..." (ID: ${msgId})`);
    return {
      messageId: msgId,
      timestamp: new Date(),
    };
  }

  async disconnect(connectionId: string): Promise<void> {
    this.logger.log(`[MockWhatsApp] Disconnected: ${connectionId}`);
    this.connections.delete(connectionId);
  }

  // Helper for tests to simulate scanning QR
  simulateScan(connectionId: string, phone: string = '+79991234567') {
    this.connections.set(connectionId, {
      status: 'CONNECTED',
      phone,
    });
    this.logger.log(`[MockWhatsApp] Simulated phone connected: ${phone} on ${connectionId}`);
  }
}
