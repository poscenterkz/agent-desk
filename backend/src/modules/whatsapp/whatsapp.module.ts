import { Module } from '@nestjs/common';
import { WhatsAppService } from './whatsapp.service';
import { WhatsAppController } from './whatsapp.controller';
import { MockWhatsAppProvider } from './providers/mock-whatsapp.provider';
import { BaileysWhatsAppProvider } from './providers/baileys-whatsapp.provider';
import { BaileysSessionManager } from './baileys/baileys-session-manager.service';
import { InboundMessageBus } from './inbound-message.bus';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [AuthModule],
  controllers: [WhatsAppController],
  providers: [
    WhatsAppService,
    MockWhatsAppProvider,
    BaileysWhatsAppProvider,
    BaileysSessionManager,
    InboundMessageBus,
  ],
  exports: [
    WhatsAppService,
    MockWhatsAppProvider,
    BaileysWhatsAppProvider,
    BaileysSessionManager,
    InboundMessageBus,
  ],
})
export class WhatsAppModule {}
