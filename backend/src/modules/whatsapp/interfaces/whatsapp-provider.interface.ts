export interface QrCodeResult {
  qrBase64: string;
  status: string;
}

export interface PairingCodeResult {
  code: string;
}

export interface SendMessageResult {
  messageId: string;
  timestamp: Date;
}

export interface ConnectionStatusResult {
  status: 'DISCONNECTED' | 'QR_READY' | 'CONNECTED' | 'BLOCKED';
  phoneNumber?: string;
  qrBase64?: string;
}

export interface IWhatsAppProvider {
  initialize(connectionId: string): Promise<void>;
  getQrCode(connectionId: string): Promise<QrCodeResult>;
  getPairingCode(connectionId: string, phoneNumber: string): Promise<PairingCodeResult>;
  getStatus(connectionId: string): Promise<ConnectionStatusResult>;
  sendTextMessage(connectionId: string, chatId: string, text: string): Promise<SendMessageResult>;
  disconnect(connectionId: string): Promise<void>;
}
