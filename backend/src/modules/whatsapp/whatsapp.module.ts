import { Module } from '@nestjs/common';
import { WhatsAppService } from './whatsapp.service';
import { WhatsAppController } from './whatsapp.controller';
import { MockWhatsAppProvider } from './providers/mock-whatsapp.provider';
import { BaileysWhatsAppProvider } from './providers/baileys-whatsapp.provider';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [AuthModule],
  controllers: [WhatsAppController],
  providers: [WhatsAppService, MockWhatsAppProvider, BaileysWhatsAppProvider],
  exports: [WhatsAppService, MockWhatsAppProvider, BaileysWhatsAppProvider],
})
export class WhatsAppModule {}
