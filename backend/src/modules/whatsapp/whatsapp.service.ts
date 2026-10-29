import { Injectable, NotFoundException, BadRequestException, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { IWhatsAppProvider } from './interfaces/whatsapp-provider.interface';
import { MockWhatsAppProvider } from './providers/mock-whatsapp.provider';
import { BaileysWhatsAppProvider } from './providers/baileys-whatsapp.provider';
import { BaileysSessionManager } from './baileys/baileys-session-manager.service';
import { normalizePhone } from '../../common/utils/phone';
import { LlmService } from '../llm/llm.service';

@Injectable()
export class WhatsAppService {
  private activeProvider: IWhatsAppProvider;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mockProvider: MockWhatsAppProvider,
    private readonly baileysProvider: BaileysWhatsAppProvider,
    private readonly configService: ConfigService,
    @Optional() private readonly baileysSessionManager?: BaileysSessionManager,
    @Optional() private readonly llmService?: LlmService,
  ) {
    const providerName = (this.configService.get<string>('WHATSAPP_PROVIDER') || 'mock').toLowerCase();
    this.activeProvider = providerName === 'baileys' ? this.baileysProvider : this.mockProvider;
  }

  getProvider(): IWhatsAppProvider {
    return this.activeProvider;
  }

  async getOrCreateConnection(organizationId: string, agentId: string) {
    const agent = await this.prisma.agent.findFirst({
      where: { id: agentId, organizationId },
    });
    if (!agent) {
      throw new NotFoundException(`Agent with ID ${agentId} not found in this organization`);
    }

    let conn = await this.prisma.whatsAppConnection.findFirst({
      where: { organizationId, agentId },
    });

    if (!conn) {
      conn = await this.prisma.whatsAppConnection.create({
        data: {
          organizationId,
          agentId,
          providerType: (this.configService.get<string>('WHATSAPP_PROVIDER') || 'mock').toUpperCase() as any,
          status: 'DISCONNECTED',
        },
      });
    }

    return conn;
  }

  async connect(organizationId: string, agentId: string) {
    const providerName = (this.configService.get<string>('WHATSAPP_PROVIDER') || 'mock').toLowerCase();
    const conn = await this.getOrCreateConnection(organizationId, agentId);

    if (providerName === 'baileys' && this.baileysSessionManager) {
      const qrDataUrl = await this.baileysSessionManager.start(conn.id, agentId);
      return {
        connectionId: conn.id,
        status: 'QR_READY',
        qrCodeBase64: qrDataUrl || undefined,
      };
    }

    await this.activeProvider.initialize(conn.id);
    const qrResult = await this.activeProvider.getQrCode(conn.id);

    await this.prisma.whatsAppConnection.update({
      where: { id: conn.id },
      data: { status: 'QR_READY' },
    });

    return {
      connectionId: conn.id,
      status: 'QR_READY',
      qrCodeBase64: qrResult.qrBase64,
    };
  }

  async getPairingCode(organizationId: string, agentId: string, phone: string): Promise<{ code: string }> {
    const providerName = (this.configService.get<string>('WHATSAPP_PROVIDER') || 'mock').toLowerCase();
    if (providerName !== 'baileys' || !this.baileysSessionManager) {
      throw new NotFoundException('Pairing code is only available when WHATSAPP_PROVIDER is baileys');
    }

    const canonical = normalizePhone(phone);
    if (!canonical) {
      throw new BadRequestException('Неверный номер');
    }

    const conn = await this.getOrCreateConnection(organizationId, agentId);
    // Pairing needs a live socket; start() resolves once it is ready (or returns at once if it already runs)
    await this.baileysSessionManager.start(conn.id, agentId);

    try {
      const code = await this.baileysSessionManager.requestPairingCode(conn.id, canonical);
      return { code };
    } catch (err: any) {
      throw new BadRequestException(err?.message || 'Не удалось получить код');
    }
  }

  async getStatus(organizationId: string, agentId: string): Promise<{
    connectionId?: string;
    providerType?: string;
    status: string;
    phoneNumber?: string;
    qrCodeBase64?: string;
    connectedAt?: string;
    lastError?: string | null;
    aiDemoBlocked?: boolean;
    aiKeyMissing?: boolean;
  }> {
    const conn = await this.prisma.whatsAppConnection.findFirst({
      where: { organizationId, agentId },
    });
    if (!conn) {
      return { status: 'DISCONNECTED' };
    }

    let qrCodeBase64: string | undefined;
    if (conn.status === 'QR_READY') {
      const statusResult = await this.activeProvider.getStatus(conn.id);
      if (statusResult.status === 'CONNECTED') {
        const phone = statusResult.phoneNumber || conn.phoneNumber;
        await this.prisma.whatsAppConnection.update({
          where: { id: conn.id },
          data: {
            status: 'CONNECTED',
            phoneNumber: phone,
            connectedAt: new Date(),
          },
        });
        conn.status = 'CONNECTED';
        conn.phoneNumber = phone;
      } else {
        qrCodeBase64 = statusResult.qrBase64;
      }
    }

    const isMockLlm = typeof this.llmService?.getMode === 'function' ? this.llmService.getMode() === 'mock' : false;
    const aiDemoBlocked = !!(isMockLlm && conn.providerType === 'BAILEYS');

    let aiKeyMissing = false;
    if (!isMockLlm) {
      const agent = await this.prisma.agent.findFirst({
        where: { id: agentId, organizationId },
        include: { llmCredential: true },
      });
      aiKeyMissing = !agent?.llmCredentialId || agent.llmCredential?.status === 'invalid';
    }

    return {
      connectionId: conn.id,
      providerType: conn.providerType,
      status: conn.status,
      phoneNumber: conn.phoneNumber ?? undefined,
      ...(conn.status === 'QR_READY' && qrCodeBase64 ? { qrCodeBase64 } : {}),
      connectedAt: conn.connectedAt ? conn.connectedAt.toISOString() : undefined,
      lastError: conn.lastError ?? null,
      aiDemoBlocked,
      aiKeyMissing,
    };
  }

  async disconnect(organizationId: string, agentId: string) {
    const conn = await this.prisma.whatsAppConnection.findFirst({
      where: { organizationId, agentId },
    });
    if (!conn) {
      throw new NotFoundException('Connection not found');
    }

    await this.activeProvider.disconnect(conn.id);

    await this.prisma.whatsAppConnection.update({
      where: { id: conn.id },
      data: {
        status: 'DISCONNECTED',
        phoneNumber: null,
      },
    });

    return { ok: true, status: 'DISCONNECTED' };
  }

  async mockScan(organizationId: string, agentId: string) {
    const providerName = (this.configService.get<string>('WHATSAPP_PROVIDER') || 'mock').toLowerCase();
    if (providerName !== 'mock') {
      throw new NotFoundException('mock-scan endpoint is only available when WHATSAPP_PROVIDER is mock');
    }

    const conn = await this.getOrCreateConnection(organizationId, agentId);
    const phone = conn.phoneNumber || '+79991234567';

    // Synchronously update mock provider in-memory state
    this.mockProvider.simulateScan(conn.id, phone);

    const updated = await this.prisma.whatsAppConnection.update({
      where: { id: conn.id },
      data: {
        status: 'CONNECTED',
        phoneNumber: phone,
        connectedAt: new Date(),
      },
    });

    return {
      connectionId: updated.id,
      status: updated.status,
      phoneNumber: updated.phoneNumber,
      connectedAt: updated.connectedAt,
    };
  }

  async sendMessage(agentId: string, recipientPhone: string, text: string) {
    const conn = await this.prisma.whatsAppConnection.findFirst({
      where: { agentId },
    });

    const connId = conn?.id || 'mock-conn';
    return this.activeProvider.sendTextMessage(connId, recipientPhone, text);
  }
}
