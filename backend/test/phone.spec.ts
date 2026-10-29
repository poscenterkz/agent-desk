import { normalizePhone, phoneToJid, jidToPhone } from '../src/common/utils/phone';

describe('Stage 17.1 - Phone normalization & WhatsApp JID utilities', () => {
  describe('normalizePhone', () => {
    it('should normalize standard Russian numbers with spaces, dashes, brackets and +7', () => {
      expect(normalizePhone('+7 (999) 123-45-67')).toBe('+79991234567');
      expect(normalizePhone('  +7 999 123 45 67  ')).toBe('+79991234567');
    });

    it('should convert Russian numbers starting with 8 (11 digits) to +7', () => {
      expect(normalizePhone('89991234567')).toBe('+79991234567');
      expect(normalizePhone('8 (800) 555-35-35')).toBe('+78005553535');
    });

    it('should handle international numbers of 10 to 15 digits', () => {
      expect(normalizePhone('+14155552671')).toBe('+14155552671');
      expect(normalizePhone('+442071838750')).toBe('+442071838750');
      expect(normalizePhone('+380501234567')).toBe('+380501234567');
    });

    it('should return null for too short, too long or invalid input', () => {
      expect(normalizePhone('12345')).toBeNull(); // < 10 digits
      expect(normalizePhone('123456789012345678')).toBeNull(); // > 15 digits
      expect(normalizePhone('abc!@#$')).toBeNull();
      expect(normalizePhone('')).toBeNull();
      expect(normalizePhone(null)).toBeNull();
      expect(normalizePhone(undefined)).toBeNull();
    });
  });

  describe('phoneToJid', () => {
    it('should convert phone numbers with or without + to standard WhatsApp JID', () => {
      expect(phoneToJid('+79991234567')).toBe('79991234567@s.whatsapp.net');
      expect(phoneToJid('79991234567')).toBe('79991234567@s.whatsapp.net');
      expect(phoneToJid('+1 (415) 555-2671')).toBe('14155552671@s.whatsapp.net');
    });
  });

  describe('jidToPhone', () => {
    it('should convert standard user JID to canonical phone', () => {
      expect(jidToPhone('79991234567@s.whatsapp.net')).toBe('+79991234567');
      expect(jidToPhone('79991234567:2@s.whatsapp.net')).toBe('+79991234567');
    });

    it('should return null for groups, broadcasts, newsletters and lids', () => {
      expect(jidToPhone('123456789-987654@g.us')).toBeNull();
      expect(jidToPhone('status@broadcast')).toBeNull();
      expect(jidToPhone('12036302@broadcast')).toBeNull();
      expect(jidToPhone('1203631234567890@newsletter')).toBeNull();
      expect(jidToPhone('1234567890@lid')).toBeNull();
    });

    it('should return null for empty/invalid JID', () => {
      expect(jidToPhone('')).toBeNull();
      expect(jidToPhone(null)).toBeNull();
    });
  });
});
