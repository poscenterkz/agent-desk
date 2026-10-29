import { WAMessage } from '@whiskeysockets/baileys';
import { jidToPhone, normalizePhone } from '../../../common/utils/phone';

export interface ExtractedInboundMessage {
  senderPhone: string;
  senderName?: string;
  text: string;
  externalMessageId: string;
  fromMe: boolean;
}

export function extractBaileysMessage(msg: WAMessage): ExtractedInboundMessage | null {
  const key = msg.key;
  if (!key) return null;

  const rawJid = key.remoteJid || '';

  // Skip system messages
  if (!msg.message) return null;
  const m = msg.message;
  if (
    m.protocolMessage ||
    m.reactionMessage ||
    m.senderKeyDistributionMessage
  ) {
    return null;
  }

  // Filter groups, broadcasts, newsletters
  const lowerJid = rawJid.toLowerCase();
  if (
    lowerJid.endsWith('@g.us') ||
    lowerJid.endsWith('@broadcast') ||
    lowerJid.includes('status@broadcast') ||
    lowerJid.endsWith('@newsletter')
  ) {
    return null;
  }

  // Handle phone resolution
  let senderPhone: string | null = null;
  if (lowerJid.endsWith('@lid')) {
    // Check alternative phone fields
    const altJid = (key as any).remoteJidAlt || (key as any).senderPn || (msg as any).senderPn;
    if (altJid) {
      senderPhone = jidToPhone(altJid) || normalizePhone(altJid);
    }
    if (!senderPhone) {
      return null;
    }
  } else {
    senderPhone = jidToPhone(rawJid);
  }

  if (!senderPhone) {
    return null;
  }

  // Extract text or placeholder
  let text = '';

  if (m.conversation) {
    text = m.conversation;
  } else if (m.extendedTextMessage?.text) {
    text = m.extendedTextMessage.text;
  } else if (m.imageMessage) {
    const caption = m.imageMessage.caption ? ` ${m.imageMessage.caption}` : '';
    text = `[фото]${caption}`;
  } else if (m.videoMessage) {
    const caption = m.videoMessage.caption ? ` ${m.videoMessage.caption}` : '';
    text = `[видео]${caption}`;
  } else if (m.audioMessage) {
    text = m.audioMessage.ptt ? '[голосовое сообщение]' : '[аудио]';
  } else if (m.documentMessage) {
    const fileName = m.documentMessage.fileName || 'файл';
    const caption = m.documentMessage.caption ? ` ${m.documentMessage.caption}` : '';
    text = `[документ: ${fileName}]${caption}`;
  } else if (m.stickerMessage) {
    text = '[стикер]';
  } else if (m.locationMessage || m.liveLocationMessage) {
    text = '[геолокация]';
  } else if (m.contactMessage || m.contactsArrayMessage) {
    text = '[контакт]';
  }

  if (!text) {
    return null;
  }

  return {
    senderPhone,
    senderName: msg.pushName || undefined,
    text,
    externalMessageId: key.id || 'unknown',
    fromMe: !!key.fromMe,
  };
}
