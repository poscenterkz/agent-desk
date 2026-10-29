/**
 * Phone number normalization and WhatsApp JID transformation utilities.
 */

/**
 * Normalizes a raw phone string into canonical format: `+<digits>` (10–15 digits).
 * Russian format starting with 8 (11 digits, e.g. 89991234567) is converted to 7 (e.g. +79991234567).
 * Returns null if the phone is invalid.
 */
export function normalizePhone(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') {
    return null;
  }

  // Keep only digits
  let digits = raw.replace(/\D/g, '');

  // 8XXXXXXXXXX (11 digits) -> 7XXXXXXXXXX
  if (digits.length === 11 && digits.startsWith('8')) {
    digits = '7' + digits.slice(1);
  }

  // Valid international phone number is 10 to 15 digits
  if (digits.length < 10 || digits.length > 15) {
    return null;
  }

  return `+${digits}`;
}

/**
 * Converts a phone number (with or without `+`) to WhatsApp standard JID.
 * E.g. "+79991234567" -> "79991234567@s.whatsapp.net"
 */
export function phoneToJid(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  return `${digits}@s.whatsapp.net`;
}

/**
 * Converts a WhatsApp JID to canonical phone number `+<digits>`.
 * Returns null for group chats (@g.us), broadcasts, newsletters, or LID JIDs.
 */
export function jidToPhone(jid?: string | null): string | null {
  if (!jid || typeof jid !== 'string') {
    return null;
  }

  const trimmed = jid.trim().toLowerCase();

  // Filter out groups, broadcasts, newsletters, etc.
  if (
    trimmed.endsWith('@g.us') ||
    trimmed.endsWith('@broadcast') ||
    trimmed.includes('status@broadcast') ||
    trimmed.endsWith('@newsletter') ||
    trimmed.endsWith('@lid')
  ) {
    return null;
  }

  // Expected format: <digits>@s.whatsapp.net or <digits>:<device>@s.whatsapp.net
  if (trimmed.endsWith('@s.whatsapp.net')) {
    const userPart = trimmed.split('@')[0];
    const phoneDigits = userPart.split(':')[0].replace(/\D/g, '');
    return normalizePhone(phoneDigits);
  }

  // Fallback for raw numbers without domain
  const rawDigits = trimmed.replace(/\D/g, '');
  return normalizePhone(rawDigits);
}
